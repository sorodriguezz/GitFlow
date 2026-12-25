//! What talks to a remote, always through the user's own git: its credentials, its ssh, its checks.

use tauri::{AppHandle, Manager};

use crate::remote::{self, FetchOptions, ForcePlan, PullMode, PushCheck, PushTarget};
use crate::services::{read, write, Lock, Services};

fn some(text: &str) -> Option<String> {
    Some(text.to_string())
}

/// Clones and answers the folder. The clone is trusted: the user chose where it comes from.
#[tauri::command]
pub async fn git_clone(
    app: AppHandle,
    url: String,
    dest: String,
    recursive: bool,
    depth: Option<u32>,
) -> Result<String, String> {
    let shown = crate::redact::url(&url);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let services = handle.state::<Services>();
        let entry = services.activity.start(&dest, "clone", Some(shown), false);
        let (app, id, path) = (handle.clone(), entry.id, dest.clone());
        let sink: remote::Sink = std::sync::Arc::new(move |event| {
            if let remote::RemoteEvent::Progress(p) = event {
                use tauri::Emitter;
                let of = serde_json::json!({ "id": id, "repoPath": path, "op": "clone", "line": p.line, "phase": p.phase, "percent": p.percent });
                let _ = app.emit("git:progress", of);
            }
        });
        let result = services
            .staying()
            .and_then(|_| remote::clone(&sink, &url, &dest, recursive, depth))
            .and_then(|_| services.db.trust(&dest));
        match services.activity.finish(entry, result.as_ref().err().map(String::as_str)) {
            Some(error) => Err(error),
            None => Ok(dest),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_fetch(app: AppHandle, repo_path: String, options: FetchOptions) -> Result<(), String> {
    let detail = options.remote.clone();
    write(app, repo_path, "fetch", detail, Lock::None, move |repo, sink| remote::fetch(sink, repo, &options)).await
}

#[tauri::command]
pub async fn git_fetch_branch(app: AppHandle, repo_path: String, branch: String) -> Result<(), String> {
    write(app, repo_path, "fetch", some(&branch), Lock::None, move |repo, sink| {
        remote::fetch_branch(sink, repo, &branch)
    })
    .await
}

#[tauri::command]
pub async fn git_pull(app: AppHandle, repo_path: String, mode: Option<PullMode>, remember: bool) -> Result<(), String> {
    write(app, repo_path, "pull", None, Lock::All, move |repo, sink| remote::pull(sink, repo, mode, remember)).await
}

#[tauri::command]
pub async fn git_pull_branch(app: AppHandle, repo_path: String, branch: String) -> Result<(), String> {
    write(app, repo_path, "pull", some(&branch), Lock::All, move |repo, sink| remote::pull_branch(sink, repo, &branch))
        .await
}

#[tauri::command]
pub async fn get_push_target(repo_path: String, branch: String) -> Result<PushTarget, String> {
    read(move || remote::push_target(&repo_path, &branch)).await
}

#[tauri::command]
pub async fn git_push_branch(
    app: AppHandle,
    repo_path: String,
    branch: String,
    remote_name: Option<String>,
) -> Result<(), String> {
    write(app, repo_path, "push", some(&branch), Lock::None, move |repo, sink| {
        remote::push_branch(sink, repo, &branch, remote_name.as_deref())
    })
    .await
}

/// Asks the server what a forced publication would replace.
#[tauri::command]
pub async fn plan_force_push(app: AppHandle, repo_path: String, branch: String) -> Result<ForcePlan, String> {
    write(app, repo_path, "fetch", some(&branch), Lock::None, move |repo, sink| remote::force_plan(sink, repo, &branch))
        .await
}

#[tauri::command]
pub async fn git_push_force_with_lease(
    app: AppHandle,
    repo_path: String,
    branch: String,
    local_oid: String,
    remote_oid: String,
    reviewed: Vec<String>,
) -> Result<(), String> {
    write(app, repo_path, "force_push", some(&branch), Lock::None, move |repo, sink| {
        remote::force_push(sink, repo, &branch, &local_oid, &remote_oid, &reviewed)
    })
    .await
}

#[tauri::command]
pub async fn verify_push(repo_path: String, branch: String) -> Result<PushCheck, String> {
    read(move || remote::verify_push(&repo_path, &branch)).await
}

#[tauri::command]
pub async fn git_push_tag(
    app: AppHandle,
    repo_path: String,
    remote_name: Option<String>,
    tag: String,
) -> Result<(), String> {
    write(app, repo_path, "push", some(&tag), Lock::None, move |repo, sink| {
        remote::push_tag(sink, repo, remote_name, &tag)
    })
    .await
}

#[tauri::command]
pub async fn git_push_all_tags(app: AppHandle, repo_path: String, remote_name: Option<String>) -> Result<(), String> {
    write(app, repo_path, "push", None, Lock::None, move |repo, sink| remote::push_all_tags(sink, repo, remote_name))
        .await
}

#[tauri::command]
pub async fn git_delete_remote_tag(
    app: AppHandle,
    repo_path: String,
    remote_name: String,
    tag: String,
) -> Result<(), String> {
    write(app, repo_path, "remote_delete", some(&tag), Lock::None, move |repo, sink| {
        remote::delete_remote_tag(sink, repo, &remote_name, &tag)
    })
    .await
}

#[tauri::command]
pub async fn git_delete_remote_branch(
    app: AppHandle,
    repo_path: String,
    remote_branch: String,
    expected: Option<String>,
) -> Result<(), String> {
    write(app, repo_path, "remote_delete", some(&remote_branch), Lock::None, move |repo, sink| {
        remote::delete_remote_branch(sink, repo, &remote_branch, expected.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn git_submodule_update(
    app: AppHandle,
    repo_path: String,
    path: Option<String>,
    recursive: bool,
) -> Result<(), String> {
    write(app, repo_path, "submodule", path.clone(), Lock::All, move |repo, sink| {
        remote::submodule_update(sink, repo, path.as_deref(), recursive)
    })
    .await
}

#[tauri::command]
pub async fn git_lfs_pull(app: AppHandle, repo_path: String) -> Result<(), String> {
    write(app, repo_path, "lfs", None, Lock::All, |repo, sink| remote::lfs_pull(sink, repo)).await
}

/// Stops what git is doing in a repository. Only processes this app started.
#[tauri::command]
pub fn git_cancel(repo_path: String) -> Vec<String> {
    crate::git::cli::cancel(&repo_path)
}
