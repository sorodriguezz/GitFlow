//! The user's own things: workspaces, folders, preferences, identities, drafts, windows.

use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::activity::Entry;
use crate::db::{import, Repo, Table, Workspace};
use crate::git::{identity, lock_rules};
use crate::services::{read, Services};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    settings: std::collections::HashMap<String, String>,
    workspaces: Vec<Workspace>,
    repos: Vec<Repo>,
    lock_rules: Vec<String>,
}

#[tauri::command]
pub fn load_profile(services: State<Services>) -> Result<Profile, String> {
    let db = &services.db;
    if db.workspaces()?.is_empty() {
        db.create_workspace("Personal", None)?;
    }
    Ok(Profile {
        settings: db.settings()?,
        workspaces: db.workspaces()?,
        repos: db.repos()?,
        lock_rules: lock_rules::rules(),
    })
}

#[tauri::command]
pub fn set_setting(services: State<Services>, key: String, value: Option<String>) -> Result<(), String> {
    services.db.set_setting(&key, value.as_deref())
}

#[tauri::command]
pub fn set_lock_rules(services: State<Services>, rules: Vec<String>) -> Result<Vec<String>, String> {
    let rules = lock_rules::set_rules(rules);
    services.db.set_setting(lock_rules::SETTING_KEY, Some(&serde_json::json!(rules).to_string()))?;
    Ok(rules)
}

// ---- workspaces and repositories

#[tauri::command]
pub fn create_workspace(services: State<Services>, name: String, color: Option<String>) -> Result<Workspace, String> {
    services.db.create_workspace(&name, color.as_deref())
}

/// Saves a workspace. A new identity is written in the configuration of each of its repositories, and
/// one that is taken away is taken out of them: never in the user's global configuration.
#[tauri::command]
pub async fn update_workspace(app: AppHandle, workspace: Workspace) -> Result<Vec<String>, String> {
    read(move || {
        let db = &app.state::<Services>().db;
        let before = db.workspaces()?.into_iter().find(|w| w.id == workspace.id);
        db.update_workspace(&workspace)?;
        let same = before.is_some_and(|b| {
            (b.identity_name, b.identity_email) == (workspace.identity_name.clone(), workspace.identity_email.clone())
        });
        if same {
            return Ok(vec![]);
        }
        let identity = identity_of(&workspace);
        let mine = db.repos()?.into_iter().filter(|r| r.workspace_id == workspace.id);
        // The ones it could not be written in: a folder that is gone, or read-only.
        Ok(mine
            .filter(|r| identity::apply_to_repo(&r.path, &workspace.id, identity.as_ref()).is_err())
            .map(|r| r.name)
            .collect())
    })
    .await
}

fn identity_of(workspace: &Workspace) -> Option<identity::GitIdentity> {
    let given = |t: &Option<String>| t.as_deref().map(str::trim).filter(|t| !t.is_empty()).map(str::to_string);
    let (name, email) = (given(&workspace.identity_name)?, given(&workspace.identity_email)?);
    Some(identity::GitIdentity { name: Some(name), email: Some(email) })
}

#[tauri::command]
pub fn delete_workspace(services: State<Services>, id: String) -> Result<(), String> {
    services.db.delete_workspace(&id)
}

#[tauri::command]
pub fn reorder(services: State<Services>, table: Table, ids: Vec<String>) -> Result<(), String> {
    services.db.reorder(table, &ids)
}

#[tauri::command]
pub async fn add_repo(
    app: AppHandle,
    workspace_id: String,
    path: String,
    name: Option<String>,
) -> Result<Repo, String> {
    read(move || {
        let db = &app.state::<Services>().db;
        let repo = db.add_repo(&workspace_id, &path, name.as_deref())?;
        if let Some(workspace) = db.workspaces()?.iter().find(|w| w.id == workspace_id) {
            if let Some(identity) = identity_of(workspace) {
                let _ = identity::apply_to_repo(&path, &workspace_id, Some(&identity));
            }
        }
        Ok(repo)
    })
    .await
}

#[tauri::command]
pub fn update_repo(services: State<Services>, repo: Repo) -> Result<(), String> {
    services.db.update_repo(&repo)
}

/// Off the list, not off the disk.
#[tauri::command]
pub fn forget_repo(services: State<Services>, id: String) -> Result<(), String> {
    services.db.forget_repo(&id)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    /// The root of the working tree, whatever folder of it was given.
    pub path: String,
    pub trusted: bool,
    pub worktree: bool,
    /// The repository this folder is a worktree of.
    pub main_path: Option<String>,
}

/// The folder is not a repository; what follows is the one it is inside of, if any.
pub const NOT_A_REPO_PREFIX: &str = "NOT_A_REPO: ";
/// Somebody else owns the folder, and git refuses it for that.
pub const OWNER_PREFIX: &str = "UNSAFE_OWNER: ";

/// Opens a repository for a window: checks that it is one, and says whether it may run its programs.
#[tauri::command]
pub async fn open_repo(app: AppHandle, window: WebviewWindow, path: String) -> Result<Opened, String> {
    let label = window.label().to_string();
    read(move || {
        let services = app.state::<Services>();
        let repo = git2::Repository::open(&path).map_err(|e| match e.code() {
            git2::ErrorCode::Owner => format!("{OWNER_PREFIX}{path}"),
            git2::ErrorCode::NotFound => {
                let around = git2::Repository::discover(&path).ok().and_then(|r| r.workdir().map(clean));
                format!("{NOT_A_REPO_PREFIX}{}", around.unwrap_or_default())
            }
            _ => e.message().to_string(),
        })?;
        let root = clean(repo.workdir().ok_or("BARE_REPO: ")?);
        services.opened(&root, &label);
        let _ = services.db.opened(&root);
        Ok(Opened {
            trusted: crate::trust::is_trusted(Path::new(&root)),
            worktree: repo.is_worktree(),
            main_path: repo.is_worktree().then(|| repo.commondir().parent().map(clean)).flatten(),
            path: root,
        })
    })
    .await
}

fn clean(path: &Path) -> String {
    let text = path.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    let trimmed = text.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        text.to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub fn close_repo(services: State<Services>, window: WebviewWindow, path: String) {
    services.closed(Some(&path), window.label());
    services.watchers.stop(&path, window.label());
}

#[tauri::command]
pub async fn start_watching(app: AppHandle, window: WebviewWindow, repo_path: String) -> Result<(), String> {
    let label = window.label().to_string();
    read(move || app.state::<Services>().watchers.start(&repo_path, &label)).await
}

#[tauri::command]
pub fn stop_watching(services: State<Services>, window: WebviewWindow, repo_path: String) {
    services.watchers.stop(&repo_path, window.label());
}

#[tauri::command]
pub async fn init_repository(app: AppHandle, path: String) -> Result<String, String> {
    read(move || {
        std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
        crate::git::repo::init(&path)?;
        app.state::<Services>().db.trust(&path)?;
        Ok(path)
    })
    .await
}

#[tauri::command]
pub async fn trust_repo(app: AppHandle, path: String) -> Result<(), String> {
    read(move || app.state::<Services>().db.trust(&path)).await
}

#[tauri::command]
pub async fn distrust_repo(app: AppHandle, path: String) -> Result<(), String> {
    read(move || app.state::<Services>().db.distrust(&path)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderScan {
    /// It is a repository itself.
    is_repo: bool,
    /// The repositories right inside it.
    repos: Vec<FoundRepo>,
    /// It had more folders than were looked at.
    truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundRepo {
    name: String,
    path: String,
    /// A repository already in that workspace: the same folder (`path`), or another clone of it (`remote`).
    duplicate: Option<crate::repo_identity::DuplicateReason>,
}

/// Looks for repositories one level down: "I keep my repositories in this folder" and no more. Links
/// are not followed, and a folder with thousands of entries is not walked whole.
#[tauri::command]
pub async fn scan_folder(app: AppHandle, workspace_id: String, path: String) -> Result<FolderScan, String> {
    use crate::repo_identity::RepoIdentity;
    const LOOKED_AT: usize = 2000;
    read(move || {
        let root = PathBuf::from(&path);
        let known: Vec<RepoIdentity> = app
            .state::<Services>()
            .db
            .repos()?
            .into_iter()
            .filter(|r| r.workspace_id == workspace_id)
            .map(|r| RepoIdentity::read(&r.path, r.remote.as_deref()))
            .collect();
        let found = |path: &Path| {
            let text = clean(path);
            let own = RepoIdentity::read(&text, None);
            FoundRepo {
                name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| text.clone()),
                duplicate: known.iter().find_map(|k| own.duplicate_of(k)),
                path: text,
            }
        };
        if root.join(".git").exists() {
            return Ok(FolderScan { is_repo: true, repos: vec![found(&root)], truncated: false });
        }
        let mut repos = Vec::new();
        let mut seen = 0;
        for entry in std::fs::read_dir(&root).map_err(|e| e.to_string())?.flatten() {
            seen += 1;
            if seen > LOOKED_AT {
                break;
            }
            // A worktree or a submodule has a `.git` file, and is a repository to work in as well.
            if entry.file_type().is_ok_and(|t| t.is_dir()) && entry.path().join(".git").exists() {
                repos.push(found(&entry.path()));
            }
        }
        repos.sort_by_key(|r| r.name.to_lowercase());
        Ok(FolderScan { is_repo: false, repos, truncated: seen > LOOKED_AT })
    })
    .await
}

/// Where a repository of this name would be cloned: next to the others, or in the home folder.
#[tauri::command]
pub fn default_clone_dir(services: State<Services>) -> String {
    let set = services.db.setting("clone_dir").filter(|d| !d.trim().is_empty()).map(PathBuf::from);
    set.or_else(|| dirs::home_dir().map(|h| h.join("GitFlow"))).unwrap_or_default().to_string_lossy().into_owned()
}

/// `<dir>/<name>`, joined as this system does.
#[tauri::command]
pub fn join_path(dir: String, name: String) -> String {
    Path::new(&dir).join(name).to_string_lossy().into_owned()
}

// ---- system dialogs

/// What the suite left as the answer: there is nobody to use the dialog.
fn left_by_the_suite() -> Option<String> {
    #[cfg(feature = "test-bridge")]
    return crate::test_bridge::chosen();
    #[cfg(not(feature = "test-bridge"))]
    None
}

async fn ask(open: impl FnOnce(Box<dyn FnOnce(Option<tauri_plugin_dialog::FilePath>) + Send>)) -> Option<String> {
    if let Some(path) = left_by_the_suite() {
        return Some(path);
    }
    // By callback: the dialog needs the main thread, which must not be the one that waits.
    let (tx, rx) = std::sync::mpsc::channel();
    open(Box::new(move |path| {
        let _ = tx.send(path.map(|p| p.to_string()));
    }));
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await.ok().flatten()
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Option<String> {
    ask(|done| app.dialog().file().pick_folder(done)).await
}

#[tauri::command]
pub async fn pick_file(app: AppHandle) -> Option<String> {
    ask(|done| app.dialog().file().pick_file(done)).await
}

pub async fn ask_where_to_save(app: &AppHandle, name: &str) -> Option<String> {
    ask(|done| app.dialog().file().set_file_name(name).save_file(done)).await
}

/// Shows a file of a repository in the system's file manager.
#[tauri::command]
pub fn reveal_path(app: AppHandle, repo_path: String, path: Option<String>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let full = inside(&repo_path, path.as_deref())?;
    app.opener().reveal_item_in_dir(full).map_err(|e| e.to_string())
}

/// Opens a file of a repository with whatever the system opens it with.
#[tauri::command]
pub fn open_file(app: AppHandle, repo_path: String, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let full = inside(&repo_path, Some(&path))?;
    // Opening a program is running it, and a repository can bring one.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if full.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0) {
            return Err("EXECUTABLE: ".into());
        }
    }
    let ext = full.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if [
        "exe", "bat", "cmd", "com", "msi", "ps1", "vbs", "js", "jse", "wsf", "scr", "lnk", "app", "command", "jar",
        "desktop", "reg", "hta",
    ]
    .contains(&ext.as_str())
    {
        return Err("EXECUTABLE: ".into());
    }
    app.opener().open_path(full.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// The terminals and editors of a fixed list that are on this machine.
#[tauri::command]
pub async fn list_tools() -> Vec<crate::tools::Tool> {
    tauri::async_runtime::spawn_blocking(crate::tools::found).await.unwrap_or_default()
}

/// Opens a repository's folder in one of [`list_tools`]. Nothing is run in it from here.
#[tauri::command]
pub async fn open_in_tool(repo_path: String, tool: String) -> Result<(), String> {
    let folder = inside(&repo_path, None)?;
    tauri::async_runtime::spawn_blocking(move || crate::tools::open(&tool, &folder)).await.map_err(|e| e.to_string())?
}

fn inside(repo_path: &str, path: Option<&str>) -> Result<PathBuf, String> {
    let root = Path::new(repo_path).canonicalize().map_err(|e| e.to_string())?;
    if !root.join(".git").exists() {
        return Err(NOT_A_REPO_PREFIX.to_string());
    }
    let full = path.map_or_else(|| Ok(root.clone()), |p| root.join(p).canonicalize()).map_err(|e| e.to_string())?;
    if full.starts_with(&root) {
        // Compared as Windows resolves them, and handed over as the programs of others take them.
        Ok(dunce::simplified(&full).to_path_buf())
    } else {
        Err("outside the repository".into())
    }
}

/// Another window, on a repository.
#[tauri::command]
pub async fn open_window(app: AppHandle, repo_path: String) -> Result<(), String> {
    crate::windows::open(&app, &repo_path).map_err(|e| e.to_string())
}

// ---- what is remembered of each repository

#[tauri::command]
pub async fn get_repo_prefs(
    app: AppHandle,
    repo_path: String,
) -> Result<std::collections::HashMap<String, serde_json::Value>, String> {
    read(move || app.state::<Services>().db.prefs(&repo_path)).await
}

#[tauri::command]
pub async fn set_repo_pref(
    app: AppHandle,
    repo_path: String,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    read(move || app.state::<Services>().db.set_pref(&repo_path, &key, &value)).await
}

#[tauri::command]
pub fn get_draft(services: State<Services>, repo_path: String) -> Result<Option<String>, String> {
    services.db.draft(&repo_path)
}

#[tauri::command]
pub fn set_draft(services: State<Services>, repo_path: String, value: Option<String>) -> Result<(), String> {
    services.db.set_draft(&repo_path, value.as_deref())
}

#[tauri::command]
pub fn list_messages(services: State<Services>, repo_path: String) -> Result<Vec<String>, String> {
    services.db.messages(&repo_path)
}

// ---- identity

#[tauri::command]
pub async fn get_git_identity() -> Result<identity::GitIdentity, String> {
    read(identity::get_identity).await
}

/// Changes the user's own global configuration. Only from Settings, and only when asked.
#[tauri::command]
pub async fn set_git_identity(name: String, email: String) -> Result<(), String> {
    read(move || {
        let _held = crate::git::write_lock("");
        identity::set_identity(&name, &email)
    })
    .await
}

#[tauri::command]
pub async fn set_repo_git_identity(
    app: AppHandle,
    repo_path: String,
    name: String,
    email: String,
) -> Result<(), String> {
    crate::services::write(app, repo_path, "identity", None, crate::services::Lock::All, move |repo, _| {
        identity::set_repo_identity(repo, &name, &email)
    })
    .await
}

// ---- the app

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    os: &'static str,
    arch: &'static str,
    data_dir: String,
    git: crate::gitexe::GitInfo,
    /// This build can replace itself with a newer one.
    updates: bool,
}

#[tauri::command]
pub async fn app_info(app: AppHandle) -> Result<AppInfo, String> {
    read(move || {
        Ok(AppInfo {
            version: app.package_info().version.to_string(),
            os: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            data_dir: crate::paths::data_dir().to_string_lossy().into_owned(),
            git: crate::gitexe::info(),
            updates: crate::updates::enabled(),
        })
    })
    .await
}

#[tauri::command]
pub async fn choose_git(app: AppHandle, path: Option<String>) -> Result<crate::gitexe::GitInfo, String> {
    read(move || {
        crate::gitexe::choose(path.as_deref())?;
        app.state::<Services>().db.set_setting("git_path", path.as_deref())?;
        Ok(crate::gitexe::info())
    })
    .await
}

/// The window knows when the network goes and comes back.
#[tauri::command]
pub fn set_online(services: State<Services>, online: bool) {
    services.offline.store(!online, Ordering::Relaxed);
}

#[tauri::command]
pub fn list_activity(services: State<Services>, repo_path: Option<String>) -> Vec<Entry> {
    services.activity.list(repo_path.as_deref())
}

#[tauri::command]
pub fn clear_activity(services: State<Services>) {
    services.activity.clear();
}

/// Reads a CodeFlow database. Nothing is written until [`import_codeflow`].
#[tauri::command]
pub async fn preview_codeflow(app: AppHandle, file: String) -> Result<Vec<import::Found>, String> {
    read(move || import::preview(&app.state::<Services>().db, Path::new(&file))).await
}

#[tauri::command]
pub async fn import_codeflow(app: AppHandle, chosen: Vec<import::Found>) -> Result<usize, String> {
    read(move || import::apply(&app.state::<Services>().db, &chosen)).await
}
