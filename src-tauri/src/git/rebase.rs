//! Rebases, run by git itself: "rebase the current branch onto that one" and the interactive kind
//! the graph plans — reorder, squash, fixup, reword, drop.
//!
//! `history.rs` explains why this app long refused to rebase: an interactive rebase is a session
//! with a conflict at every step, and a UI that starts one and cannot finish it strands the
//! repository. What changed is that the conflicts banner now finishes sequenced operations through
//! `git rebase --continue` / `--abort` (see `merge::is_sequenced`), so a rebase that stops is left
//! exactly where `git rebase` leaves it, with the banner's two buttons in front of it.
//!
//! Nothing here walks the to-do list itself. The plan the user built is written as git's own to-do
//! file and handed over through `GIT_SEQUENCE_EDITOR`; every step after that is git's.

use std::path::{Path, PathBuf};

use git2::{Repository, Sort};
use serde::{Deserialize, Serialize};

use super::cli;
use super::graph::{build_commit_info, build_ref_map, CommitInfo};
use super::repo::open;

/// A plan whose range holds a merge: flattening it is not what anybody planning a reorder meant.
pub const REBASE_MERGES_PREFIX: &str = "REBASE_MERGES: ";

/// One line of the plan, oldest commit first.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RebaseStep {
    /// `pick`, `reword`, `squash`, `fixup` or `drop`.
    pub action: String,
    pub oid: String,
    /// The new message, for `reword` (and optionally for `squash`, replacing the combined one).
    #[serde(default)]
    pub message: Option<String>,
}

/// A commit of the plan, with its whole message — a reword starts from it, body included.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanCommit {
    #[serde(flatten)]
    pub commit: CommitInfo,
    pub message: String,
}

/// The commits an interactive rebase from `base` would replay — `base..HEAD`, oldest first. `base`
/// itself stays where it is. Refused when the range holds a merge, when `base` is not behind HEAD,
/// and on a dirty tree or a running operation, so the dialog never opens on a plan that cannot run.
pub fn rebase_plan(path: &str, base: &str) -> Result<Vec<PlanCommit>, String> {
    let repo = open(path)?;
    refuse_unready(&repo)?;
    let head = repo.head().and_then(|h| h.peel_to_commit()).map_err(|_| "There is no commit yet".to_string())?;
    let base = super::repo::commit_of(&repo, base)?;
    if base.id() == head.id() || !repo.graph_descendant_of(head.id(), base.id()).map_err(|e| e.message().to_string())? {
        return Err("That commit is not behind HEAD on the current branch".to_string());
    }
    let ref_map = build_ref_map(&repo);
    let mut walk = repo.revwalk().map_err(|e| e.message().to_string())?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::REVERSE).map_err(|e| e.message().to_string())?;
    walk.push(head.id()).map_err(|e| e.message().to_string())?;
    walk.hide(base.id()).map_err(|e| e.message().to_string())?;
    let mut out = Vec::new();
    for oid in walk {
        let oid = oid.map_err(|e| e.message().to_string())?;
        let commit = repo.find_commit(oid).map_err(|e| e.message().to_string())?;
        if commit.parent_count() > 1 {
            return Err(format!("{REBASE_MERGES_PREFIX}{}", &oid.to_string()[..7]));
        }
        out.push(PlanCommit {
            commit: build_commit_info(&repo, oid, &ref_map)?,
            message: commit.message().unwrap_or("").trim_end().to_string(),
        });
    }
    Ok(out)
}

/// Neither a dirty tree (git would refuse, after a confusing half-start) nor an operation already
/// stopped half way.
fn refuse_unready(repo: &Repository) -> Result<(), String> {
    super::merge::refuse_in_progress(repo)?;
    if super::history::is_dirty(repo)? {
        return Err(super::history::DIRTY.to_string());
    }
    Ok(())
}

/// A path as one `sh` word — git runs the editors and `exec` lines through `sh`, Git for Windows'
/// own included, where a forward-slashed `C:/…` path is understood.
fn sh_quote(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// The to-do file for `steps`, and the message files its `exec` lines read. A reword is a `pick`
/// followed by an amend with the new message — git's own `reword` would open an editor nobody is
/// sitting at.
fn todo_text(
    steps: &[RebaseStep],
    carry: &[(String, String)],
    dir: &Path,
) -> Result<(String, Vec<(PathBuf, String)>), String> {
    let mut lines = Vec::new();
    let mut messages = Vec::new();
    let mut first_kept = true;
    // A branch goes after its commit and what is joined to it: before, it would keep the half of it.
    let mut waiting: Vec<String> = Vec::new();
    for (index, step) in steps.iter().enumerate() {
        if step.oid.len() < 7 || !step.oid.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(format!("not a commit id: {}", step.oid));
        }
        let action = step.action.as_str();
        if !matches!(action, "pick" | "reword" | "squash" | "fixup" | "drop") {
            return Err(format!("unknown rebase action: {action}"));
        }
        if action != "drop" {
            if first_kept && matches!(action, "squash" | "fixup") {
                return Err("The first commit kept cannot be squashed into one before it".to_string());
            }
            first_kept = false;
        }
        if matches!(action, "pick" | "reword") {
            lines.append(&mut waiting);
        }
        let verb = if action == "reword" { "pick" } else { action };
        lines.push(format!("{verb} {}", step.oid));
        let message = step.message.as_deref().map(str::trim).filter(|m| !m.is_empty());
        if let (Some(message), true) = (message, matches!(action, "reword" | "squash")) {
            let file = dir.join(format!("message-{index}.txt"));
            lines.push(format!("exec git commit --amend --allow-empty --quiet -F {}", sh_quote(&file)));
            messages.push((file, format!("{message}\n")));
        }
        waiting.extend(carry.iter().filter(|(_, oid)| *oid == step.oid).map(|(name, _)| update_ref(name)));
    }
    lines.append(&mut waiting);
    if first_kept {
        return Err("The plan drops every commit".to_string());
    }
    Ok((lines.join("\n") + "\n", messages))
}

fn update_ref(name: &str) -> String {
    format!("update-ref refs/heads/{name}")
}

/// Asked to take branches along with a git that does not know how.
pub const REBASE_CARRY_PREFIX: &str = "REBASE_CARRY: ";

/// The branches that are to go along, each with the commit it is on, once it is sure that they can: they
/// are inside what is rewritten, nobody locked them, and no other worktree is on them.
fn carried(repo: &Repository, names: &[String], range: &[&str]) -> Result<Vec<(String, String)>, String> {
    if names.is_empty() {
        return Ok(vec![]);
    }
    if !crate::gitexe::carries() {
        return Err(REBASE_CARRY_PREFIX.to_string());
    }
    let config = repo.config().map_err(|e| e.message().to_string())?;
    let held = super::worktree::held_elsewhere(repo);
    let mut out = Vec::new();
    for name in names {
        if super::branch::is_locked(&config, name) {
            return Err(format!("{}{name}", super::branch::BRANCH_LOCKED_PREFIX));
        }
        if let Some(folder) = held.get(name) {
            return Err(format!("{}{folder}", crate::remote::BRANCH_IN_WORKTREE_PREFIX));
        }
        let branch = repo.find_branch(name, git2::BranchType::Local).map_err(|e| e.message().to_string())?;
        match branch.get().target().map(|id| id.to_string()) {
            Some(oid) if !branch.is_head() && range.contains(&oid.as_str()) => out.push((name.clone(), oid)),
            _ => return Err(format!("{REBASE_STALE_PREFIX}{name}")),
        }
    }
    Ok(out)
}

/// Runs the plan: `git rebase -i <base>` with the to-do file swapped in. A step that conflicts
/// leaves the rebase in progress and answers with the conflicts prefix, which the UI turns into the
/// banner — and the message files stay behind for the `exec` lines still to come. With `onto`, the
/// commits are written there instead of over `base`.
pub fn rebase_interactive(
    path: &str,
    base: &str,
    steps: &[RebaseStep],
    head: Option<&str>,
    onto: Option<&str>,
    carry: &[String],
) -> Result<(), String> {
    let repo = open(path)?;
    refuse_unready(&repo)?;
    super::branch::guard_head_unlocked(&repo)?;
    guard_head(&repo, head)?;
    // The plan has to be about exactly these commits: one missing from it would be dropped in silence.
    let base = super::repo::commit_of(&repo, base)?.id().to_string();
    let onto = match onto {
        Some(rev) => super::repo::commit_of(&repo, rev)?.id().to_string(),
        None => base.clone(),
    };
    let mut planned: Vec<&str> = steps.iter().map(|s| s.oid.as_str()).collect();
    let range = rebase_plan(path, &base)?;
    let mut actual: Vec<&str> = range.iter().map(|c| c.commit.id.as_str()).collect();
    planned.sort_unstable();
    actual.sort_unstable();
    if planned != actual {
        return Err(format!("{REBASE_STALE_PREFIX}commits"));
    }
    let carry = carried(&repo, carry, &actual)?;
    let dir = crate::paths::scratch().join(format!("rebase-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (todo, messages) = todo_text(steps, &carry, &dir)?;
    let todo_path = dir.join("git-rebase-todo");
    std::fs::write(&todo_path, todo).map_err(|e| e.to_string())?;
    for (file, text) in &messages {
        std::fs::write(file, text).map_err(|e| e.to_string())?;
    }
    let editor = format!("cp {}", sh_quote(&todo_path));
    keep_all(&repo, &carry)?;
    let output = cli::run_in(
        path,
        &[
            "-c",
            "rebase.autoSquash=false",
            "-c",
            "rebase.autoStash=false",
            "-c",
            "rebase.updateRefs=false",
            "rebase",
            "-i",
            "--onto",
            &onto,
            &base,
        ],
        // `:` is git's own "no editor": a squash keeps the combined message it prepared.
        &[("GIT_SEQUENCE_EDITOR", editor.as_str()), ("GIT_EDITOR", ":")],
    )?;
    finish(output, &dir)
}

/// Where everything that is about to move was.
fn keep_all(repo: &Repository, carry: &[(String, String)]) -> Result<(), String> {
    for (_, oid) in carry {
        let oid = git2::Oid::from_str(oid).map_err(|e| e.message().to_string())?;
        super::reflog::backup(repo, oid, "rebase")?;
    }
    super::reflog::backup_head(repo, "rebase").map(|_| ())
}

/// What replaying the current branch onto another would do, worked out without doing it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RebasePreview {
    pub branch: Option<String>,
    pub head_oid: String,
    pub onto_oid: String,
    pub merge_base: Option<String>,
    /// The commits that would be replayed, oldest first.
    pub commits: Vec<CommitInfo>,
    /// Those already on the branch's upstream: rewriting them needs a forced publication.
    pub published: usize,
    /// How far the new base is ahead of where the branch left it.
    pub gained: usize,
    /// Why it cannot be done: `merges`, `up_to_date`, `unrelated`, `dirty`, `locked`.
    pub blocked: Option<String>,
}

pub fn rebase_preview(path: &str, onto: &str) -> Result<RebasePreview, String> {
    let repo = open(path)?;
    super::merge::refuse_in_progress(&repo)?;
    let head_ref = repo.head().map_err(|_| "There is no commit yet".to_string())?;
    let head = head_ref.peel_to_commit().map_err(|e| e.message().to_string())?;
    let onto = super::repo::commit_of(&repo, onto)?;
    let base = repo.merge_base(head.id(), onto.id()).ok();
    let (commits, gained) = match base {
        Some(base) => {
            let mut mine = super::graph::between(&repo, base, head.id(), PREVIEW_LIMIT)?;
            mine.reverse();
            (mine, repo.graph_ahead_behind(onto.id(), base).map(|(a, _)| a).unwrap_or(0))
        }
        None => (vec![], 0),
    };
    let branch = head_ref.is_branch().then(|| head_ref.shorthand().unwrap_or("").to_string());
    let upstream = branch
        .as_deref()
        .and_then(|name| repo.find_branch(name, git2::BranchType::Local).ok()?.upstream().ok()?.get().target());
    let published = match upstream {
        Some(up) => commits
            .iter()
            .filter(|c| {
                git2::Oid::from_str(&c.id).is_ok_and(|id| id == up || repo.graph_descendant_of(up, id).unwrap_or(false))
            })
            .count(),
        None => 0,
    };
    let blocked = if base.is_none() {
        Some("unrelated")
    } else if base == Some(onto.id()) {
        Some("up_to_date")
    } else if commits.iter().any(|c| c.parent_ids.len() > 1) {
        Some("merges")
    } else if super::branch::locked_head_branch(&repo).is_some() {
        Some("locked")
    } else if super::history::is_dirty(&repo)? {
        Some("dirty")
    } else {
        None
    };
    Ok(RebasePreview {
        branch,
        head_oid: head.id().to_string(),
        onto_oid: onto.id().to_string(),
        merge_base: base.map(|id| id.to_string()),
        commits,
        published,
        gained,
        blocked: blocked.map(str::to_string),
    })
}

const PREVIEW_LIMIT: usize = 1000;

/// HEAD or the base are not what the plan was made for. Nothing was done.
pub const REBASE_STALE_PREFIX: &str = "REBASE_STALE: ";

fn guard_head(repo: &Repository, expected: Option<&str>) -> Result<(), String> {
    let head = repo.head().ok().and_then(|h| h.target()).map(|id| id.to_string());
    match expected {
        Some(expected) if head.as_deref() != Some(expected) => Err(format!("{REBASE_STALE_PREFIX}head")),
        _ => Ok(()),
    }
}

/// Every commit of HEAD that `target` does not have, newest first.
fn apart(repo: &Repository, target: &str) -> Result<Vec<String>, String> {
    let read = || {
        let mut walk = repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL)?;
        walk.push_head()?;
        walk.hide(git2::Oid::from_str(target)?)?;
        walk.map(|oid| oid.map(|id| id.to_string())).collect::<Result<_, git2::Error>>()
    };
    read().map_err(|e| e.message().to_string())
}

/// Replays the current branch onto `upstream`. `head` and `onto` are the commits that were reviewed: a
/// branch that moved since is another plan. A range with merges is refused rather than flattened. What
/// comes up to `skip`, that commit included, is left behind.
pub fn rebase_onto(
    path: &str,
    upstream: &str,
    head: Option<&str>,
    onto: Option<&str>,
    skip: Option<&str>,
    carry: &[String],
) -> Result<(), String> {
    let repo = open(path)?;
    refuse_unready(&repo)?;
    super::branch::guard_head_unlocked(&repo)?;
    guard_head(&repo, head)?;
    let target = super::repo::commit_of(&repo, upstream)?.id().to_string();
    if onto.is_some_and(|onto| onto != target) {
        return Err(format!("{REBASE_STALE_PREFIX}base"));
    }
    let preview = rebase_preview(path, &target)?;
    if preview.blocked.as_deref() == Some("merges") {
        return Err(format!("{REBASE_MERGES_PREFIX}{upstream}"));
    }
    let mut range = apart(&repo, &target)?;
    if let Some(skip) = skip {
        let at = range.iter().position(|id| id == skip).ok_or_else(|| format!("{REBASE_STALE_PREFIX}base"))?;
        range.truncate(at);
    }
    let range: Vec<&str> = range.iter().map(String::as_str).collect();
    // By commit, so what is replayed onto is what was reviewed.
    let place = match skip {
        Some(skip) => vec!["--onto", target.as_str(), skip],
        None => vec![target.as_str()],
    };
    let carry = carried(&repo, carry, &range)?;
    keep_all(&repo, &carry)?;
    if carry.is_empty() {
        let args = [&["-c", "rebase.autoStash=false", "-c", "rebase.updateRefs=false", "rebase"][..], &place].concat();
        return finish(cli::run_in(path, &args, &[("GIT_EDITOR", ":")])?, Path::new(""));
    }
    // Git makes the list, which leaves out what the other side already has, and moves every branch in it:
    // those nobody asked for are taken off.
    let dir = crate::paths::scratch().join(format!("rebase-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (keep, script) = (dir.join("keep"), dir.join("keep.sh"));
    let kept: String = carry.iter().map(|(name, _)| update_ref(name) + "\n").collect();
    std::fs::write(&keep, kept).map_err(|e| e.to_string())?;
    let text = format!(
        "while IFS= read -r line; do\n  case \"$line\" in\n    update-ref*) grep -qxF -- \"$line\" {} || continue ;;\n  esac\n  \
         printf '%s\\n' \"$line\"\ndone < \"$1\" > \"$1.new\" && mv -f \"$1.new\" \"$1\"\n",
        sh_quote(&keep)
    );
    std::fs::write(&script, text).map_err(|e| e.to_string())?;
    let editor = format!("sh {}", sh_quote(&script));
    let how = ["-c", "rebase.autoSquash=false", "-c", "rebase.autoStash=false", "rebase", "-i"];
    let output = cli::run_in(
        path,
        &[&how[..], &["--empty=drop", "--update-refs"], &place].concat(),
        &[("GIT_SEQUENCE_EDITOR", editor.as_str()), ("GIT_EDITOR", ":")],
    )?;
    finish(output, &dir)
}

fn finish(output: cli::Output, scratch: &Path) -> Result<(), String> {
    if output.cancelled {
        return Err(crate::remote::cancelled_message("rebase"));
    }
    if output.success {
        if !scratch.as_os_str().is_empty() {
            let _ = std::fs::remove_dir_all(scratch);
        }
        return Ok(());
    }
    let all = format!("{}\n{}", output.stderr, output.stdout);
    let detail = if output.stderr.trim().is_empty() { output.stdout.trim() } else { output.stderr.trim() };
    Err(crate::remote::failure_message("rebase", &all, detail))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) {
        let out = std::process::Command::new("git").args(args).current_dir(dir).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn log(dir: &Path) -> Vec<String> {
        let out = std::process::Command::new("git").args(["log", "--format=%s"]).current_dir(dir).output().unwrap();
        String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect()
    }

    fn fixture() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gitflow-rebase-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q"]);
        git(&dir, &["config", "user.name", "Test"]);
        git(&dir, &["config", "user.email", "test@example.com"]);
        git(&dir, &["config", "commit.gpgsign", "false"]);
        // Off the default branch, which the shipped lock rules guard against rewriting.
        git(&dir, &["checkout", "-q", "-b", "work"]);
        for name in ["base", "one", "two", "three"] {
            fs::write(dir.join(format!("{name}.txt")), name).unwrap();
            git(&dir, &["add", "."]);
            git(&dir, &["commit", "-q", "-m", name]);
        }
        dir
    }

    #[test]
    fn a_plan_reorders_rewords_squashes_and_drops() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        let plan = rebase_plan(path, "HEAD~3").unwrap();
        let ids: Vec<String> = plan.iter().map(|c| c.commit.id.clone()).collect();
        assert_eq!(plan.iter().map(|c| c.commit.summary.as_str()).collect::<Vec<_>>(), ["one", "two", "three"]);
        assert_eq!(plan[0].message, "one");

        let step = |action: &str, oid: &str, message: Option<&str>| RebaseStep {
            action: action.into(),
            oid: oid.into(),
            message: message.map(str::to_string),
        };
        rebase_interactive(
            path,
            "HEAD~3",
            &[
                step("reword", &ids[2], Some("three, renamed")),
                step("fixup", &ids[0], None),
                step("drop", &ids[1], None),
            ],
            None,
            None,
            &[],
        )
        .unwrap();
        assert_eq!(log(&dir), ["three, renamed", "base"]);
        assert!(dir.join("one.txt").exists() && !dir.join("two.txt").exists());

        git(&dir, &["branch", "-q", "other", "HEAD~1"]);
        git(&dir, &["checkout", "-q", "other"]);
        git(&dir, &["commit", "-q", "--allow-empty", "-m", "elsewhere"]);
        git(&dir, &["checkout", "-q", "-"]);
        let last = rebase_plan(path, "HEAD~1").unwrap()[0].commit.id.clone();
        rebase_interactive(path, "HEAD~1", &[step("reword", &last, Some("moved"))], None, Some("other"), &[]).unwrap();
        assert_eq!(log(&dir), ["moved", "elsewhere", "base"]);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn plans_that_cannot_run_are_refused_before_git_starts() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        assert!(rebase_plan(path, "HEAD").is_err());
        let ids: Vec<String> = rebase_plan(path, "HEAD~2").unwrap().into_iter().map(|c| c.commit.id).collect();
        let squash_first = [RebaseStep { action: "squash".into(), oid: ids[0].clone(), message: None }];
        assert!(rebase_interactive(path, "HEAD~2", &squash_first, None, None, &[]).is_err());
        fs::write(dir.join("one.txt"), "dirty").unwrap();
        assert!(rebase_plan(path, "HEAD~2").unwrap_err().contains("stash"));
        assert_eq!(log(&dir).len(), 4);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_conflicting_step_stops_with_the_rebase_in_progress() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        fs::write(dir.join("one.txt"), "changed again").unwrap();
        git(&dir, &["commit", "-q", "-am", "four"]);
        let ids: Vec<String> = rebase_plan(path, "HEAD~4").unwrap().into_iter().map(|c| c.commit.id).collect();
        // `four` edits `one.txt`; putting it before `one` (which creates it) cannot apply.
        let order = [3, 0, 1, 2].map(|i| RebaseStep { action: "pick".into(), oid: ids[i].clone(), message: None });
        let err = rebase_interactive(path, "HEAD~4", &order, None, None, &[]).unwrap_err();
        assert!(err.starts_with(super::super::merge::OPERATION_CONFLICTS_PREFIX), "{err}");
        let repo = Repository::open(&dir).unwrap();
        assert!(super::super::merge::is_sequenced(repo.state()));
        git(&dir, &["rebase", "--abort"]);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn the_branches_inside_go_along_and_come_back() {
        use super::super::reflog;
        use super::super::testing::World;
        let w = World::new();
        w.commit("base.txt", "1\n", "base");
        w.git(&["branch", "-M", "main"]);
        w.git(&["switch", "-q", "-c", "top"]);
        for name in ["one", "two", "three"] {
            w.commit(&format!("{name}.txt"), "1\n", name);
            w.git(&["branch", &format!("at-{name}")]);
        }
        w.commit("four.txt", "1\n", "four");
        w.git(&["switch", "-q", "main"]);
        w.commit("main.txt", "1\n", "apart");
        w.git(&["switch", "-q", "top"]);
        let at = |name: &str| w.git(&["rev-parse", name]);
        let was = ["top", "at-one", "at-two", "at-three"].map(at);
        let carry = ["at-one".to_string(), "at-three".to_string()];
        rebase_onto(w.path(), "main", Some(&w.head()), None, None, &carry).unwrap();
        assert_eq!((at("at-one"), at("at-three")), (at("top~3"), at("top~1")));
        assert_eq!(at("at-two"), was[2], "nobody asked for it");
        let undo = reflog::undo_plan(w.path()).unwrap().unwrap();
        assert_eq!(undo.also.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), ["at-one", "at-three"]);
        let now = ["top", "at-one", "at-two", "at-three"].map(at);
        reflog::undo(w.path(), &w.head()).unwrap();
        assert_eq!(["top", "at-one", "at-two", "at-three"].map(at), was);
        reflog::redo(w.path(), &w.head()).unwrap();
        assert_eq!(["top", "at-one", "at-two", "at-three"].map(at), now);

        // Joined to the one before it, a branch keeps the whole of the two.
        let plan = rebase_plan(w.path(), "main").unwrap();
        let steps: Vec<RebaseStep> = plan
            .iter()
            .zip(["pick", "squash", "pick", "drop"])
            .map(|(c, action)| RebaseStep {
                action: action.into(),
                oid: c.commit.id.clone(),
                message: (action == "squash").then(|| "one and two".to_string()),
            })
            .collect();
        rebase_interactive(w.path(), "main", &steps, None, None, &carry).unwrap();
        assert_eq!(w.git(&["log", "--format=%s", "at-one"]), "one and two\napart\nbase");
        assert_eq!((at("at-one"), at("at-three")), (at("top~1"), at("top")));
        reflog::undo(w.path(), &w.head()).unwrap();
        assert_eq!(["top", "at-one", "at-two", "at-three"].map(at), now);
        reflog::undo(w.path(), &w.head()).unwrap();
        assert_eq!(["top", "at-one", "at-two", "at-three"].map(at), was, "one after another");
        let two = ["at-two".to_string()];
        super::super::branch::set_branch_locked(w.path(), "at-two", true).unwrap();
        assert!(rebase_onto(w.path(), "main", None, None, None, &two).is_err());
        assert_eq!(at("top"), was[0]);
    }

    #[test]
    fn what_was_joined_by_squash_is_left_behind() {
        use super::super::testing::World;
        let w = World::new();
        w.commit("a.txt", "1\n2\n3\n", "base");
        w.git(&["branch", "-M", "main"]);
        w.git(&["switch", "-q", "-c", "top"]);
        w.commit("a.txt", "1\ndos\n3\n", "low one");
        w.commit("a.txt", "1\ndos\ntres\n", "low two");
        let low = w.head();
        w.commit("a.txt", "1\ndos\ncuatro\n", "mine");
        w.git(&["branch", "between"]);
        w.commit("b.txt", "1\n", "mine too");
        let top = w.head();
        let scope = |branch: &str| super::super::scope::rebase_scope(w.path(), "main", branch).unwrap();
        assert_eq!(scope("top").count, 0);
        w.git(&["switch", "-q", "main"]);
        w.commit("other.txt", "1\n", "apart");
        assert_eq!(scope("top").count, 0);
        w.git(&["merge", "-q", "--squash", &low]);
        w.git(&["commit", "-q", "-m", "low, in one"]);
        // It still counts when the same line changed again.
        w.commit("a.txt", "1\ndos\nTRES\n", "later");
        let found = scope("top");
        assert_eq!((found.count, found.single, found.like.is_none()), (2, false, true));
        assert_eq!(found.commits[1].id, low);
        w.git(&["reset", "-q", "--hard", "HEAD~1"]);
        assert_eq!(scope("top").count, 2);
        assert_eq!(scope(&low).count, 2, "all of it");

        w.git(&["switch", "-q", "top"]);
        let log = |rev: &str| w.git(&["log", "--format=%s", rev]);
        assert!(rebase_onto(w.path(), "main", None, None, Some(&w.git(&["rev-parse", "main"])), &[]).is_err());
        rebase_onto(w.path(), "main", Some(&top), None, Some(&low), &["between".to_string()]).unwrap();
        assert_eq!(log("top"), "mine too\nmine\nlow, in one\napart\nbase");
        assert_eq!(log("between"), "mine\nlow, in one\napart\nbase");
        super::super::reflog::undo(w.path(), &w.head()).unwrap();
        assert_eq!(w.head(), top);
        rebase_onto(w.path(), "main", Some(&top), None, Some(&low), &[]).unwrap();
        assert_eq!(log("top"), "mine too\nmine\nlow, in one\napart\nbase");

        // With nothing left of its own, the branch ends where the other is.
        w.git(&["switch", "-q", "-c", "done", &low]);
        rebase_onto(w.path(), "main", None, None, Some(&low), &[]).unwrap();
        assert_eq!(w.head(), w.git(&["rev-parse", "main"]));
        assert_eq!(super::super::reflog::undo_plan(w.path()).unwrap().unwrap().target_oid, low);
    }

    #[test]
    fn what_was_picked_one_by_one_is_told_apart() {
        use super::super::testing::World;
        let w = World::new();
        w.commit("a.txt", "1\n", "base");
        w.git(&["branch", "-M", "main"]);
        w.git(&["switch", "-q", "-c", "top"]);
        w.commit("b.txt", "1\n", "one");
        w.commit("c.txt", "1\n", "two");
        w.commit("d.txt", "1\n", "three");
        w.git(&["switch", "-q", "main"]);
        w.commit("other.txt", "1\n", "apart");
        w.git(&["cherry-pick", "top~2", "top~1"]);
        let scope = || super::super::scope::rebase_scope(w.path(), "main", "top").unwrap();
        let found = scope();
        assert_eq!((found.count, found.single, found.published), (2, true, 0));
        // Taken back there, it is not there.
        w.git(&["revert", "--no-edit", "HEAD", "HEAD~1"]);
        assert_eq!(scope().count, 0);
    }
}
