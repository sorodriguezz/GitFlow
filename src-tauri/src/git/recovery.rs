//! A copy of what is about to be thrown away.
//!
//! The reflog records where refs were. A change that was never committed is in no ref: once it is
//! discarded git has nothing to give back. So before discarding, and only when the user wants it, the
//! files are copied to GitFlow's own data folder — readable only by the user, on this machine, for a
//! while ([`KEEP_DAYS`]) and up to a size. Never inside the repository, so nothing can publish them.
//!
//! What is not copied is said beforehand ([`preview`]): files that look like they hold credentials,
//! files too large, and what is not a file. Ignored files are never discarded, so never copied.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::repo::open;

pub const KEEP_DAYS: i64 = 14;
const MAX_FILE: u64 = 20 * 1024 * 1024;
const MAX_COPY: u64 = 200 * 1024 * 1024;
const MAX_ALL: u64 = 500 * 1024 * 1024;

/// A file's part in a discard.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub path: String,
    /// `modified`, `deleted` (git still has it: nothing to copy) or `new`.
    pub kind: String,
    pub size: u64,
    /// Why there is no copy: `secret`, `too_large`, `not_a_file`, `unreadable`.
    pub missing: Option<String>,
    #[serde(default)]
    pub executable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Copy {
    pub id: String,
    pub repo_path: String,
    pub branch: Option<String>,
    pub head_oid: Option<String>,
    /// What threw them away: `discard`, `discard_part`, `reset`.
    pub reason: String,
    pub time: i64,
    pub expires: i64,
    pub files: Vec<Kept>,
}

/// Names that hold credentials by custom. Their content is not read, let alone copied.
fn is_secret_name(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    name == ".env"
        || (name.starts_with(".env.") && !name.ends_with(".example") && !name.ends_with(".sample"))
        || [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".kdbx"].iter().any(|ext| name.ends_with(ext))
        || ["id_rsa", "id_ed25519", "id_ecdsa", "credentials", ".netrc", ".npmrc", ".pypirc", ".git-credentials"]
            .contains(&name.as_str())
}

fn judge(workdir: &Path, path: &str, kind: &str) -> Kept {
    let full = workdir.join(path);
    let mut kept = Kept { path: path.to_string(), kind: kind.to_string(), size: 0, missing: None, executable: false };
    if kind == "deleted" {
        return kept;
    }
    let Ok(meta) = full.symlink_metadata() else {
        kept.missing = Some("unreadable".into());
        return kept;
    };
    kept.size = meta.len();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        kept.executable = meta.permissions().mode() & 0o111 != 0;
    }
    kept.missing = if !meta.is_file() {
        Some("not_a_file")
    } else if is_secret_name(path) {
        Some("secret")
    } else if meta.len() > MAX_FILE {
        Some("too_large")
    } else {
        match std::fs::read(&full) {
            Err(_) => Some("unreadable"),
            Ok(bytes) => std::str::from_utf8(&bytes).is_ok_and(crate::secret_scan::has_secret).then_some("secret"),
        }
    }
    .map(str::to_string);
    kept
}

/// What a discard of `paths` (all of them when empty) would lose, file by file. `staged` counts what
/// is in the index too: a hard reset takes that as well.
pub fn preview(path: &str, paths: &[String], staged: bool) -> Result<Vec<Kept>, String> {
    let repo = open(path)?;
    let workdir = repo.workdir().ok_or("bare repository")?.to_path_buf();
    let status = super::repo::get_status(path)?;
    let mut out: Vec<Kept> = Vec::new();
    let mut total = 0;
    let wanted = |file: &str| paths.is_empty() || paths.iter().any(|p| p == file);
    let mut add = |file: &str, kind: &str| {
        if !wanted(file) || out.iter().any(|k| k.path == file) {
            return;
        }
        let mut kept = judge(&workdir, file, kind);
        if kept.missing.is_none() {
            total += kept.size;
            if total > MAX_COPY {
                kept.missing = Some("too_large".into());
            }
        }
        out.push(kept);
    };
    for file in &status.unstaged {
        add(&file.path, if file.status == "deleted" { "deleted" } else { "modified" });
    }
    if staged {
        // A hard reset leaves new files alone, unless they were staged.
        for file in &status.staged {
            add(&file.path, if file.status == "deleted" { "deleted" } else { "modified" });
        }
    } else {
        for file in &status.untracked {
            add(&file.path, "new");
        }
    }
    Ok(out)
}

fn root() -> PathBuf {
    let base = if cfg!(test) { std::env::temp_dir().join("gitflow-tests") } else { crate::paths::data_dir() };
    crate::paths::private_dir(base.join("recovery"))
}

fn folder(id: &str) -> Result<PathBuf, String> {
    // Ids are ours (`uuid`); anything else is an attempt to walk out of the folder.
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(format!("not a recovery copy: {id}"));
    }
    Ok(root().join(id))
}

/// Copies what [`preview`] says can be copied. `None` when that is nothing.
///
/// Called right before the discard, under the same lock: what is copied is what is discarded.
pub fn keep(path: &str, paths: &[String], staged: bool, reason: &str) -> Result<Option<Copy>, String> {
    let files = preview(path, paths, staged)?;
    if !files.iter().any(|f| f.missing.is_none()) {
        return Ok(None);
    }
    let repo = open(path)?;
    let workdir = repo.workdir().ok_or("bare repository")?.to_path_buf();
    let now = super::drift::current(&repo);
    let time = chrono::Utc::now().timestamp();
    let copy = Copy {
        id: uuid::Uuid::new_v4().to_string(),
        repo_path: path.to_string(),
        branch: now.branch,
        head_oid: now.head_oid,
        reason: reason.to_string(),
        time,
        expires: time + KEEP_DAYS * 86_400,
        files,
    };
    let dir = crate::paths::private_dir(folder(&copy.id)?);
    let written = (|| -> std::io::Result<()> {
        for (i, file) in copy.files.iter().enumerate() {
            if file.missing.is_none() && file.kind != "deleted" {
                // By number: a file's own name may not be one another system can hold.
                std::fs::copy(workdir.join(&file.path), dir.join(i.to_string()))?;
            }
        }
        std::fs::write(dir.join("copy.json"), serde_json::to_vec(&copy).unwrap_or_default())
    })();
    if let Err(e) = written {
        // A copy that is not whole is no reason to discard: the caller stops here.
        let _ = std::fs::remove_dir_all(&dir);
        return Err(format!("RECOVERY_FAILED: {e}"));
    }
    clean();
    Ok(Some(copy))
}

fn read(dir: &Path) -> Option<Copy> {
    serde_json::from_slice(&std::fs::read(dir.join("copy.json")).ok()?).ok()
}

/// The copies there are, newest first; of one repository when given.
pub fn list(repo_path: Option<&str>) -> Vec<Copy> {
    let Ok(entries) = std::fs::read_dir(root()) else { return vec![] };
    let mut copies: Vec<Copy> = entries.flatten().filter_map(|e| read(&e.path())).collect();
    copies.retain(|c| repo_path.is_none_or(|p| p == c.repo_path));
    copies.sort_by_key(|c| std::cmp::Reverse(c.time));
    copies
}

/// Forgets what has expired and, past the total size, the oldest.
pub fn clean() {
    let now = chrono::Utc::now().timestamp();
    let mut size = 0;
    for copy in list(None) {
        size += copy.files.iter().filter(|f| f.missing.is_none()).map(|f| f.size).sum::<u64>();
        if copy.expires < now || size > MAX_ALL {
            let _ = forget(&copy.id);
        }
    }
}

pub fn forget(id: &str) -> Result<(), String> {
    std::fs::remove_dir_all(folder(id)?).map_err(|e| e.to_string())
}

/// The text of a kept file, to look at before bringing it back.
pub fn read_file(id: &str, file: &str) -> Result<Vec<u8>, String> {
    let dir = folder(id)?;
    let copy = read(&dir).ok_or("that recovery copy is gone")?;
    let at = copy.files.iter().position(|f| f.path == file && f.missing.is_none()).ok_or("that file was not kept")?;
    std::fs::read(dir.join(at.to_string())).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub written: Vec<String>,
    /// Files with changes of their own now: the copy is left beside them, under this name.
    pub beside: Vec<String>,
}

/// Puts files back in the folder. One that has changed since — it is not as git has it — is not
/// overwritten: the copy goes next to it. The index is not touched.
pub fn restore(id: &str, paths: &[String]) -> Result<Restored, String> {
    let dir = folder(id)?;
    let copy = read(&dir).ok_or("that recovery copy is gone")?;
    let repo = open(&copy.repo_path)?;
    let workdir = repo.workdir().ok_or("bare repository")?.to_path_buf();
    let mut done = Restored { written: vec![], beside: vec![] };
    for (i, file) in copy.files.iter().enumerate() {
        if file.missing.is_some() || file.kind == "deleted" || !(paths.is_empty() || paths.contains(&file.path)) {
            continue;
        }
        let bytes = std::fs::read(dir.join(i.to_string())).map_err(|e| format!("{}: {e}", file.path))?;
        let full = workdir.join(&file.path);
        // A link put in the way since would send the write somewhere else.
        let real_parent = full.parent().map(Path::to_path_buf).unwrap_or_else(|| workdir.clone());
        std::fs::create_dir_all(&real_parent).map_err(|e| format!("{}: {e}", file.path))?;
        let inside =
            real_parent.canonicalize().ok().zip(workdir.canonicalize().ok()).is_some_and(|(p, w)| p.starts_with(w));
        if !inside {
            return Err(format!("{}: outside the repository", file.path));
        }
        let taken = full.symlink_metadata().is_ok()
            && std::fs::read(&full).map_or(true, |now| now != bytes)
            && repo.status_file(Path::new(&file.path)).map_or(true, |s| {
                !s.is_empty() && !(s - git2::Status::INDEX_MODIFIED - git2::Status::INDEX_NEW).is_empty()
            });
        let (to, list) = if taken { (beside(&full), &mut done.beside) } else { (full.clone(), &mut done.written) };
        std::fs::write(&to, bytes).map_err(|e| format!("{}: {e}", file.path))?;
        #[cfg(unix)]
        if file.executable {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&to, std::fs::Permissions::from_mode(0o755));
        }
        list.push(to.strip_prefix(&workdir).unwrap_or(&to).to_string_lossy().replace('\\', "/"));
    }
    Ok(done)
}

fn beside(path: &Path) -> PathBuf {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    (1..)
        .map(|n| {
            path.with_file_name(format!("{name}.recovered{}", if n == 1 { String::new() } else { format!("-{n}") }))
        })
        .find(|p| !p.exists())
        .unwrap_or_else(|| path.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> (tempfile::TempDir, String) {
        let dir = tempfile::tempdir().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "t").unwrap();
        config.set_str("user.email", "t@example.invalid").unwrap();
        config.set_bool("core.autocrlf", false).unwrap();
        std::fs::write(dir.path().join("a.txt"), "one\n").unwrap();
        let path = dir.path().to_str().unwrap().to_string();
        crate::git::diff::stage_all(&path).unwrap();
        crate::git::diff::commit(&path, "one", None, None).unwrap();
        (dir, path)
    }

    #[test]
    fn what_was_discarded_comes_back() {
        let (dir, path) = repo();
        std::fs::write(dir.path().join("a.txt"), "two\n").unwrap();
        std::fs::create_dir_all(dir.path().join("new dir")).unwrap();
        std::fs::write(dir.path().join("new dir/ñ.txt"), b"\xff\x00raw").unwrap();
        let copy = keep(&path, &[], false, "discard").unwrap().unwrap();
        crate::git::diff::discard_all_changes(&path).unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join("a.txt")).unwrap(), "one\n");
        let done = restore(&copy.id, &[]).unwrap();
        assert_eq!(done.written.len(), 2);
        assert_eq!(std::fs::read_to_string(dir.path().join("a.txt")).unwrap(), "two\n");
        assert_eq!(std::fs::read(dir.path().join("new dir/ñ.txt")).unwrap(), b"\xff\x00raw");
        assert!(list(Some(&path)).iter().any(|c| c.id == copy.id));
        forget(&copy.id).unwrap();
        assert!(restore(&copy.id, &[]).is_err());
    }

    #[test]
    fn a_file_changed_since_is_not_overwritten() {
        let (dir, path) = repo();
        std::fs::write(dir.path().join("a.txt"), "thrown away\n").unwrap();
        let copy = keep(&path, &["a.txt".into()], false, "discard").unwrap().unwrap();
        crate::git::diff::discard_file_changes(&path, "a.txt").unwrap();
        std::fs::write(dir.path().join("a.txt"), "newer work\n").unwrap();
        let done = restore(&copy.id, &[]).unwrap();
        assert_eq!(done.beside, ["a.txt.recovered"]);
        assert_eq!(std::fs::read_to_string(dir.path().join("a.txt")).unwrap(), "newer work\n");
        forget(&copy.id).unwrap();
    }

    #[test]
    fn credentials_are_never_copied_and_it_says_so() {
        let (dir, path) = repo();
        std::fs::write(dir.path().join(".env"), "X=1\n").unwrap();
        std::fs::write(dir.path().join("conf.txt"), format!("key = {}{}\n", "AKIA", "ABCDEFGHIJKLMNOP")).unwrap();
        let seen = preview(&path, &[], false).unwrap();
        assert!(seen.iter().all(|k| k.missing.as_deref() == Some("secret")), "{seen:?}");
        assert!(keep(&path, &[], false, "discard").unwrap().is_none());
        assert!(folder("../../etc").is_err());
    }
}
