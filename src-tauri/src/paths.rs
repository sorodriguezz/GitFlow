//! Where GitFlow keeps its data — never in a repository, and never in another application's folder.
//!
//! `GITFLOW_DATA_DIR` points an instance at another folder: a disposable profile for tests, or a
//! portable install.

use std::path::PathBuf;

pub const APP_ID: &str = "dev.sorodriguezz.gitflow";
pub const PROFILE_VAR: &str = "GITFLOW_DATA_DIR";

pub fn profile_dir() -> Option<PathBuf> {
    std::env::var_os(PROFILE_VAR).filter(|dir| !dir.is_empty()).map(PathBuf::from)
}

pub fn data_dir() -> PathBuf {
    profile_dir().unwrap_or_else(|| {
        dirs::data_local_dir().or_else(dirs::home_dir).unwrap_or_else(std::env::temp_dir).join(APP_ID)
    })
}

pub fn database() -> PathBuf {
    data_dir().join("gitflow.db")
}

/// A folder only this user can read, made if it is missing.
pub fn private_dir(dir: PathBuf) -> PathBuf {
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    dir
}

/// Files handed to git for the length of an operation: commit messages, rebase plans. Not the shared
/// temporary folder, which the system may empty while a rebase waits for its conflicts.
pub fn scratch() -> PathBuf {
    private_dir(if cfg!(test) { std::env::temp_dir().join("gitflow-tests") } else { data_dir().join("scratch") })
}

/// What a rebase left behind once it was finished somewhere else.
pub fn clean_scratch(older_than: std::time::Duration) {
    let Ok(entries) = std::fs::read_dir(scratch()) else { return };
    for entry in entries.flatten() {
        let old =
            entry.metadata().and_then(|m| m.modified()).is_ok_and(|at| at.elapsed().is_ok_and(|e| e > older_than));
        if old {
            let path = entry.path();
            let _ = if path.is_dir() { std::fs::remove_dir_all(path) } else { std::fs::remove_file(path) };
        }
    }
}
