//! Tells when a repository changed from outside: an editor saving, a terminal running git.
//!
//! One native watcher per working tree, kept while somebody holds it ([`Watchers::start`] with a
//! holder's name) and dropped with the last. Two windows on the same repository share it.
//!
//! A linked worktree keeps its index and HEAD in the repository it was added from, and its branches
//! too, so those folders are watched along with it: without them a commit made in a terminal inside
//! the worktree would go unseen.

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;

/// Folders of dependencies, which some platforms report file by file while they are being filled.
/// Anything else a build writes is known by the repository's own ignore rules: a project may well
/// keep a `dist` or a `build` under version control.
const DEPENDENCIES: [&str; 3] = ["node_modules", ".venv", "__pycache__"];

/// What changes inside the git folder without changing anything that is shown. `refs/remotes` and
/// `packed-refs` are not here: a fetch run in a terminal moves the graph.
const INTERNAL: [&str; 4] = ["objects", "logs", "lfs", "hooks"];

/// The gap between two notices of the same repository while changes keep coming.
const GAP: Duration = Duration::from_millis(400);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub repo_path: String,
    /// Something of git's changed — refs, index, an operation — or it is not known what did. When
    /// `false`, only files did, and the graph is where it was.
    pub git: bool,
}

/// What a watcher looks at, with real paths: on macOS the system reports `/private/var` for `/var`.
struct Roots {
    work: PathBuf,
    /// The git folder, and the shared one when it is another.
    git: Vec<PathBuf>,
}

impl Roots {
    fn of(repo_path: &str) -> Result<Self, String> {
        let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
        let repo = crate::git::repo::open(repo_path)?;
        let work = real(repo.workdir().unwrap_or_else(|| repo.path()));
        let mut git = vec![real(repo.path()), real(repo.commondir())];
        git.dedup();
        Ok(Roots { work, git })
    }

    /// The part of a path below the git folder, when it is in one.
    fn inside_git<'p>(&self, path: &'p Path) -> Option<&'p Path> {
        self.git.iter().find_map(|g| path.strip_prefix(g).ok())
    }
}

fn is_noise(roots: &Roots, path: &Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    if let Some(rest) = roots.inside_git(path) {
        let first = rest.components().next().and_then(|c| c.as_os_str().to_str()).unwrap_or_default();
        // The locks are git's own, and the file they guard is written right after.
        return name.ends_with(".lock")
            || ["FETCH_HEAD", "COMMIT_EDITMSG"].contains(&name)
            || INTERNAL.contains(&first);
    }
    let Ok(rest) = path.strip_prefix(&roots.work) else { return false };
    rest.components()
        .any(|c| matches!(c, Component::Normal(s) if s.to_str().is_some_and(|s| DEPENDENCIES.contains(&s))))
}

/// The repository's own ignore rules. Answers are kept by folder — a build writes thousands of files
/// into a handful of them — and forgotten when a rule file changes.
struct Rules {
    repo: Option<git2::Repository>,
    folders: HashMap<PathBuf, bool>,
}

impl Rules {
    fn ignores(&mut self, roots: &Roots, path: &Path) -> bool {
        let Some(repo) = &self.repo else { return false };
        let name = path.file_name().and_then(|n| n.to_str());
        if name == Some(".gitignore") || path.ends_with("info/exclude") {
            self.folders.clear();
            return false;
        }
        if roots.inside_git(path).is_some() {
            return false;
        }
        let Some(rel) = path.strip_prefix(&roots.work).ok().filter(|r| !r.as_os_str().is_empty()) else { return false };
        let folder = rel.parent().filter(|p| !p.as_os_str().is_empty()).is_some_and(|dir| {
            if self.folders.len() > 4096 {
                self.folders.clear();
            }
            *self.folders.entry(dir.to_path_buf()).or_insert_with(|| repo.is_path_ignored(dir).unwrap_or(false))
        });
        // A file followed by git in spite of the rules is a change like any other.
        (folder || repo.is_path_ignored(rel).unwrap_or(false))
            && !repo.index().is_ok_and(|mut index| index.read(false).is_ok() && index.get_path(rel, 0).is_some())
    }
}

struct Watched {
    /// Dropping it stops the system's watcher and closes the channel, which ends the thread.
    _watcher: RecommendedWatcher,
    holders: HashSet<String>,
}

type Notice = Arc<dyn Fn(Change) + Send + Sync>;

pub struct Watchers {
    open: Mutex<HashMap<String, Watched>>,
    notice: Notice,
}

impl Watchers {
    pub fn new(notice: Notice) -> Self {
        Watchers { open: Mutex::default(), notice }
    }

    pub fn start(&self, repo_path: &str, holder: &str) -> Result<(), String> {
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(watched) = open.get_mut(repo_path) {
            watched.holders.insert(holder.to_string());
            return Ok(());
        }
        let roots = Roots::of(repo_path)?;
        let (tx, rx) = channel();
        let mut watcher = notify::recommended_watcher(move |event| {
            let _ = tx.send(event);
        })
        .map_err(|e| e.to_string())?;
        watcher.watch(&roots.work, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
        for git in roots.git.iter().filter(|g| !g.starts_with(&roots.work)) {
            // The index and HEAD of a worktree sit right in its folder; the branches, below the shared one.
            watcher.watch(git, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
        }
        let (path, notice) = (repo_path.to_string(), self.notice.clone());
        std::thread::Builder::new()
            .name("watcher".into())
            .spawn(move || follow(path, roots, rx, notice))
            .map_err(|e| e.to_string())?;
        open.insert(repo_path.to_string(), Watched { _watcher: watcher, holders: HashSet::from([holder.to_string()]) });
        Ok(())
    }

    pub fn stop(&self, repo_path: &str, holder: &str) {
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(watched) = open.get_mut(repo_path) {
            watched.holders.remove(holder);
            if watched.holders.is_empty() {
                open.remove(repo_path);
            }
        }
    }

    /// Everything a window held, when it closes.
    pub fn release(&self, holder: &str) {
        self.open.lock().unwrap_or_else(|p| p.into_inner()).retain(|_, watched| {
            watched.holders.remove(holder);
            !watched.holders.is_empty()
        });
    }

    pub fn watching(&self) -> usize {
        self.open.lock().unwrap_or_else(|p| p.into_inner()).len()
    }
}

/// The first change of a burst is told at once and the rest together, once every [`GAP`]: a build or
/// a checkout is hundreds of events, and each notice is a reading of the repository. With nothing
/// waiting the thread sleeps on the channel and costs nothing.
fn follow(repo_path: String, roots: Roots, rx: Receiver<notify::Result<Event>>, notice: Notice) {
    let mut rules = Rules { repo: crate::git::repo::open(&repo_path).ok(), folders: HashMap::new() };
    let mut last: Option<Instant> = None;
    // `Some(git)` while there is something to tell.
    let mut waiting: Option<bool> = None;
    loop {
        let received = match (waiting, last) {
            (Some(_), Some(at)) => rx.recv_timeout(GAP.saturating_sub(at.elapsed())),
            _ => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match received {
            Ok(Ok(event)) => {
                if matches!(event.kind, notify::EventKind::Access(_)) {
                    continue;
                }
                // No path, or the system lost count of them: something changed, and that is all there is.
                let unknown = event.paths.is_empty() || event.need_rescan();
                let real: Vec<&PathBuf> =
                    event.paths.iter().filter(|p| !is_noise(&roots, p) && !rules.ignores(&roots, p)).collect();
                if unknown || !real.is_empty() {
                    let git = unknown || real.iter().any(|p| roots.inside_git(p).is_some());
                    waiting = Some(waiting.unwrap_or(false) || git);
                }
            }
            // Windows gives up on a burst it cannot hold.
            Ok(Err(_)) => waiting = Some(true),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        if let Some(git) = waiting {
            if last.is_none_or(|at| at.elapsed() >= GAP) {
                (notice)(Change { repo_path: repo_path.clone(), git });
                waiting = None;
                last = Some(Instant::now());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roots(work: &str, git: &[&str]) -> Roots {
        Roots { work: work.into(), git: git.iter().map(PathBuf::from).collect() }
    }

    #[test]
    fn what_a_terminal_does_with_git_is_seen() {
        let roots = roots("/w/build/app", &["/w/build/app/.git"]);
        for seen in [
            ".git/HEAD",
            ".git/index",
            ".git/refs/heads/main",
            ".git/refs/remotes/origin/main",
            ".git/packed-refs",
            ".git/MERGE_HEAD",
            ".git/rebase-merge/done",
            "src/main.rs",
            "dist/app.js",
            "Cargo.lock",
        ] {
            assert!(!is_noise(&roots, &roots.work.join(seen)), "{seen}");
        }
        for noise in
            [".git/objects/ab/cd", ".git/logs/HEAD", ".git/index.lock", ".git/FETCH_HEAD", "a/node_modules/x/i.js"]
        {
            assert!(is_noise(&roots, &roots.work.join(noise)), "{noise}");
        }
    }

    #[test]
    fn a_worktree_is_watched_where_its_index_is() {
        let roots = roots("/w/tree", &["/w/app/.git/worktrees/tree", "/w/app/.git"]);
        assert!(!is_noise(&roots, Path::new("/w/app/.git/worktrees/tree/index")));
        assert!(!is_noise(&roots, Path::new("/w/app/.git/refs/heads/main")));
        assert!(is_noise(&roots, Path::new("/w/app/.git/objects/ab/cd")));
    }

    #[test]
    fn ignored_files_are_not_changes_unless_git_follows_them() {
        let dir = tempfile::tempdir().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();
        let work = repo.workdir().unwrap().canonicalize().unwrap();
        std::fs::create_dir_all(work.join("dist")).unwrap();
        std::fs::write(work.join(".gitignore"), "dist/\n").unwrap();
        std::fs::write(work.join("dist/kept.js"), "x").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("dist/kept.js")).unwrap();
        index.write().unwrap();
        let roots = Roots::of(work.to_str().unwrap()).unwrap();
        let mut rules = Rules { repo: Some(repo), folders: HashMap::new() };
        assert!(rules.ignores(&roots, &work.join("dist/app.js")));
        assert!(!rules.ignores(&roots, &work.join("dist/kept.js")));
        assert!(!rules.ignores(&roots, &work.join("src.js")));
        std::fs::write(work.join(".gitignore"), "").unwrap();
        assert!(!rules.ignores(&roots, &work.join(".gitignore")));
        assert!(!rules.ignores(&roots, &work.join("dist/app.js")));
    }

    #[test]
    fn it_tells_and_stops_with_its_last_holder() {
        let dir = tempfile::tempdir().unwrap();
        git2::Repository::init(dir.path()).unwrap();
        let path = dir.path().to_str().unwrap().to_string();
        let (tx, rx) = channel();
        let watchers = Watchers::new(Arc::new(move |change| {
            let _ = tx.send(change);
        }));
        watchers.start(&path, "main").unwrap();
        watchers.start(&path, "second").unwrap();
        // The system may still be telling of the `init`.
        std::thread::sleep(Duration::from_millis(600));
        while rx.try_recv().is_ok() {}
        std::fs::write(dir.path().join("a.txt"), "x").unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(10)).unwrap().repo_path, path);
        watchers.stop(&path, "main");
        assert_eq!(watchers.watching(), 1);
        watchers.release("second");
        assert_eq!(watchers.watching(), 0);
    }
}
