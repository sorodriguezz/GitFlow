//! Whether a commit is about to land where, and with what, the user saw when they pressed the button.
//!
//! A message takes minutes to write. Meanwhile a terminal, another window or a tool may have switched
//! the branch, committed, or staged something else, and the commit would go somewhere nobody chose.

use git2::Repository;
use serde::{Deserialize, Serialize};

/// What moved: `branch`, `head` or `index`. Nothing was committed.
pub const COMMIT_DRIFT_PREFIX: &str = "COMMIT_DRIFT: ";

/// What the window had on screen.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommitTarget {
    /// `None` with HEAD detached.
    pub branch: Option<String>,
    /// `None` before the first commit.
    pub head_oid: Option<String>,
    pub index_version: String,
}

/// A digest of what is staged: every path with its content, mode and state.
///
/// Not of the index file: `git status` rewrites that to note the time of a file nobody changed, and
/// that would be a warning about nothing.
pub fn index_version(repo: &Repository) -> String {
    use std::hash::{Hash, Hasher};
    let Ok(mut index) = repo.index() else { return "none".to_string() };
    let _ = index.read(false);
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    for entry in index.iter() {
        // The two bits of `flags` that say which side of a conflict it is, and "to be added".
        (entry.path, entry.id.as_bytes(), entry.mode, entry.flags & 0x3000, entry.flags_extended & 0x2000)
            .hash(&mut hasher);
    }
    format!("{}-{:016x}", index.len(), hasher.finish())
}

pub fn current(repo: &Repository) -> CommitTarget {
    let head = repo.head().ok();
    let branch = match &head {
        Some(head) if head.is_branch() => head.shorthand().ok().map(str::to_string),
        Some(_) => None,
        None => super::repo::unborn_head_branch(repo),
    };
    CommitTarget {
        branch,
        head_oid: head.and_then(|h| h.target()).map(|id| id.to_string()),
        index_version: index_version(repo),
    }
}

/// Refuses when the repository is not where `expected` says any more.
pub fn guard(path: &str, expected: &CommitTarget) -> Result<(), String> {
    let now = current(&super::repo::open(path)?);
    let moved = if now.branch != expected.branch {
        "branch"
    } else if now.head_oid != expected.head_oid {
        "head"
    } else if now.index_version != expected.index_version {
        "index"
    } else {
        return Ok(());
    };
    Err(format!("{COMMIT_DRIFT_PREFIX}{moved}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_way_of_moving_is_named() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_str().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        repo.config().unwrap().set_str("user.name", "t").unwrap();
        repo.config().unwrap().set_str("user.email", "t@example.invalid").unwrap();
        std::fs::write(dir.path().join("a"), "1").unwrap();
        crate::git::diff::stage_file(path, "a").unwrap();
        let seen = current(&repo);
        assert!(guard(path, &seen).is_ok());

        std::fs::write(dir.path().join("b"), "1").unwrap();
        crate::git::diff::stage_file(path, "b").unwrap();
        assert_eq!(guard(path, &seen).unwrap_err(), format!("{COMMIT_DRIFT_PREFIX}index"));

        let seen = current(&repo);
        crate::git::diff::commit(path, "one", None, None).unwrap();
        assert_eq!(guard(path, &seen).unwrap_err(), format!("{COMMIT_DRIFT_PREFIX}head"));

        let seen = current(&repo);
        crate::git::branch::create_branch(path, "other", None).unwrap();
        crate::git::branch::checkout_local_branch(path, "other").unwrap();
        assert_eq!(guard(path, &seen).unwrap_err(), format!("{COMMIT_DRIFT_PREFIX}branch"));
    }
}
