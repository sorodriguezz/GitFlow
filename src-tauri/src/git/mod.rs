pub mod bisect;
pub mod blame;
pub mod blobs;
pub mod branch;
pub mod browse;
pub mod cli;
pub mod conflict;
pub mod diff;
pub mod drift;
pub mod features;
pub mod flow;
pub mod forecast;
pub mod graph;
pub mod history;
pub mod hunk;
pub mod identity;
pub mod inspect;
pub mod lanes;
pub mod line_history;
pub mod lines;
pub mod lock_rules;
pub mod merge;
pub mod no_mmap;
pub mod patch;
pub mod rebase;
pub mod recovery;
pub mod reflog;
pub mod remote_refs;
pub mod remotes;
pub mod repo;
pub mod scope;
pub mod stack;
pub mod stash;
pub mod submodule;
pub mod summary;
pub mod template;
#[cfg(test)]
pub mod testing;
pub mod tidy;
pub mod worktree;

use std::sync::{Mutex, MutexGuard, OnceLock};

/// One write at a time where writes would collide, and no more than that.
///
/// Two things are written: what every worktree of a repository shares (refs, configuration, the
/// stash) and what belongs to one of them (its index, HEAD, the state of a merge). [`write_lock`]
/// takes both, always the shared one first; [`index_lock`] takes only the second, which is all that
/// staging needs. So a slow rebase in one worktree does not hold another's staging, nor anything of
/// another repository.
///
/// Reads take neither: libgit2 reads a snapshot. Other programs are kept out by git's own lock files,
/// which are reported when found and never removed from here.
pub struct WriteGuard {
    _shared: MutexGuard<'static, ()>,
    _own: MutexGuard<'static, ()>,
}

pub fn write_lock(repo_path: &str) -> WriteGuard {
    WriteGuard { _shared: lock(Scope::Shared, repo_path), _own: lock(Scope::Own, repo_path) }
}

pub fn index_lock(repo_path: &str) -> MutexGuard<'static, ()> {
    lock(Scope::Own, repo_path)
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Scope {
    Shared,
    Own,
}

/// The mutex of a git directory. Leaked on purpose: one per repository opened, for as long as the app
/// runs, in exchange for a guard that borrows nothing.
fn lock(scope: Scope, repo_path: &str) -> MutexGuard<'static, ()> {
    type Table = std::collections::HashMap<(Scope, String), &'static Mutex<()>>;
    static TABLE: OnceLock<Mutex<Table>> = OnceLock::new();
    let mutex = {
        let mut table = TABLE.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner());
        *table.entry((scope, lock_key(scope, repo_path))).or_insert_with(|| Box::leak(Box::default()))
    };
    // A write that panicked left the repository as git left it; the lock guards no data of its own.
    mutex.lock().unwrap_or_else(|p| p.into_inner())
}

/// The git directory behind a path, however the path is spelled; the path itself when there is none
/// yet (`init`), or `""` for the user's global configuration.
fn lock_key(scope: Scope, repo_path: &str) -> String {
    let dir = git2::Repository::open(repo_path).ok().map(|repo| match scope {
        Scope::Shared => features::common_dir(&repo),
        Scope::Own => repo.path().to_path_buf(),
    });
    let dir = dir.unwrap_or_else(|| repo_path.into());
    let dir = dir.canonicalize().unwrap_or(dir);
    dir.to_string_lossy().replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// Told by `GIT_CONFIG_NOSYSTEM` to leave out the configuration of the machine, git does; libgit2 does not
/// know of it, and the two would write the same file with different ends of line. Before any repository is opened.
pub fn leave_system_config_out() {
    let told = std::env::var("GIT_CONFIG_NOSYSTEM").unwrap_or_default();
    if !["1", "true", "yes", "on"].contains(&told.to_lowercase().as_str()) {
        return;
    }
    for level in [git2::ConfigLevel::System, git2::ConfigLevel::ProgramData] {
        // SAFETY: nothing else uses libgit2 yet.
        if let Err(error) = unsafe { git2::opts::set_search_path(level, "") } {
            eprintln!("gitflow: {}", error.message());
        }
    }
}

#[cfg(test)]
mod lock_tests {
    use super::*;
    use std::sync::mpsc::channel;
    use std::time::Duration;

    fn free(take: impl FnOnce() + Send + 'static) -> bool {
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            take();
            let _ = tx.send(());
        });
        rx.recv_timeout(Duration::from_millis(300)).is_ok()
    }

    #[test]
    fn worktrees_share_refs_but_not_their_index() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("main");
        let repo = git2::Repository::init(&main).unwrap();
        let sig = git2::Signature::now("t", "t@example.invalid").unwrap();
        let tree = repo.find_tree(repo.index().unwrap().write_tree().unwrap()).unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "c", &tree, &[]).unwrap();
        let linked = dir.path().join("linked");
        repo.worktree("linked", &linked, None).unwrap();
        let text = |p: &std::path::Path| p.to_string_lossy().into_owned();
        let (a, b, other) = (text(&main), text(&linked), text(dir.path()));

        let held = write_lock(&a);
        let (b1, b2, a2, o) = (b.clone(), b, format!("{a}/"), other);
        assert!(free(move || drop(index_lock(&b1))), "the other worktree can still stage");
        assert!(!free(move || drop(write_lock(&b2))), "but not move a shared ref");
        assert!(!free(move || drop(index_lock(&a2))), "and this one waits, however it is spelled");
        assert!(free(move || drop(write_lock(&o))), "another repository waits for nobody");
        drop(held);
    }
}

/// The index entry at `rel`, or `None` — never git2's `Index::get_path` panic on a path that is not
/// relative to the repository: an editor buffer never saved reaches here as `/Sin título` (user log,
/// 2026-11-02: two panics on a tokio worker), and git2 `unwrap`s the conversion.
pub fn index_entry(index: &git2::Index, rel: &std::path::Path) -> Option<git2::IndexEntry> {
    if rel.as_os_str().is_empty() || rel.has_root() || rel.is_absolute() {
        return None;
    }
    index.get_path(rel, 0)
}

#[cfg(test)]
mod index_entry_tests {
    #[test]
    fn a_rooted_path_is_no_entry() {
        let dir = std::env::temp_dir().join(format!("gitflow-index-entry-{}", std::process::id()));
        let repo = git2::Repository::init(&dir).unwrap();
        let index = repo.index().unwrap();
        assert!(super::index_entry(&index, std::path::Path::new("/Sin título")).is_none());
        assert!(super::index_entry(&index, std::path::Path::new("")).is_none());
        assert!(super::index_entry(&index, std::path::Path::new("a.txt")).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
