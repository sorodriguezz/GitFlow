//! Branches made on top of another one that has since been written again: an amend, a rebase or a squash
//! gives its commits other names, and whoever was over them stays over the old ones.
//!
//! What a branch was is in its own reflog, so this works whoever rewrote it, and with a rebase that
//! stopped half way and was finished later. The commits are put on the new ones in memory: no file is
//! touched, unless the branch is the one checked out, and one that would conflict is left where it is.

use std::collections::{HashMap, HashSet};

use git2::{BranchType, Commit, MergeOptions, Oid, Repository, Sort};
use serde::{Deserialize, Serialize};

use super::cli;
use super::graph::{build_commit_info, build_ref_map, CommitInfo};
use super::reflog;
use super::repo::open;

/// How many of its last moves are looked at, and how far each side is walked.
const MOVES: usize = 60;
const FAR: usize = 2000;
/// As many as `forecast` answers for.
const MOST: usize = 200;

pub const STACK_CONFLICT_PREFIX: &str = "STACK_CONFLICT: ";
/// A branch is not where the screen that asked says. Nothing was done.
pub const STACK_STALE_PREFIX: &str = "STACK_STALE: ";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Follower {
    pub name: String,
    pub oid: String,
    /// The last commit of the old version that it has.
    pub base: String,
    /// What takes its place in the new one.
    pub onto: String,
    pub onto_summary: String,
    /// Its own, oldest first: those that would be written again.
    pub commits: Vec<CommitInfo>,
    /// Of the old version, those with nothing like them in the new one: it would lose them.
    pub left: Vec<CommitInfo>,
    /// It has an upstream that would have to be replaced.
    pub published: bool,
    /// Why it cannot be moved: `locked`, `worktree`, `merges` or `far`.
    pub kept: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Move {
    pub name: String,
    pub from: String,
    pub to: String,
}

fn text(e: git2::Error) -> String {
    e.message().to_string()
}

fn tip_of(repo: &Repository, name: &str) -> Result<Oid, String> {
    let branch = repo.find_branch(name, BranchType::Local).map_err(text)?;
    branch.get().target().ok_or_else(|| format!("{STACK_STALE_PREFIX}{name}"))
}

/// What `tip` has and `hidden` does not, newest first. `None` when it is more than [`FAR`].
fn only(repo: &Repository, tips: &[Oid], hidden: Oid) -> Result<Option<Vec<Oid>>, String> {
    let mut walk = repo.revwalk().map_err(text)?;
    walk.set_sorting(Sort::TOPOLOGICAL).map_err(text)?;
    for tip in tips {
        walk.push(*tip).map_err(text)?;
    }
    walk.hide(hidden).map_err(text)?;
    let all = walk.take(FAR + 1).collect::<Result<Vec<_>, _>>().map_err(text)?;
    Ok((all.len() <= FAR).then_some(all))
}

fn patch_id(repo: &Repository, commit: &Commit) -> Option<Oid> {
    let parent = commit.parent(0).ok()?;
    let diff = repo.diff_tree_to_tree(Some(&parent.tree().ok()?), Some(&commit.tree().ok()?), None).ok()?;
    diff.patchid(None).ok()
}

/// Which commit of the new version is each one of the old. A commit written again keeps its author and
/// the moment it was written; those of the same moment are told apart by what they say, and by what
/// they do.
fn counterparts(repo: &Repository, old: &[Oid], new: &[Oid]) -> HashMap<Oid, Oid> {
    let find = |ids: &[Oid]| ids.iter().filter_map(|id| repo.find_commit(*id).ok()).collect::<Vec<_>>();
    let (old, new) = (find(old), find(new));
    let key = |c: &Commit| (c.author().email_bytes().to_vec(), c.author().when().seconds());
    let mut by_key: HashMap<_, Vec<&Commit>> = HashMap::new();
    for commit in &new {
        by_key.entry(key(commit)).or_default().push(commit);
    }
    let (mut found, mut taken) = (HashMap::new(), HashSet::new());
    let same: [&dyn Fn(&Commit, &Commit) -> bool; 3] = [
        &|a, b| a.summary_bytes() == b.summary_bytes(),
        &|a, b| patch_id(repo, a).is_some_and(|id| patch_id(repo, b) == Some(id)),
        &|_, _| true,
    ];
    for alike in same {
        for commit in &old {
            if found.contains_key(&commit.id()) {
                continue;
            }
            let options = by_key.get(&key(commit)).into_iter().flatten();
            if let Some(one) = options.into_iter().find(|c| !taken.contains(&c.id()) && alike(commit, c)) {
                taken.insert(one.id());
                found.insert(commit.id(), one.id());
            }
        }
    }
    found
}

/// The branches that were over what `name` was, and are not over what it is.
pub fn above(path: &str, name: &str) -> Result<Vec<Follower>, String> {
    let repo = open(path)?;
    let tip = tip_of(&repo, name)?;
    let Ok(log) = repo.reflog(&format!("refs/heads/{name}")) else { return Ok(vec![]) };
    let mut was: Vec<Oid> = Vec::new();
    for entry in log.iter().take(MOVES) {
        for id in [entry.id_new(), entry.id_old()] {
            if !id.is_zero() && id != tip && !was.contains(&id) && repo.find_commit(id).is_ok() {
                was.push(id);
            }
        }
    }
    was.retain(|id| !repo.graph_descendant_of(tip, *id).unwrap_or(true));
    if was.is_empty() {
        return Ok(vec![]);
    }
    let Some(gone) = only(&repo, &was, tip)? else { return Ok(vec![]) };
    let gone_set: HashSet<Oid> = gone.iter().copied().collect();
    let config = repo.config().map_err(text)?;
    let held = super::worktree::held_elsewhere(&repo);
    let refs = build_ref_map(&repo);
    let mut out = Vec::new();
    for branch in repo.branches(Some(BranchType::Local)).map_err(text)?.flatten().map(|(b, _)| b) {
        let (Ok(Some(other)), Some(at)) = (branch.name().map(|n| n.map(str::to_string)), branch.get().target()) else {
            continue;
        };
        if other == name || at == tip {
            continue;
        }
        let Some(all) = only(&repo, &[at], tip)? else { continue };
        let (old, own): (Vec<Oid>, Vec<Oid>) = all.into_iter().partition(|id| gone_set.contains(id));
        let Some(&base) = old.first().filter(|_| !own.is_empty()) else { continue };
        // What came to the branch since it and the old version were the same.
        let fork = repo.merge_base(base, tip).map_err(text);
        let Ok(fork) = fork else { continue };
        let Some(new) = only(&repo, &[tip], fork)? else { continue };
        let (onto, left) = match place(&repo, &old, &new, base) {
            Some(found) => found,
            // Nothing says that it is the same work written again: it only went somewhere else.
            None => continue,
        };
        let info = |ids: &[Oid]| -> Result<Vec<CommitInfo>, String> {
            ids.iter().rev().map(|id| build_commit_info(&repo, *id, &refs)).collect()
        };
        let merges = own.iter().any(|id| repo.find_commit(*id).is_ok_and(|c| c.parent_count() != 1));
        let kept = if held.contains_key(&other) {
            Some("worktree")
        } else if super::branch::is_locked(&config, &other) {
            Some("locked")
        } else if merges {
            Some("merges")
        } else if own.len() > MOST {
            Some("far")
        } else {
            None
        };
        out.push(Follower {
            oid: at.to_string(),
            base: base.to_string(),
            onto: onto.to_string(),
            onto_summary: repo
                .find_commit(onto)
                .ok()
                .and_then(|c| c.summary().ok().flatten().map(str::to_string))
                .unwrap_or_default(),
            commits: info(&own)?,
            left: info(&left)?,
            published: branch.upstream().is_ok(),
            kept: kept.map(str::to_string),
            name: other,
        });
    }
    // One that is over another goes after it.
    out.sort_by(|a, b| (a.commits.len(), &a.name).cmp(&(b.commits.len(), &b.name)));
    Ok(out)
}

/// Where in the new version goes what was over `base`, and what of the old one, newest first, is no more.
fn place(repo: &Repository, old: &[Oid], new: &[Oid], base: Oid) -> Option<(Oid, Vec<Oid>)> {
    let tree = |id: Oid| repo.find_commit(id).ok().map(|c| c.tree_id());
    let pairs = counterparts(repo, old, new);
    // The same files: joined into fewer commits, or only told in another way.
    let whole = tree(base).and_then(|files| new.iter().find(|id| tree(**id) == Some(files)));
    if let Some(same) = pairs.get(&base).filter(|id| tree(**id) == tree(base)).or(whole) {
        return Some((*same, vec![]));
    }
    let onto = old.iter().find_map(|id| pairs.get(id))?;
    Some((*onto, old.iter().filter(|id| !pairs.contains_key(id)).copied().collect()))
}

/// Puts `names` on what `branch` is now, if both are where the screen said. All of them or none.
pub fn restack(path: &str, branch: &str, tip: &str, moving: &[Move]) -> Result<Vec<Move>, String> {
    let repo = open(path)?;
    super::merge::refuse_in_progress(&repo)?;
    if tip_of(&repo, branch)?.to_string() != tip {
        return Err(format!("{STACK_STALE_PREFIX}{branch}"));
    }
    let found = above(path, branch)?;
    let writer = Writer::new(path, &repo)?;
    let mut again: HashMap<Oid, Oid> = HashMap::new();
    let mut moves = Vec::new();
    for asked in moving {
        let Some(one) = found.iter().find(|f| f.name == asked.name && f.oid == asked.from && f.onto == asked.to) else {
            return Err(format!("{STACK_STALE_PREFIX}{}", asked.name));
        };
        if one.kept.is_some() {
            return Err(format!("{STACK_STALE_PREFIX}{}", one.name));
        }
        let mut now = Oid::from_str(&one.onto).map_err(text)?;
        for commit in &one.commits {
            let id = Oid::from_str(&commit.id).map_err(text)?;
            now = match again.get(&id) {
                Some(done) => *done,
                None => writer.over(&repo, id, now, &one.name)?,
            };
            again.insert(id, now);
        }
        moves.push(Move { name: one.name.clone(), from: one.oid.clone(), to: now.to_string() });
    }
    carry_out(path, &moves, &format!("rebase: moved with {branch}"), "restack")?;
    Ok(moves)
}

/// Moves branches from where they are to where they are told, keeping where they were. The one checked out
/// goes with its files, and stops everything if there is uncommitted work in the way.
pub fn carry_out(path: &str, moves: &[Move], log: &str, reason: &str) -> Result<(), String> {
    let repo = open(path)?;
    super::merge::refuse_in_progress(&repo)?;
    let held = super::worktree::held_elsewhere(&repo);
    let mut steps = Vec::new();
    for one in moves {
        super::branch::guard_branch_unlocked_at(path, &one.name)?;
        if let Some(folder) = held.get(&one.name) {
            return Err(format!("{}{folder}", crate::remote::BRANCH_IN_WORKTREE_PREFIX));
        }
        let (from, to) = (Oid::from_str(&one.from).map_err(text)?, Oid::from_str(&one.to).map_err(text)?);
        repo.find_commit(to).map_err(text)?;
        steps.push((format!("refs/heads/{}", one.name), &one.name, from, to));
    }
    let head = repo.head().ok().filter(|h| h.is_branch()).and_then(|h| h.name().ok().map(str::to_string));
    let (mine, others): (Vec<_>, Vec<_>) = steps.iter().partition(|s| head.as_deref() == Some(s.0.as_str()));
    let mut names = repo.transaction().map_err(text)?;
    for (full, name, from, _) in &steps {
        if head.as_deref() != Some(full.as_str()) {
            names.lock_ref(full).map_err(text)?;
        }
        if tip_of(&repo, name)? != *from {
            return Err(format!("{STACK_STALE_PREFIX}{name}"));
        }
    }
    for (_, _, from, _) in &steps {
        reflog::backup(&repo, *from, reason)?;
    }
    let who = super::identity::repo_signature(&repo)?;
    // The one that can still say no goes first.
    for (_, _, _, to) in mine {
        let target = repo.find_commit(*to).map_err(text)?;
        reflog::keep_reset(&repo, &target, &format!("reset: moving to {to} ({reason})"))?;
    }
    for (full, _, _, to) in others {
        names.set_target(full, *to, Some(&who), log).map_err(text)?;
    }
    names.commit().map_err(text)
}

/// Writes commits as this repository wants them written.
struct Writer {
    path: String,
    who: git2::Signature<'static>,
    /// Signed ones are git's to make.
    signs: bool,
}

impl Writer {
    fn new(path: &str, repo: &Repository) -> Result<Self, String> {
        let signs = repo.config().and_then(|c| c.get_bool("commit.gpgsign")).unwrap_or(false);
        Ok(Writer { path: path.to_string(), who: super::identity::repo_signature(repo)?, signs })
    }

    /// The commit `id` again, over `parent`. One whose change is already there is not written.
    fn over(&self, repo: &Repository, id: Oid, parent: Oid, branch: &str) -> Result<Oid, String> {
        let commit = repo.find_commit(id).map_err(text)?;
        let under = repo.find_commit(parent).map_err(text)?;
        let before = commit.parent(0).and_then(|p| p.tree()).map_err(text)?;
        let (now, theirs) = (under.tree().map_err(text)?, commit.tree().map_err(text)?);
        let mut options = MergeOptions::new();
        options.find_renames(true);
        let mut index = repo.merge_trees(&before, &now, &theirs, Some(&options)).map_err(text)?;
        if index.has_conflicts() {
            return Err(format!("{STACK_CONFLICT_PREFIX}{branch}"));
        }
        let tree = index.write_tree_to(repo).map_err(text)?;
        if tree == now.id() && before.id() != theirs.id() {
            return Ok(parent);
        }
        match commit.message_raw() {
            Ok(message) if !self.signs && commit.message_encoding().ok().flatten().is_none() => {
                let tree = repo.find_tree(tree).map_err(text)?;
                repo.commit(None, &commit.author(), &self.who, message, &tree, &[&under]).map_err(text)
            }
            _ => self.by_git(&commit, tree, parent),
        }
    }

    fn by_git(&self, commit: &Commit, tree: Oid, parent: Oid) -> Result<Oid, String> {
        let file = crate::paths::scratch().join(format!("message-{}.txt", uuid::Uuid::new_v4()));
        std::fs::write(&file, commit.message_raw_bytes()).map_err(|e| e.to_string())?;
        let author = commit.author();
        let (name, email) =
            (String::from_utf8_lossy(author.name_bytes()), String::from_utf8_lossy(author.email_bytes()));
        let minutes = author.when().offset_minutes();
        let sign = if minutes < 0 { '-' } else { '+' };
        let date = format!("@{} {sign}{:02}{:02}", author.when().seconds(), minutes.abs() / 60, minutes.abs() % 60);
        let encoding = commit.message_encoding().ok().flatten().unwrap_or("UTF-8");
        let encoding = format!("i18n.commitEncoding={encoding}");
        let (tree, parent) = (tree.to_string(), parent.to_string());
        let mut args = vec!["-c", &encoding, "commit-tree"];
        if self.signs {
            args.push("-S");
        }
        let message = file.to_string_lossy();
        args.extend([tree.as_str(), "-p", &parent, "-F", &message]);
        let env = [("GIT_AUTHOR_NAME", name.as_ref()), ("GIT_AUTHOR_EMAIL", &email), ("GIT_AUTHOR_DATE", &date)];
        let out = cli::run_in(&self.path, &args, &env);
        let _ = std::fs::remove_file(&file);
        let out = out?;
        if !out.success {
            return Err(out.detail());
        }
        Oid::from_str(out.stdout.trim()).map_err(text)
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    /// main ← a (one, two) ← b (three) ← c (four), and d from the first commit of a.
    fn stacked() -> World {
        let w = World::new();
        w.commit("base.txt", "1\n", "base");
        w.git(&["branch", "-M", "main"]);
        w.git(&["switch", "-q", "-c", "a"]);
        w.commit("one.txt", "1\n", "one");
        w.git(&["branch", "d"]);
        w.commit("two.txt", "1\n", "two");
        w.git(&["switch", "-q", "-c", "b"]);
        w.commit("three.txt", "1\n", "three");
        w.git(&["switch", "-q", "-c", "c"]);
        w.commit("four.txt", "1\n", "four");
        w.git(&["switch", "-q", "d"]);
        w.commit("five.txt", "1\n", "five");
        w.git(&["switch", "-q", "a"]);
        w
    }

    fn names(all: &[Follower]) -> Vec<(&str, usize, usize)> {
        all.iter().map(|f| (f.name.as_str(), f.commits.len(), f.left.len())).collect()
    }

    fn all(found: &[Follower]) -> Vec<Move> {
        found.iter().map(|f| Move { name: f.name.clone(), from: f.oid.clone(), to: f.onto.clone() }).collect()
    }

    fn log(w: &World, rev: &str) -> String {
        w.git(&["log", "--format=%s", rev]).replace('\n', " ")
    }

    #[test]
    fn what_was_over_a_rebased_branch_follows_it() {
        let w = stacked();
        assert!(above(w.path(), "a").unwrap().is_empty());
        w.git(&["switch", "-q", "main"]);
        w.commit("main.txt", "1\n", "apart");
        w.git(&["rebase", "-q", "main", "a"]);
        let found = above(w.path(), "a").unwrap();
        assert_eq!(names(&found), [("b", 1, 0), ("d", 1, 0), ("c", 2, 0)]);
        assert_eq!(found[1].onto, w.git(&["rev-parse", "a~1"]), "d goes on what its commit became");
        let was = w.git(&["rev-parse", "c"]);
        let status = w.git(&["status", "--porcelain"]);
        let moves = restack(w.path(), "a", &w.head(), &all(&found)).unwrap();
        assert_eq!(log(&w, "c"), "four three two one apart base");
        assert_eq!(log(&w, "d"), "five one apart base");
        assert_eq!(w.git(&["rev-parse", "c~1"]), w.git(&["rev-parse", "b"]), "still one over the other");
        assert_eq!(w.git(&["status", "--porcelain"]), status);
        assert!(above(w.path(), "a").unwrap().is_empty() && above(w.path(), "b").unwrap().is_empty());
        let back: Vec<Move> = moves.into_iter().map(|m| Move { from: m.to, to: m.from, name: m.name }).collect();
        carry_out(w.path(), &back, "back", "undo").unwrap();
        assert_eq!(w.git(&["rev-parse", "c"]), was);
        assert!(carry_out(w.path(), &back, "back", "undo").unwrap_err().starts_with(STACK_STALE_PREFIX));
    }

    #[test]
    fn amended_joined_and_dropped_ones_are_told_apart() {
        let w = stacked();
        std::fs::write(std::path::Path::new(w.path()).join("two.txt"), "2\n").unwrap();
        w.git(&["commit", "-q", "-a", "--amend", "-m", "two, better"]);
        let found = above(w.path(), "a").unwrap();
        assert_eq!(names(&found), [("b", 1, 0), ("c", 2, 0)], "d was over a commit that is still there");
        restack(w.path(), "a", &w.head(), &all(&found)).unwrap();
        assert_eq!(log(&w, "b"), "three two, better one base");

        w.git(&["reset", "-q", "--soft", "main"]);
        w.git(&["commit", "-q", "-m", "both"]);
        let found = above(w.path(), "a").unwrap();
        assert_eq!(found.iter().find(|f| f.name == "b").unwrap().left.len(), 0, "the same files");
        restack(w.path(), "a", &w.head(), &all(&found[..1])).unwrap();
        assert_eq!(log(&w, "b"), "three both base");
    }

    #[test]
    fn a_branch_that_only_went_elsewhere_drags_nobody() {
        let w = stacked();
        // The last commit goes to a branch of its own, and this one goes on without it.
        w.git(&["reset", "-q", "--hard", "HEAD~1"]);
        assert!(above(w.path(), "a").unwrap().is_empty());
        w.git(&["-c", "user.email=other@example.invalid", "commit", "-q", "--allow-empty", "-m", "another"]);
        assert!(above(w.path(), "a").unwrap().is_empty());
    }

    #[test]
    fn a_conflict_moves_nobody_and_the_one_checked_out_takes_its_files() {
        let w = stacked();
        w.git(&["switch", "-q", "b"]);
        w.commit("two.txt", "mine\n", "touches two");
        w.git(&["switch", "-q", "a"]);
        std::fs::write(std::path::Path::new(w.path()).join("two.txt"), "2\n").unwrap();
        w.git(&["commit", "-q", "-a", "--amend", "--no-edit"]);
        let tip = w.head();
        let found = above(w.path(), "a").unwrap();
        assert_eq!(names(&found), [("b", 2, 0), ("c", 2, 0)]);
        let before = w.git(&["for-each-ref", "refs/heads"]);
        assert_eq!(restack(w.path(), "a", &tip, &all(&found)).unwrap_err(), format!("{STACK_CONFLICT_PREFIX}b"));
        assert_eq!(w.git(&["for-each-ref", "refs/heads"]), before);
        w.git(&["switch", "-q", "c"]);
        restack(w.path(), "a", &tip, &all(&found[1..])).unwrap();
        assert_eq!(w.git(&["status", "--porcelain"]), "");
        assert_eq!(std::fs::read_to_string(std::path::Path::new(w.path()).join("two.txt")).unwrap(), "2\n");
        assert!(w.git(&["reflog", "-1", "--format=%gs"]).ends_with("(restack)"));
    }

    /// What libgit2 cannot write as it was goes through git: a message in another encoding, or a signature.
    #[test]
    fn a_commit_git_has_to_write_keeps_its_author_date_and_message() {
        let w = stacked();
        w.git(&["switch", "-q", "b"]);
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), b"Se\xf1al\n").unwrap();
        w.git(&[
            "-c",
            "i18n.commitEncoding=ISO-8859-1",
            "commit",
            "-q",
            "--allow-empty",
            "--author=Otra <otra@example.invalid>",
            "--date=2020-01-02T03:04:05-0330",
            "-F",
            file.path().to_str().unwrap(),
        ]);
        w.git(&["switch", "-q", "a"]);
        w.git(&["commit", "-q", "--amend", "-m", "two, better"]);
        let found = above(w.path(), "a").unwrap();
        let b: Vec<Move> = all(&found).into_iter().filter(|m| m.name == "b").collect();
        let was = w.git(&["log", "-1", "--format=%an %ae %aI %e %s", "b"]);
        restack(w.path(), "a", &w.head(), &b).unwrap();
        assert_eq!(w.git(&["log", "-1", "--format=%an %ae %aI %e %s", "b"]), was);
        assert!(was.contains("-03:30 ISO-8859-1 Señal"), "{was}");

        // One that cannot be signed is not written without its signature.
        w.git(&["commit", "-q", "--amend", "-m", "two, once more"]);
        w.git(&["config", "commit.gpgsign", "true"]);
        w.git(&["config", "gpg.program", "false"]);
        let found = above(w.path(), "a").unwrap();
        let before = w.git(&["rev-parse", "b"]);
        let b: Vec<Move> = all(&found).into_iter().filter(|m| m.name == "b").collect();
        assert_eq!(b.len(), 1);
        assert!(restack(w.path(), "a", &w.head(), &b).is_err());
        assert_eq!(w.git(&["rev-parse", "b"]), before);
    }
}
