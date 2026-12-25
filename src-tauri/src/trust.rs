//! Which repositories may run what they are configured to run.
//!
//! A repository can name programs in its own configuration — hooks, filters, an ssh command, a
//! credential helper, a file watcher — and git runs them. Opening a folder somebody sent you must not.
//! So a repository the user has not said they trust is only read, and only through libgit2, which runs
//! none of that; the git CLI, the network and every write are refused with [`UNTRUSTED_PREFIX`].
//!
//! The decision belongs to the real path of the shared git directory: a symlink to it is the same
//! repository, and so are its worktrees, which share its configuration and hooks. It is kept in
//! GitFlow's own database; git's `safe.directory` is never touched.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

pub const UNTRUSTED_PREFIX: &str = "UNTRUSTED: ";

fn granted() -> &'static RwLock<HashSet<PathBuf>> {
    static GRANTED: OnceLock<RwLock<HashSet<PathBuf>>> = OnceLock::new();
    GRANTED.get_or_init(Default::default)
}

/// What a decision about `path` is attached to: the canonical shared git directory.
pub fn key_of(path: &Path) -> Option<PathBuf> {
    let repo = git2::Repository::open(path).ok()?;
    let dir = crate::git::features::common_dir(&repo);
    Some(dir.canonicalize().unwrap_or(dir))
}

/// Trusts a key read back from the database.
pub fn load(keys: impl IntoIterator<Item = PathBuf>) {
    granted().write().unwrap_or_else(|p| p.into_inner()).extend(keys);
}

/// Trusts the repository at `path`, answering the key to store.
pub fn grant(path: &Path) -> Result<PathBuf, String> {
    let key = key_of(path).ok_or_else(|| format!("{} is not a git repository", path.display()))?;
    load([key.clone()]);
    Ok(key)
}

pub fn revoke(path: &Path) -> Option<PathBuf> {
    let key = key_of(path)?;
    granted().write().unwrap_or_else(|p| p.into_inner()).remove(&key);
    Some(key)
}

pub fn is_trusted(path: &Path) -> bool {
    // The unit tests of the engine are about git, not about this: `tests/desktop/reading.test.ts` is.
    if cfg!(test) {
        return true;
    }
    key_of(path).is_some_and(|key| granted().read().unwrap_or_else(|p| p.into_inner()).contains(&key))
}

pub fn require(path: &str) -> Result<(), String> {
    if is_trusted(Path::new(path)) {
        Ok(())
    } else if key_of(Path::new(path)).is_none() {
        // Not a repository, or one libgit2 refuses to open (another user owns it): its own words.
        crate::git::repo::open(path).map(|_| ())
    } else {
        Err(format!("{UNTRUSTED_PREFIX}{path}"))
    }
}
