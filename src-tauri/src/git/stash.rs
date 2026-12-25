use serde::{Deserialize, Serialize};

use super::repo::open;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StashInfo {
    pub index: usize,
    pub message: String,
    pub oid: String,
    /// The commit the stash was made on (its first parent) — where the graph hangs it.
    #[serde(default)]
    pub base_id: Option<String>,
    /// When it was made, seconds since the epoch.
    #[serde(default)]
    pub timestamp: i64,
}

pub fn list_stashes(path: &str) -> Result<Vec<StashInfo>, String> {
    let mut repo = open(path)?;
    let mut result = Vec::new();
    repo.stash_foreach(|index, message, oid| {
        result.push(StashInfo {
            index,
            message: plain(message).to_string(),
            oid: oid.to_string(),
            base_id: None,
            timestamp: 0,
        });
        true
    })
    .map_err(|e| e.message().to_string())?;
    for stash in &mut result {
        let Ok(commit) = git2::Oid::from_str(&stash.oid).and_then(|oid| repo.find_commit(oid)) else { continue };
        stash.base_id = commit.parent_id(0).ok().map(|id| id.to_string());
        stash.timestamp = commit.time().seconds();
    }
    Ok(result)
}

/// The stash is not in the list any more. Nothing was done.
pub const STASH_GONE_PREFIX: &str = "STASH_GONE: ";

/// What happened to the files and to the stash.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StashOutcome {
    /// `applied`, or `conflicts` when some files need the user's hand.
    pub status: String,
    /// It is still in the list.
    pub kept: bool,
    /// What was staged came back staged; otherwise it came back as ordinary changes.
    pub index_restored: bool,
}

/// Where a stash is *now*. Its position changes with every stash made or dropped, here or in a
/// terminal, so everything is asked for by commit and looked up under the write lock.
fn position(repo: &mut git2::Repository, oid: &str) -> Result<usize, String> {
    let mut at = None;
    repo.stash_foreach(|index, _, id| {
        if id.to_string() == oid {
            at = Some(index);
        }
        at.is_none()
    })
    .map_err(|e| e.message().to_string())?;
    at.ok_or_else(|| format!("{STASH_GONE_PREFIX}{oid}"))
}

/// Puts the changes away — all of them, or only `paths`. Through git, which runs the filters an LFS
/// file needs and knows how to keep what is staged apart from what is not.
pub fn stash_save(
    path: &str,
    message: Option<String>,
    include_untracked: bool,
    paths: &[String],
) -> Result<(), String> {
    let mut args = vec!["stash", "push"];
    if include_untracked {
        args.push("--include-untracked");
    }
    let message = message.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
    if let Some(message) = &message {
        args.extend(["-m", message]);
    }
    if !paths.is_empty() {
        args.push("--");
        args.extend(paths.iter().map(String::as_str));
    }
    let before = list_stashes(path)?.len();
    // Only with paths: git itself names everything as `:/` to take the new files away, and told to read
    // paths to the letter it finds none, leaving each of them both in the stash and in the folder.
    let env: &[(&str, &str)] = if paths.is_empty() { &[] } else { super::features::LITERAL };
    let out = super::cli::run_in(path, &args, env)?;
    if !out.success {
        return Err(out.detail());
    }
    if list_stashes(path)?.len() == before {
        return Err("NOTHING_TO_STASH: ".to_string());
    }
    Ok(())
}

/// A stash that is not all of the changes, or that does not take them away.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StashPart {
    /// Only what is staged; the rest stays as it is.
    Staged,
    /// A copy of the changes as they are now, which stay where they are. New files are not in it.
    Snapshot,
}

pub fn stash_part(path: &str, message: Option<String>, part: StashPart) -> Result<(), String> {
    super::merge::refuse_in_progress(&open(path)?)?;
    let message = message.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
    let nothing = || Err("NOTHING_TO_STASH: ".to_string());
    match part {
        StashPart::Staged => {
            let before = list_stashes(path)?.len();
            let mut args = vec!["stash", "push", "--staged"];
            if let Some(message) = &message {
                args.extend(["-m", message]);
            }
            super::cli::check(path, &args)?;
            if list_stashes(path)?.len() == before {
                return nothing();
            }
        }
        StashPart::Snapshot => {
            let made = super::cli::check(path, &["stash", "create"])?;
            let oid = made.stdout.trim();
            if oid.is_empty() {
                return nothing();
            }
            let repo = open(path)?;
            let id = git2::Oid::from_str(oid).map_err(|e| e.message().to_string())?;
            let own = repo.find_commit(id).ok().and_then(|c| c.summary().ok().flatten().map(str::to_string));
            let message = message.or(own).unwrap_or_else(|| "WIP".into());
            super::cli::check(path, &["stash", "store", "-m", &message, oid])?;
        }
    }
    Ok(())
}

fn bring_back(path: &str, oid: &str, pop: bool) -> Result<StashOutcome, String> {
    let index = {
        let mut repo = open(path)?;
        super::merge::refuse_in_progress(&repo)?;
        if repo.index().map_err(|e| e.message().to_string())?.has_conflicts() {
            return Err(format!("{}resolve the conflicts first", super::merge::UNRESOLVED_CONFLICTS_PREFIX));
        }
        position(&mut repo, oid)?
    };
    let name = format!("stash@{{{index}}}");
    // Always `apply`, and the drop only once it is known to have gone well: a pop that git itself ends
    // half-way must not decide what happens to the only copy.
    let mut index_restored = true;
    let mut out = super::cli::run_in(path, &["stash", "apply", "--index", &name], &[])?;
    if !out.success && out.combined().contains("without --index") {
        index_restored = false;
        out = super::cli::run_in(path, &["stash", "apply", &name], &[])?;
    }
    if !out.success {
        let conflicted = open(path)?.index().map_err(|e| e.message().to_string())?.has_conflicts();
        if conflicted {
            return Ok(StashOutcome { status: "conflicts".into(), kept: true, index_restored: false });
        }
        let detail = out.detail();
        if detail.contains("would be overwritten") || detail.contains("already exists, no checkout") {
            return Err(format!("{}{}", super::merge::MERGE_BLOCKED_PREFIX, named_files(&detail)));
        }
        return Err(detail);
    }
    if pop {
        let mut repo = open(path)?;
        let at = position(&mut repo, oid)?;
        repo.stash_drop(at).map_err(|e| e.message().to_string())?;
    }
    Ok(StashOutcome { status: "applied".into(), kept: !pop, index_restored })
}

/// The files git lists, one per indented line, in a refusal.
pub(super) fn named_files(detail: &str) -> String {
    let files: Vec<&str> = detail
        .lines()
        .filter_map(|line| {
            line.strip_prefix('\t').map(str::trim).or_else(|| line.trim().strip_suffix(" already exists, no checkout"))
        })
        .collect();
    files.join(", ")
}

pub fn stash_apply(path: &str, oid: &str) -> Result<StashOutcome, String> {
    bring_back(path, oid, false)
}

pub fn stash_pop(path: &str, oid: &str) -> Result<StashOutcome, String> {
    bring_back(path, oid, true)
}

/// Drops a stash, keeping it for a while under a backup ref: its name is the answer.
pub fn stash_drop(path: &str, oid: &str) -> Result<String, String> {
    let mut repo = open(path)?;
    let index = position(&mut repo, oid)?;
    let id = git2::Oid::from_str(oid).map_err(|e| e.message().to_string())?;
    let backup = super::reflog::backup(&repo, id, "drop-stash")?;
    repo.stash_drop(index).map_err(|e| e.message().to_string())?;
    Ok(backup)
}

/// Without the «On main: » git puts before what a person wrote. Where it was made is told by its place.
pub fn plain(message: &str) -> &str {
    match message.strip_prefix("On ").and_then(|rest| rest.split_once(": ")) {
        Some((branch, rest)) if !branch.contains(' ') && !rest.is_empty() => rest,
        _ => message,
    }
}

/// Gives a stash another message. Git has no such thing: it is taken out and put back, which leaves it
/// at the top. A backup ref holds it in between.
pub fn rename_stash(path: &str, oid: &str, new_message: &str) -> Result<(), String> {
    let backup = stash_drop(path, oid)?;
    let repo = open(path)?;
    let id = git2::Oid::from_str(oid).map_err(|e| e.message().to_string())?;
    // `reference` retargets `refs/stash` *and* appends the one reflog entry that is the stash list.
    repo.reference("refs/stash", id, true, new_message.trim()).map_err(|e| e.message().to_string())?;
    if let Ok(mut reference) = repo.find_reference(&backup) {
        let _ = reference.delete();
    }
    Ok(())
}

#[cfg(test)]
mod parts {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn a_part_is_put_away_or_copied() {
        let w = World::new();
        w.commit("a.txt", "1\n", "base");
        w.commit("b.txt", "1\n", "base");
        assert!(stash_part(w.path(), None, StashPart::Snapshot).unwrap_err().starts_with("NOTHING_TO_STASH"));
        std::fs::write(std::path::Path::new(w.path()).join("a.txt"), "2\n").unwrap();
        w.git(&["add", "a.txt"]);
        std::fs::write(std::path::Path::new(w.path()).join("b.txt"), "2\n").unwrap();
        let before = w.git(&["status", "--porcelain"]);
        stash_part(w.path(), Some("copy".into()), StashPart::Snapshot).unwrap();
        assert_eq!(w.git(&["status", "--porcelain"]), before);
        assert_eq!(list_stashes(w.path()).unwrap()[0].message, "copy");
        stash_part(w.path(), Some("staged".into()), StashPart::Staged).unwrap();
        assert_eq!(w.git(&["diff", "--name-only", "HEAD"]), "b.txt");
        assert_eq!(w.git(&["stash", "show", "--name-only", "stash@{0}"]), "a.txt");
        assert_eq!(list_stashes(w.path()).unwrap().len(), 2);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn init_repo_with_stashes() -> tempfile_dir::TempDir {
        let dir = tempfile_dir::TempDir::new();
        let path = dir.path();
        let run = |args: &[&str]| {
            let status = Command::new("git").args(args).current_dir(path).status().unwrap();
            assert!(status.success(), "git {:?} failed", args);
        };
        run(&["init", "-q"]);
        run(&["config", "user.email", "test@example.com"]);
        run(&["config", "user.name", "Test"]);
        fs::write(path.join("a.txt"), "one\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "init"]);

        fs::write(path.join("a.txt"), "two\n").unwrap();
        run(&["stash", "push", "-q", "-m", "first stash"]);
        fs::write(path.join("a.txt"), "three\n").unwrap();
        run(&["stash", "push", "-q", "-m", "second stash"]);
        dir
    }

    #[test]
    fn rename_top_stash_keeps_order() {
        let dir = init_repo_with_stashes();
        let path = dir.path().to_str().unwrap();

        // git prefixes a custom `-m` message with "On <branch>: " — assert on containment
        // rather than exact equality so this doesn't depend on the default branch name.
        let before = list_stashes(path).unwrap();
        assert_eq!(before.len(), 2);
        assert_eq!(before[0].message, "second stash");
        assert!(before[1].message.contains("first stash"));

        rename_stash(path, &before[0].oid, "renamed second").unwrap();

        let after = list_stashes(path).unwrap();
        assert_eq!(after.len(), 2, "no stash should be lost or duplicated");
        assert_eq!(after[0].message, "renamed second");
        assert!(after[1].message.contains("first stash"));
    }

    #[test]
    fn rename_non_top_stash_moves_it_to_top() {
        let dir = init_repo_with_stashes();
        let path = dir.path().to_str().unwrap();

        let oid = list_stashes(path).unwrap()[1].oid.clone();
        rename_stash(path, &oid, "renamed first").unwrap();

        let after = list_stashes(path).unwrap();
        assert_eq!(after.len(), 2, "no stash should be lost or duplicated");
        assert_eq!(after[0].message, "renamed first");
        assert!(after[1].message.contains("second stash"));
    }

    /// The list on screen can be old: a stash made since moved every index by one.
    #[test]
    fn a_stash_is_found_by_what_it_is_not_by_where_it_was() {
        let dir = init_repo_with_stashes();
        let path = dir.path().to_str().unwrap();
        let first = list_stashes(path).unwrap()[1].clone();
        fs::write(dir.path().join("a.txt"), "four\n").unwrap();
        stash_save(path, Some("third".into()), false, &[]).unwrap();
        assert_eq!(list_stashes(path).unwrap()[2].oid, first.oid);
        stash_drop(path, &first.oid).unwrap();
        let left: Vec<String> = list_stashes(path).unwrap().into_iter().map(|s| s.message).collect();
        assert_eq!(left.len(), 2);
        assert!(left.iter().all(|m| !m.contains("first")), "{left:?}");
        assert!(stash_drop(path, &first.oid).unwrap_err().starts_with(STASH_GONE_PREFIX));
    }

    /// A pop that conflicts must leave the stash where it was: it is the only copy.
    #[test]
    fn popping_into_a_conflict_keeps_the_stash() {
        let dir = init_repo_with_stashes();
        let path = dir.path().to_str().unwrap();
        fs::write(dir.path().join("a.txt"), "elsewhere\n").unwrap();
        let commit = Command::new("git").args(["commit", "-qam", "moved on"]).current_dir(dir.path()).status().unwrap();
        assert!(commit.success());
        let top = list_stashes(path).unwrap()[0].oid.clone();
        let outcome = stash_pop(path, &top).unwrap();
        assert_eq!((outcome.status.as_str(), outcome.kept), ("conflicts", true));
        assert_eq!(list_stashes(path).unwrap().len(), 2);
    }

    /// What was staged comes back staged.
    #[test]
    fn applying_gives_the_index_back() {
        let dir = init_repo_with_stashes();
        let path = dir.path().to_str().unwrap();
        fs::write(dir.path().join("staged.txt"), "s\n").unwrap();
        fs::write(dir.path().join("a.txt"), "loose\n").unwrap();
        crate::git::diff::stage_file(path, "staged.txt").unwrap();
        stash_save(path, None, true, &[]).unwrap();
        let top = list_stashes(path).unwrap()[0].oid.clone();
        let outcome = stash_apply(path, &top).unwrap();
        assert_eq!((outcome.status.as_str(), outcome.kept, outcome.index_restored), ("applied", true, true));
        let status = crate::git::repo::get_status(path).unwrap();
        assert_eq!(status.staged.len(), 1);
        assert_eq!(status.unstaged.len(), 1);
    }

    /// New files leave the folder with the stash and come back with it, all of them or only the chosen ones.
    #[test]
    fn new_files_go_with_the_stash_and_come_back() {
        let dir = init_repo_with_stashes();
        let path = dir.path().to_str().unwrap();
        let at = |name: &str| dir.path().join(name);
        fs::create_dir(at("sub")).unwrap();
        for name in ["new.txt", "sub/[x] ñ.txt", "sub/x.txt"] {
            fs::write(at(name), "n\n").unwrap();
        }
        stash_save(path, None, true, &["sub/[x] ñ.txt".into()]).unwrap();
        assert!(!at("sub/[x] ñ.txt").exists() && at("sub/x.txt").exists() && at("new.txt").exists());
        stash_save(path, None, true, &[]).unwrap();
        assert!(!at("sub").exists() && !at("new.txt").exists());
        for _ in 0..2 {
            let top = list_stashes(path).unwrap()[0].oid.clone();
            assert_eq!(stash_pop(path, &top).unwrap().status, "applied");
        }
        assert!(at("sub/[x] ñ.txt").exists() && at("sub/x.txt").exists() && at("new.txt").exists());
        assert_eq!(list_stashes(path).unwrap().len(), 2);
    }

    mod tempfile_dir {
        use std::env;
        use std::fs;
        use std::path::{Path, PathBuf};
        use std::sync::atomic::{AtomicU64, Ordering};

        static COUNTER: AtomicU64 = AtomicU64::new(0);

        pub struct TempDir(PathBuf);
        impl TempDir {
            pub fn new() -> Self {
                let n = COUNTER.fetch_add(1, Ordering::SeqCst);
                let p = env::temp_dir().join(format!("gitflow-stash-test-{}-{}", std::process::id(), n));
                fs::create_dir_all(&p).unwrap();
                TempDir(p)
            }
            pub fn path(&self) -> &Path {
                &self.0
            }
        }
        impl Drop for TempDir {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
    }
}
