//! Undo, and the record that makes it possible: HEAD's reflog.
//!
//! Every move of HEAD — a commit, an amend, a merge, a reset, a checkout, each step of a rebase — is
//! written to `.git/logs/HEAD` with where HEAD was before and where it went. That is git's own undo
//! history, and it was invisible in the app: the only undo on offer was "undo commit" on the newest
//! row of the graph. This module reads that record, names what each entry was, and offers two ways
//! back:
//!
//! * **Restore to here** — put HEAD (and the branch it is on) where an entry left it. After a backup
//!   ref is written, so the restore is itself undoable by name, not only by reading the reflog.
//! * **Undo the last operation** — the common cases, each done the way that loses nothing:
//!   a commit comes off with its changes left staged (`reset --soft`), an amend gives back the commit
//!   it replaced (its additions staged), a merge / pull / rebase / reset moves the branch back to
//!   where it was (`reset --keep`: files the move changes are updated, local edits elsewhere stay,
//!   and a local edit in the way refuses the whole thing), a checkout goes back to where it came from.
//!
//! Nothing here is `reset --hard`. The worst an undo can do is refuse.

use git2::{BranchType, Oid, Repository, RepositoryState};
use serde::{Deserialize, Serialize};

use super::merge::{MERGE_BLOCKED_PREFIX, OPERATION_IN_PROGRESS_PREFIX};
use super::repo::open;

/// Where backup refs live — outside `refs/heads`, so no branch list shows them, beside
/// CodeFlow's `refs/codeflow/`, which is left alone.
pub const BACKUP_PREFIX: &str = "refs/gitflow/backups/";

/// How each commit of a patch begins its line of the reflog, before what tells that patch from another.
pub const PATCH_ACTION: &str = "am patch-";

/// How many backups a repository keeps. Each is one ref; they exist so a restore can be walked back
/// by name, and nobody walks back the fortieth.
const MAX_BACKUPS: usize = 30;

/// Marks an undo refused because HEAD moved since the plan was shown — the confirmation described
/// an operation that is no longer the last one. Nothing was changed.
pub const UNDO_STALE_PREFIX: &str = "UNDO_STALE: ";

/// One line of HEAD's reflog, newest first.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReflogEntry {
    /// 0 is the newest — `HEAD@{0}`.
    pub index: usize,
    pub old_oid: String,
    pub new_oid: String,
    /// git's own words for the move, verbatim.
    pub message: String,
    /// What the move was — see [`classify`]. The frontend's label and icon key off this.
    pub op: String,
    /// Unix seconds.
    pub time: i64,
    /// The summary of the commit HEAD moved to, when it can still be read.
    pub summary: Option<String>,
}

/// What a reflog message says happened, as a stable key.
///
/// From the message's prefix — the vocabulary git and libgit2 both write — plus one structural test
/// the text cannot answer: libgit2 writes an amend as a plain `commit:`, so a `commit:` whose new
/// commit does not have the old one as a parent, and shares its parents instead, was an amend.
pub fn classify(repo: &Repository, message: &str, old: Oid, new: Oid) -> &'static str {
    let starts = |prefix: &str| message.starts_with(prefix);
    if starts("commit (initial)") {
        return "initial";
    }
    if starts("commit (merge)") || starts("merge ") {
        return "merge";
    }
    if starts("commit (amend)") {
        return "amend";
    }
    if starts("commit") {
        let parents =
            |id: Oid| -> Vec<Oid> { repo.find_commit(id).map(|c| c.parent_ids().collect()).unwrap_or_default() };
        let new_parents = parents(new);
        if !old.is_zero() && !new_parents.contains(&old) && new_parents == parents(old) {
            return "amend";
        }
        return "commit";
    }
    if starts(PATCH_ACTION) {
        return "patch";
    }
    if starts("am: ") {
        return "commit";
    }
    if starts("pull") {
        return if message.contains("rebase") { "rebase" } else { "pull" };
    }
    if starts("rebase") {
        return "rebase";
    }
    if starts("reset:") {
        return "reset";
    }
    if starts("checkout:") {
        return "checkout";
    }
    if starts("cherry-pick") {
        return "cherry_pick";
    }
    if starts("revert") {
        return "revert";
    }
    if starts("clone") {
        return "clone";
    }
    if starts("branch") {
        return "branch";
    }
    "other"
}

fn summary_of(repo: &Repository, id: Oid) -> Option<String> {
    repo.find_commit(id).ok().and_then(|c| c.summary().ok().flatten().map(str::to_string))
}

/// HEAD's reflog, newest first, at most `limit` entries.
pub fn list(path: &str, limit: usize) -> Result<Vec<ReflogEntry>, String> {
    let repo = open(path)?;
    let reflog = match repo.reflog("HEAD") {
        Ok(reflog) => reflog,
        // A repository with no commits has no log yet — an empty history, not an error.
        Err(_) => return Ok(vec![]),
    };
    let mut out = Vec::with_capacity(reflog.len().min(limit));
    for (index, entry) in reflog.iter().enumerate().take(limit) {
        let message = entry.message().ok().flatten().unwrap_or("").to_string();
        let (old, new) = (entry.id_old(), entry.id_new());
        out.push(ReflogEntry {
            index,
            old_oid: old.to_string(),
            new_oid: new.to_string(),
            op: classify(&repo, &message, old, new).to_string(),
            time: entry.committer().when().seconds(),
            summary: summary_of(&repo, new),
            message,
        });
    }
    Ok(out)
}

/// How an undo moves HEAD back — see the module note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UndoStrategy {
    /// `reset --soft`: the commit goes, its changes stay staged.
    Soft,
    /// `reset --mixed`: HEAD and the index go back, the working tree stays — undoing a soft or mixed
    /// reset, whose changes are still sitting there.
    Mixed,
    /// `reset --keep`: the files the move changes are updated, nothing else is touched, and a local
    /// edit in the way refuses the whole move.
    Keep,
    /// Switch back to where a checkout came from.
    Checkout,
}

/// What "undo the last operation" would do, for the confirmation to spell out before anything moves.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UndoPlan {
    /// The operation being undone — [`classify`]'s key.
    pub op: String,
    pub strategy: UndoStrategy,
    /// The commit HEAD goes back to.
    pub target_oid: String,
    pub target_summary: Option<String>,
    /// For a checkout: the branch (or commit) it goes back to.
    pub checkout_to: Option<String>,
    /// The branch that moves, or `None` on a detached HEAD.
    pub branch: Option<String>,
    /// What is being undone, in the reflog's own words.
    pub message: String,
    /// HEAD as the plan saw it — the undo refuses if it has moved since.
    pub head_oid: String,
    pub head_summary: Option<String>,
    /// Why it cannot be done as things are now: `head`, `index` or `gone`.
    #[serde(default)]
    pub blocked: Option<String>,
    /// The branches inside it that a rebase took along, and that go with it again.
    #[serde(default)]
    pub also: Vec<super::stack::Move>,
}

/// What git writes in the reflog of a branch it moves with `--update-refs`, and what an undo and a redo
/// of ours add to it.
const CARRIED: &str = "rewritten during rebase";

/// The branches that went with the rebase between `from` and `to`, to go back with it (`word` is
/// `undo`) or to go again. Read from their own reflogs, as [`replay`] does with HEAD's.
fn carried(repo: &Repository, from: Oid, to: Oid, word: &str) -> Vec<super::stack::Move> {
    let under = |id: Oid, tip: Oid| id == tip || repo.graph_descendant_of(tip, id).unwrap_or(false);
    let head = repo.head().ok().and_then(|h| h.name().ok().map(str::to_string));
    let mut out = Vec::new();
    let Ok(branches) = repo.branches(Some(BranchType::Local)) else { return out };
    for (branch, _) in branches.flatten() {
        let (Ok(Some(name)), Some(tip)) = (branch.name(), branch.get().target()) else { continue };
        let full = format!("refs/heads/{name}");
        if head.as_deref() == Some(full.as_str()) {
            continue;
        }
        let Ok(log) = repo.reflog(&full) else { continue };
        if log
            .get(0)
            .is_none_or(|e| e.id_new() != tip || !e.message().ok().flatten().is_some_and(|m| m.starts_with(CARRIED)))
        {
            continue;
        }
        let (mut done, mut undone) = (vec![], vec![]);
        for entry in (0..log.len()).rev().filter_map(|at| log.get(at)) {
            let step = (entry.id_old(), entry.id_new());
            match entry.message().ok().flatten().unwrap_or("").strip_prefix(CARRIED) {
                Some("") => {
                    undone.clear();
                    done.push(step);
                }
                Some(" (undo)") => undone.extend(done.pop()),
                Some(" (redo)") => done.extend(undone.pop()),
                _ => {
                    done.clear();
                    undone.clear();
                }
            }
        }
        let last = if word == "undo" { done.pop() } else { undone.pop().map(|(old, new)| (new, old)) };
        if let Some((back, now)) = last.filter(|(back, now)| *now == tip && under(tip, from) && under(*back, to)) {
            out.push(super::stack::Move { name: name.to_string(), from: now.to_string(), to: back.to_string() });
        }
    }
    out
}

/// Refuses while git has something half done — a merge, rebase, cherry-pick, revert or a bisect.
/// Moving HEAD underneath any of those leaves state files describing a history that is gone.
fn refuse_busy(repo: &Repository) -> Result<(), String> {
    if let Some(kind) = super::merge::OperationKind::of(repo.state()) {
        return Err(format!("{OPERATION_IN_PROGRESS_PREFIX}{}", kind.as_str()));
    }
    if repo.state() == RepositoryState::Bisect {
        return Err(format!("{}bisect", super::bisect::BISECT_ACTIVE_PREFIX));
    }
    Ok(())
}

/// Anything staged or modified in a tracked file — what decides how a reset is undone.
fn is_dirty(repo: &Repository) -> Result<bool, String> {
    let mut options = git2::StatusOptions::new();
    options.include_untracked(false).include_ignored(false);
    let statuses = repo.statuses(Some(&mut options)).map_err(|e| e.message().to_string())?;
    Ok(!statuses.is_empty())
}

/// `checkout: moving from <a> to <b>`. The names may hold anything a ref can, " to " excepted.
fn checkout_origin(message: &str) -> Option<&str> {
    let rest = message.strip_prefix("checkout: moving from ")?;
    let (from, _to) = rest.rsplit_once(" to ")?;
    Some(from.trim())
}

fn checkout_destination(message: &str) -> Option<&str> {
    let (_, to) = message.strip_prefix("checkout: moving from ")?.rsplit_once(" to ")?;
    Some(to.split(" (").next().unwrap_or(to).trim())
}

/// One thing the user did, as the reflog tells it: a rebase is many entries and one operation.
#[derive(Debug, Clone)]
struct Done {
    op: String,
    old: Oid,
    new: Oid,
    message: String,
}

impl Done {
    /// Its message, without what was added to it here.
    fn said(&self) -> String {
        let text = self.message.trim_start_matches("rebase-open ");
        let text = text.strip_prefix(PATCH_ACTION).and_then(|t| t.split_once(": ")).map_or(text, |(_, said)| said);
        text.to_string()
    }
}

/// What was done and what was undone, rebuilt from the reflog alone.
///
/// An undo is written in the reflog as `… (undo <op>)` and a redo as `… (redo <op>)`, so the two
/// stacks need no storage of their own, survive a restart, and fall apart by themselves the moment
/// anything else moves HEAD — a commit, or another program — which is exactly when a redo stops
/// making sense.
fn replay(repo: &Repository) -> (Vec<Done>, Vec<(Done, Option<String>)>) {
    let (mut done, mut undone): (Vec<Done>, Vec<(Done, Option<String>)>) = (vec![], vec![]);
    let Ok(reflog) = repo.reflog("HEAD") else { return (done, undone) };
    let count = reflog.len().min(HORIZON);
    let mut rebasing: Option<Oid> = None;
    for at in (0..count).rev() {
        let Some(entry) = reflog.get(at) else { continue };
        let message = entry.message().ok().flatten().unwrap_or("").to_string();
        let (old, new) = (entry.id_old(), entry.id_new());
        if let Some(rest) = tagged(&message, "undo") {
            let index = rest.split_once("; index ").map(|(_, tree)| tree.to_string());
            match done.pop() {
                Some(last) if last.new == old || last.op == "checkout" => undone.push((last, index)),
                _ => undone.clear(),
            }
            continue;
        }
        if tagged(&message, "redo").is_some() {
            match undone.pop() {
                Some((last, _)) => done.push(last),
                None => done.push(Done { op: "reset".into(), old, new, message }),
            }
            continue;
        }
        undone.clear();
        // A new message, or two joined into one, is a `commit (amend)` in the middle of the rebase.
        let inside = rebasing.is_some() && message.starts_with("commit") && {
            let next = (0..at).rev().filter_map(|n| reflog.get(n)).find_map(|e| {
                let text = e.message().ok().flatten().unwrap_or("").to_string();
                (!text.starts_with("commit")).then_some(text)
            });
            match next {
                Some(text) => text.starts_with("rebase") && !text.contains("(start)"),
                None => super::merge::OperationKind::of(repo.state()) == Some(super::merge::OperationKind::Rebase),
            }
        };
        let is_rebase =
            inside || message.starts_with("rebase") || (message.starts_with("pull") && message.contains("rebase"));
        if is_rebase {
            let start = *rebasing.get_or_insert(old);
            let (from, finished) =
                (if message.contains("(start)") { old } else { start }, message.contains("(finish)"));
            let over = finished || message.contains("(abort)");
            rebasing = (!over).then_some(from);
            // Each step replaces the last: what is on the stack is the rebase as far as it got.
            if done.last().is_some_and(|d| d.op == "rebase" && d.old == from && d.message.starts_with("rebase-open")) {
                done.pop();
            }
            let tag = if finished { message } else { format!("rebase-open {message}") };
            done.push(Done { op: "rebase".into(), old: from, new, message: tag });
            continue;
        }
        rebasing = None;
        let op = classify(repo, &message, old, new).to_string();
        // One patch is one thing done, however many commits it carries.
        if op == "patch" {
            if let Some(last) = done.last_mut().filter(|d| d.op == "patch" && d.new == old) {
                let tag = message.split(": ").next().unwrap_or(&message);
                if last.message.starts_with(tag) {
                    let subject = message.split_once(": ").map_or("", |(_, subject)| subject);
                    last.message = format!("{} · {subject}", last.message);
                    last.new = new;
                    continue;
                }
            }
        }
        done.push(Done { op, old, new, message });
    }
    (done, undone)
}

/// How far back the stacks are rebuilt: more than anyone undoes, and quick to read.
const HORIZON: usize = 400;

/// What follows `(undo ` or `(redo ` at the end of one of our own messages.
fn tagged<'m>(message: &'m str, word: &str) -> Option<&'m str> {
    // Only in lines git's own commands never end that way: a commit's subject may say anything.
    if !message.starts_with("reset: moving to ") && !message.starts_with("checkout: moving from ") {
        return None;
    }
    let (_, rest) = message.rsplit_once(&format!("({word} "))?;
    rest.strip_suffix(')')
}

/// What undoing would do right now, or `None` when the last thing done is not something this knows how
/// to take back (a clone, the first commit).
pub fn undo_plan(path: &str) -> Result<Option<UndoPlan>, String> {
    let repo = open(path)?;
    let Ok(head) = repo.head() else { return Ok(None) };
    let Some(head_oid) = head.target() else { return Ok(None) };
    let branch = head.is_branch().then(|| head.shorthand().unwrap_or("").to_string());
    let (mut done, _) = replay(&repo);
    let Some(last) = done.pop() else { return Ok(None) };
    // Something moved the branch without going through HEAD.
    if last.new != head_oid {
        return Ok(None);
    }
    let plan = |strategy: UndoStrategy, checkout_to: Option<String>| UndoPlan {
        op: last.op.clone(),
        strategy,
        target_oid: last.old.to_string(),
        target_summary: summary_of(&repo, last.old),
        checkout_to,
        branch: branch.clone(),
        message: last.said(),
        head_oid: head_oid.to_string(),
        head_summary: summary_of(&repo, head_oid),
        blocked: None,
        also: if last.op == "rebase" { carried(&repo, head_oid, last.old, "undo") } else { vec![] },
    };
    if last.old.is_zero() && last.op != "checkout" {
        return Ok(None);
    }
    Ok(match last.op.as_str() {
        "commit" | "cherry_pick" | "revert" | "amend" => Some(plan(UndoStrategy::Soft, None)),
        "merge" | "pull" | "patch" => Some(plan(UndoStrategy::Keep, None)),
        "rebase" if last.old != head_oid => Some(plan(UndoStrategy::Keep, None)),
        "reset" => {
            let strategy = if is_dirty(&repo)? { UndoStrategy::Mixed } else { UndoStrategy::Keep };
            Some(plan(strategy, None))
        }
        "checkout" => checkout_origin(&last.message).and_then(|from| {
            if repo.find_branch(from, BranchType::Local).is_ok() {
                return Some(plan(UndoStrategy::Checkout, Some(from.to_string())));
            }
            (!last.old.is_zero()).then(|| plan(UndoStrategy::Checkout, Some(last.old.to_string())))
        }),
        _ => None,
    })
}

/// What redoing would do, or `None` when nothing undone can come back. `blocked` says why one that is
/// known cannot be applied as things are now.
pub fn redo_plan(path: &str) -> Result<Option<UndoPlan>, String> {
    let repo = open(path)?;
    let Ok(head) = repo.head() else { return Ok(None) };
    let Some(head_oid) = head.target() else { return Ok(None) };
    let branch = head.is_branch().then(|| head.shorthand().unwrap_or("").to_string());
    let (_, mut undone) = replay(&repo);
    let Some((last, index)) = undone.pop() else { return Ok(None) };
    let (strategy, checkout_to) = match last.op.as_str() {
        "commit" | "cherry_pick" | "revert" | "amend" => (UndoStrategy::Soft, None),
        "checkout" => {
            let to = checkout_destination(&last.message).unwrap_or_default().to_string();
            let to = if repo.find_branch(&to, BranchType::Local).is_ok() { to } else { last.new.to_string() };
            (UndoStrategy::Checkout, Some(to))
        }
        _ => (UndoStrategy::Keep, None),
    };
    let mut blocked = None;
    if strategy != UndoStrategy::Checkout && head_oid != last.old {
        blocked = Some("head".to_string());
    } else if repo.find_commit(last.new).is_err() {
        // Collected as garbage: its backup ref is gone too.
        blocked = Some("gone".to_string());
    } else if let (UndoStrategy::Soft, Some(expected)) = (strategy, &index) {
        // The commit would be put back over an index that is not the one it was made from.
        if index_tree(&repo).as_deref() != Some(expected.as_str()) {
            blocked = Some("index".to_string());
        }
    }
    Ok(Some(UndoPlan {
        op: last.op.clone(),
        strategy,
        target_oid: last.new.to_string(),
        target_summary: summary_of(&repo, last.new),
        checkout_to,
        branch,
        message: last.said(),
        head_oid: head_oid.to_string(),
        head_summary: summary_of(&repo, head_oid),
        also: if last.op == "rebase" && blocked.is_none() {
            carried(&repo, head_oid, last.new, "redo")
        } else {
            vec![]
        },
        blocked,
    }))
}

fn index_tree(repo: &Repository) -> Option<String> {
    let mut index = repo.index().ok()?;
    (!index.has_conflicts()).then(|| index.write_tree().ok().map(|id| id.to_string())).flatten()
}

/// Keeps `target` reachable under a ref of our own, and lets go of the oldest beyond [`MAX_BACKUPS`].
/// The reason is part of the name: git keeps no reflog for refs outside its own folders. The refs are
/// local — no push of GitFlow's names them.
pub fn backup(repo: &Repository, target: Oid, reason: &str) -> Result<String, String> {
    let name = format!(
        "{BACKUP_PREFIX}{:013}-{reason}-{}",
        chrono::Utc::now().timestamp_millis(),
        &uuid::Uuid::new_v4().to_string()[..8]
    );
    repo.reference(&name, target, false, &format!("gitflow backup: {reason}")).map_err(|e| e.message().to_string())?;
    if let Ok(refs) = repo.references_glob(&format!("{BACKUP_PREFIX}*")) {
        let mut names: Vec<String> = refs.flatten().filter_map(|r| r.name().ok().map(str::to_string)).collect();
        names.sort();
        let excess = names.len().saturating_sub(MAX_BACKUPS);
        for stale in &names[..excess] {
            if let Ok(mut reference) = repo.find_reference(stale) {
                let _ = reference.delete();
            }
        }
    }
    Ok(name)
}

/// [`backup`] of where HEAD is; `None` before the first commit.
pub fn backup_head(repo: &Repository, reason: &str) -> Result<Option<String>, String> {
    let Some(head) = repo.head().ok().and_then(|h| h.target()) else { return Ok(None) };
    backup(repo, head, reason).map(Some)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRef {
    pub name: String,
    pub oid: String,
    pub reason: String,
    pub time: i64,
    pub summary: Option<String>,
}

pub fn list_backups(path: &str) -> Result<Vec<BackupRef>, String> {
    let repo = open(path)?;
    let mut out = Vec::new();
    for reference in repo.references_glob(&format!("{BACKUP_PREFIX}*")).map_err(|e| e.message().to_string())?.flatten()
    {
        let (Ok(name), Some(oid)) = (reference.name().map(str::to_string), reference.target()) else { continue };
        let short = name.trim_start_matches(BACKUP_PREFIX);
        let (time, rest) = short.split_once('-').unwrap_or(("0", short));
        out.push(BackupRef {
            time: time.parse::<i64>().unwrap_or(0) / 1000,
            reason: rest.rsplit_once('-').map_or(rest, |(reason, _)| reason).to_string(),
            summary: summary_of(&repo, oid),
            oid: oid.to_string(),
            name,
        });
    }
    out.sort_by(|a, b| b.name.cmp(&a.name));
    Ok(out)
}

/// Moves HEAD and the files to `target`, stepping around local edits it does not touch and refusing —
/// before writing anything — when it would have to touch one.
pub(super) fn keep_reset(repo: &Repository, target: &git2::Commit, log: &str) -> Result<(), String> {
    let blocked = std::cell::RefCell::new(Vec::<String>::new());
    let checked_out = {
        let mut cb = git2::build::CheckoutBuilder::new();
        cb.safe();
        cb.notify_on(git2::CheckoutNotificationType::CONFLICT);
        cb.notify(|_kind, path, _baseline, _target, _workdir| {
            if let Some(path) = path {
                blocked.borrow_mut().push(path.to_string_lossy().replace('\\', "/"));
            }
            true
        });
        repo.checkout_tree(target.as_object(), Some(&mut cb))
    };
    if let Err(e) = checked_out {
        return Err(if e.code() == git2::ErrorCode::Conflict || e.code() == git2::ErrorCode::MergeConflict {
            format!("{MERGE_BLOCKED_PREFIX}{}", blocked.borrow().join(", "))
        } else {
            e.message().to_string()
        });
    }
    move_head(repo, target.id(), log)
}

/// Moves the branch HEAD is on — or HEAD itself, detached — with our own words in the reflog.
fn move_head(repo: &Repository, target: Oid, log: &str) -> Result<(), String> {
    let head = repo.head().map_err(|e| e.message().to_string())?;
    let name = if head.is_branch() { head.name().map_err(|_| "invalid HEAD ref")?.to_string() } else { "HEAD".into() };
    repo.reference(&name, target, true, log).map(|_| ()).map_err(|e| e.message().to_string())
}

fn carry_out(repo: Repository, path: &str, plan: &UndoPlan, word: &str) -> Result<Option<String>, String> {
    if plan.strategy != UndoStrategy::Checkout {
        super::branch::guard_head_unlocked(&repo)?;
    }
    refuse_busy(&repo)?;
    let target_id = Oid::from_str(&plan.target_oid).map_err(|e| e.message().to_string())?;
    if plan.strategy == UndoStrategy::Checkout {
        let to = plan.checkout_to.clone().unwrap_or_else(|| plan.target_oid.clone());
        let from = plan.branch.clone().unwrap_or_else(|| plan.head_oid.clone());
        let named = super::branch::local_branch_exists(path, &to)?;
        if named {
            super::branch::checkout_local_branch(path, &to)?;
        } else {
            super::branch::checkout_detached(path, &to)?;
        }
        // The switch wrote its own line; this one, over it, says it was an undo.
        let repo = open(path)?;
        let mut reflog = repo.reflog("HEAD").map_err(|e| e.message().to_string())?;
        let entry = reflog.get(0).map(|e| (e.id_new(), e.committer().to_owned()));
        if let Some((id, who)) = entry {
            let line = format!("checkout: moving from {from} to {to} ({word} checkout)");
            let _ = reflog.remove(0, true);
            let _ = reflog.append(id, &who, Some(&line)).and_then(|_| reflog.write());
        }
        return Ok(None);
    }
    let target = repo.find_commit(target_id).map_err(|e| e.message().to_string())?;
    let kept = backup_head(&repo, word)?;
    let done = match plan.strategy {
        UndoStrategy::Soft => {
            let index = index_tree(&repo).map(|tree| format!("; index {tree}")).unwrap_or_default();
            move_head(&repo, target_id, &format!("reset: moving to {target_id} ({word} {}{index})", plan.op))
        }
        UndoStrategy::Mixed => (|| {
            let mut index = repo.index()?;
            index.read_tree(&target.tree()?)?;
            index.write()
        })()
        .map_err(|e: git2::Error| e.message().to_string())
        .and_then(|_| move_head(&repo, target_id, &format!("reset: moving to {target_id} ({word} {})", plan.op))),
        UndoStrategy::Keep => keep_reset(&repo, &target, &format!("reset: moving to {target_id} ({word} {})", plan.op)),
        UndoStrategy::Checkout => unreachable!("handled above"),
    };
    if let (Err(e), Some(name)) = (&done, &kept) {
        // Nothing moved, so there is nothing to have kept.
        if let Ok(mut reference) = repo.find_reference(name) {
            let _ = reference.delete();
        }
        return Err(e.clone());
    }
    done?;
    // A branch that cannot go — locked since, or open somewhere else — stays, and is no reason to undo less.
    let config = repo.config().map_err(|e| e.message().to_string())?;
    let held = super::worktree::held_elsewhere(&repo);
    for one in &plan.also {
        if super::branch::is_locked(&config, &one.name) || held.contains_key(&one.name) {
            continue;
        }
        if let (Ok(from), Ok(to)) = (Oid::from_str(&one.from), Oid::from_str(&one.to)) {
            let _ = backup(&repo, from, word);
            let line = format!("{CARRIED} ({word})");
            let _ = repo.reference_matching(&format!("refs/heads/{}", one.name), to, true, from, &line);
        }
    }
    Ok(kept)
}

/// Undoes the last operation, if it is still the one that was shown. Answers the ref that keeps where
/// HEAD was.
pub fn undo(path: &str, expected_head: &str) -> Result<Option<String>, String> {
    let plan = undo_plan(path)?.ok_or_else(|| format!("{UNDO_STALE_PREFIX}nothing to undo"))?;
    if plan.head_oid != expected_head {
        return Err(format!("{UNDO_STALE_PREFIX}HEAD moved"));
    }
    carry_out(open(path)?, path, &plan, "undo")
}

/// Puts back what [`undo`] took away. Refused when anything it relies on changed since.
pub fn redo(path: &str, expected_head: &str) -> Result<Option<String>, String> {
    let plan = redo_plan(path)?.ok_or_else(|| format!("{UNDO_STALE_PREFIX}nothing to redo"))?;
    if plan.head_oid != expected_head {
        return Err(format!("{UNDO_STALE_PREFIX}HEAD moved"));
    }
    if let Some(why) = &plan.blocked {
        return Err(format!("{UNDO_STALE_PREFIX}{why}"));
    }
    carry_out(open(path)?, path, &plan, "redo")
}

/// Takes the current branch to an entry of the reflog, or to a backup, keeping where it was.
pub fn restore(path: &str, target_oid: &str) -> Result<Option<String>, String> {
    let repo = open(path)?;
    refuse_busy(&repo)?;
    super::branch::guard_head_unlocked(&repo)?;
    let target_id = Oid::from_str(target_oid).map_err(|e| e.message().to_string())?;
    let target = repo.find_commit(target_id).map_err(|e| e.message().to_string())?;
    let backup = backup_head(&repo, "restore")?;
    let log = format!("reset: moving to {target_oid} (restore)");
    if let Err(e) = keep_reset(&repo, &target, &log) {
        if let Some(name) = &backup {
            if let Ok(mut reference) = repo.find_reference(name) {
                let _ = reference.delete();
            }
        }
        return Err(e);
    }
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::cli;
    use std::fs;
    use std::path::{Path, PathBuf};

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = cli::run_in(dir.to_str().unwrap(), args, &[]).unwrap();
        assert!(out.success, "git {args:?} failed: {}", out.combined());
        out.stdout
    }

    /// A repository on `main` with one commit, configured against the machine's global config.
    fn fixture() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gf-reflog-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q", "-b", "main"]);
        for (key, value) in [
            ("user.name", "Test"),
            ("user.email", "test@example.com"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
            ("core.hooksPath", "/dev/null"),
        ] {
            git(&dir, &["config", key, value]);
        }
        fs::write(dir.join("a.txt"), "one\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "first"]);
        dir
    }

    fn commit(dir: &Path, file: &str, content: &str, message: &str) {
        fs::write(dir.join(file), content).unwrap();
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", message]);
    }

    fn head(dir: &Path) -> String {
        git(dir, &["rev-parse", "HEAD"]).trim().to_string()
    }

    fn rev(dir: &Path, spec: &str) -> String {
        git(dir, &["rev-parse", spec]).trim().to_string()
    }

    #[test]
    fn entries_are_named_by_what_they_were() {
        let dir = fixture();
        commit(&dir, "a.txt", "two\n", "second");
        git(&dir, &["commit", "-q", "--amend", "-m", "second, amended"]);
        git(&dir, &["checkout", "-q", "-b", "side"]);
        git(&dir, &["reset", "-q", "--hard", "HEAD~1"]);
        let entries = list(dir.to_str().unwrap(), 50).unwrap();
        let ops: Vec<&str> = entries.iter().map(|e| e.op.as_str()).collect();
        assert_eq!(ops, vec!["reset", "checkout", "amend", "commit", "initial"]);
        assert_eq!(entries[2].summary.as_deref(), Some("second, amended"));
        fs::remove_dir_all(&dir).ok();
    }

    /// libgit2 writes an amend as a plain `commit:` — told apart by its parents.
    #[test]
    fn a_libgit2_amend_is_still_an_amend() {
        let dir = fixture();
        commit(&dir, "a.txt", "two\n", "second");
        crate::git::history::amend_commit(dir.to_str().unwrap(), "second, fixed", None, None).unwrap();
        let entries = list(dir.to_str().unwrap(), 5).unwrap();
        assert!(entries[0].message.starts_with("commit"), "{}", entries[0].message);
        assert_eq!(entries[0].op, "amend");
        fs::remove_dir_all(&dir).ok();
    }

    /// The last commit comes off, and what it changed stays staged.
    #[test]
    fn undoing_a_commit_keeps_its_changes_staged() {
        let dir = fixture();
        let first = head(&dir);
        commit(&dir, "a.txt", "two\n", "second");
        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!((plan.op.as_str(), plan.strategy), ("commit", UndoStrategy::Soft));
        assert_eq!(plan.target_oid, first);

        let backup = undo(path, &plan.head_oid).unwrap();
        assert_eq!(head(&dir), first);
        assert_eq!(git(&dir, &["diff", "--cached", "--name-only"]).trim(), "a.txt");
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "two\n");
        // The undone commit is kept by name.
        let backup = backup.unwrap();
        assert_ne!(rev(&dir, &backup), first);
        fs::remove_dir_all(&dir).ok();
    }

    /// An amend gives back the commit it replaced; what the amend added is left staged.
    #[test]
    fn undoing_an_amend_restores_the_previous_commit() {
        let dir = fixture();
        commit(&dir, "a.txt", "two\n", "second");
        let before_amend = head(&dir);
        fs::write(dir.join("b.txt"), "added by the amend\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "--amend", "-m", "second, amended"]);

        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!(plan.op, "amend");
        undo(path, &plan.head_oid).unwrap();
        assert_eq!(head(&dir), before_amend);
        assert_eq!(git(&dir, &["diff", "--cached", "--name-only"]).trim(), "b.txt");
        fs::remove_dir_all(&dir).ok();
    }

    /// A merge is undone by moving the branch back, the merged files with it — and an unrelated
    /// local edit survives.
    #[test]
    fn undoing_a_merge_moves_back_and_keeps_local_edits() {
        let dir = fixture();
        fs::write(dir.join("local.txt"), "committed\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "local file"]);
        let before = head(&dir);
        git(&dir, &["checkout", "-q", "-b", "feature"]);
        commit(&dir, "feature.txt", "feature\n", "feature work");
        git(&dir, &["checkout", "-q", "main"]);
        commit(&dir, "a.txt", "main change\n", "main work");
        let before_merge = head(&dir);
        git(&dir, &["merge", "-q", "--no-edit", "feature"]);
        assert_ne!(head(&dir), before_merge);
        fs::write(dir.join("local.txt"), "edited, not committed\n").unwrap();

        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!((plan.op.as_str(), plan.strategy), ("merge", UndoStrategy::Keep));
        undo(path, &plan.head_oid).unwrap();
        assert_eq!(head(&dir), before_merge);
        assert!(!dir.join("feature.txt").exists(), "the merged file went with the merge");
        assert_eq!(fs::read_to_string(dir.join("local.txt")).unwrap(), "edited, not committed\n");
        assert_ne!(before, before_merge);
        fs::remove_dir_all(&dir).ok();
    }

    /// A local edit on a file the undo would change refuses the whole thing, and nothing moves.
    #[test]
    fn a_local_edit_in_the_way_refuses_the_undo() {
        let dir = fixture();
        git(&dir, &["checkout", "-q", "-b", "feature"]);
        commit(&dir, "feature.txt", "feature\n", "feature work");
        git(&dir, &["checkout", "-q", "main"]);
        git(&dir, &["merge", "-q", "--ff-only", "feature"]);
        let merged = head(&dir);
        fs::write(dir.join("feature.txt"), "edited after the merge\n").unwrap();

        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!(plan.op, "merge");
        let err = undo(path, &plan.head_oid).unwrap_err();
        assert!(err.starts_with(MERGE_BLOCKED_PREFIX), "{err}");
        assert_eq!(head(&dir), merged);
        assert_eq!(fs::read_to_string(dir.join("feature.txt")).unwrap(), "edited after the merge\n");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn undoing_a_checkout_goes_back_to_the_branch() {
        let dir = fixture();
        git(&dir, &["checkout", "-q", "-b", "other"]);
        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!((plan.op.as_str(), plan.checkout_to.as_deref()), ("checkout", Some("main")));
        undo(path, &plan.head_oid).unwrap();
        assert_eq!(git(&dir, &["branch", "--show-current"]).trim(), "main");
        fs::remove_dir_all(&dir).ok();
    }

    /// A hard reset threw the commit away; undoing it brings commit and files back.
    #[test]
    fn undoing_a_hard_reset_brings_the_commit_back() {
        let dir = fixture();
        commit(&dir, "a.txt", "two\n", "second");
        let second = head(&dir);
        git(&dir, &["reset", "-q", "--hard", "HEAD~1"]);
        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!((plan.op.as_str(), plan.strategy), ("reset", UndoStrategy::Keep));
        undo(path, &plan.head_oid).unwrap();
        assert_eq!(head(&dir), second);
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "two\n");
        fs::remove_dir_all(&dir).ok();
    }

    /// A mixed reset left its changes in the tree; undoing it is moving HEAD and the index back.
    #[test]
    fn undoing_a_mixed_reset_is_clean_afterwards() {
        let dir = fixture();
        commit(&dir, "a.txt", "two\n", "second");
        let second = head(&dir);
        git(&dir, &["reset", "-q", "HEAD~1"]);
        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!(plan.strategy, UndoStrategy::Mixed);
        undo(path, &plan.head_oid).unwrap();
        assert_eq!(head(&dir), second);
        assert!(git(&dir, &["status", "--porcelain"]).trim().is_empty());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn undoing_a_rebase_returns_to_before_it_started() {
        let dir = fixture();
        git(&dir, &["checkout", "-q", "-b", "feature"]);
        commit(&dir, "feature.txt", "feature\n", "feature work");
        let before_rebase = head(&dir);
        git(&dir, &["checkout", "-q", "main"]);
        commit(&dir, "a.txt", "main moved\n", "main work");
        git(&dir, &["checkout", "-q", "feature"]);
        git(&dir, &["rebase", "-q", "main"]);
        assert_ne!(head(&dir), before_rebase);

        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!((plan.op.as_str(), plan.strategy), ("rebase", UndoStrategy::Keep));
        assert_eq!(plan.target_oid, before_rebase);
        undo(path, &plan.head_oid).unwrap();
        assert_eq!(head(&dir), before_rebase);
        assert_eq!(git(&dir, &["branch", "--show-current"]).trim(), "feature");
        fs::remove_dir_all(&dir).ok();
    }

    /// A plan shown before HEAD moved again must not be carried out against the new HEAD.
    #[test]
    fn a_stale_plan_is_refused() {
        let dir = fixture();
        commit(&dir, "a.txt", "two\n", "second");
        let path = dir.to_str().unwrap();
        let plan = undo_plan(path).unwrap().unwrap();
        commit(&dir, "a.txt", "three\n", "third");
        let err = undo(path, &plan.head_oid).unwrap_err();
        assert!(err.starts_with(UNDO_STALE_PREFIX), "{err}");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn nothing_is_undone_while_a_merge_is_stopped() {
        let dir = fixture();
        git(&dir, &["checkout", "-q", "-b", "feature"]);
        commit(&dir, "a.txt", "feature\n", "feature");
        git(&dir, &["checkout", "-q", "main"]);
        commit(&dir, "a.txt", "main\n", "main");
        let out = cli::run_in(dir.to_str().unwrap(), &["merge", "feature"], &[]).unwrap();
        assert!(!out.success, "the merge should conflict");
        let path = dir.to_str().unwrap();
        let head_now = head(&dir);
        let err = restore(path, &head_now).unwrap_err();
        assert!(err.starts_with(OPERATION_IN_PROGRESS_PREFIX), "{err}");
        fs::remove_dir_all(&dir).ok();
    }

    /// Restore moves HEAD to an older entry after writing a backup of where it was.
    #[test]
    fn restore_writes_a_backup_first() {
        let dir = fixture();
        let first = head(&dir);
        commit(&dir, "a.txt", "two\n", "second");
        let second = head(&dir);
        let backup = restore(dir.to_str().unwrap(), &first).unwrap().unwrap();
        assert_eq!(head(&dir), first);
        assert_eq!(rev(&dir, &backup), second);
        assert!(backup.starts_with(BACKUP_PREFIX));
        // And the restore is itself the newest entry, so it can be undone like anything else.
        let entries = list(dir.to_str().unwrap(), 1).unwrap();
        assert_eq!(entries[0].op, "reset");
        fs::remove_dir_all(&dir).ok();
    }

    /// Undo goes on backwards instead of undoing itself, and redo walks the same road forwards.
    #[test]
    fn undo_and_redo_walk_the_same_road() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        let first = head(&dir);
        commit(&dir, "a.txt", "two\n", "second");
        let second = head(&dir);
        commit(&dir, "a.txt", "three\n", "third");
        let third = head(&dir);

        undo(path, &third).unwrap();
        undo(path, &second).unwrap();
        assert_eq!(head(&dir), first);
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "three\n");

        redo(path, &first).unwrap();
        assert_eq!(head(&dir), second);
        redo(path, &second).unwrap();
        assert_eq!(head(&dir), third);
        assert!(git(&dir, &["status", "--porcelain"]).trim().is_empty());
        assert!(redo_plan(path).unwrap().is_none());
        // And back again after a redo.
        assert_eq!(undo_plan(path).unwrap().unwrap().op, "commit");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_redo_is_refused_over_another_index_and_forgotten_after_a_commit() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        let first = head(&dir);
        commit(&dir, "a.txt", "two\n", "second");
        undo(path, &head(&dir)).unwrap();
        fs::write(dir.join("b.txt"), "staged since\n").unwrap();
        git(&dir, &["add", "b.txt"]);
        assert_eq!(redo_plan(path).unwrap().unwrap().blocked.as_deref(), Some("index"));
        assert!(redo(path, &first).unwrap_err().starts_with(UNDO_STALE_PREFIX));
        assert_eq!(head(&dir), first);
        git(&dir, &["commit", "-q", "-m", "another way"]);
        assert!(redo_plan(path).unwrap().is_none(), "the road forked");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn switching_branches_can_be_undone_and_redone() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        git(&dir, &["branch", "other"]);
        crate::git::branch::checkout_local_branch(path, "other").unwrap();
        undo(path, &head(&dir)).unwrap();
        assert_eq!(git(&dir, &["branch", "--show-current"]).trim(), "main");
        let plan = redo_plan(path).unwrap().unwrap();
        assert_eq!(plan.checkout_to.as_deref(), Some("other"));
        redo(path, &head(&dir)).unwrap();
        assert_eq!(git(&dir, &["branch", "--show-current"]).trim(), "other");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_merge_and_a_rebase_come_back_whole() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        git(&dir, &["checkout", "-q", "-b", "feature"]);
        commit(&dir, "f.txt", "1\n", "f1");
        commit(&dir, "g.txt", "1\n", "f2");
        git(&dir, &["checkout", "-q", "main"]);
        commit(&dir, "a.txt", "moved\n", "main work");
        git(&dir, &["checkout", "-q", "feature"]);
        let before = head(&dir);
        git(&dir, &["rebase", "-q", "main"]);
        let rebased = head(&dir);
        undo(path, &rebased).unwrap();
        assert_eq!(head(&dir), before);
        redo(path, &before).unwrap();
        assert_eq!(head(&dir), rebased);
        assert!(git(&dir, &["status", "--porcelain"]).trim().is_empty());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn checkout_messages_name_where_they_came_from() {
        assert_eq!(checkout_origin("checkout: moving from main to feature"), Some("main"));
        assert_eq!(checkout_origin("checkout: moving from feature/a to b to c"), Some("feature/a to b"));
        assert_eq!(checkout_origin("commit: x"), None);
    }

    /// Its messages are written by amends in the middle of it, which are no operation of their own.
    #[test]
    fn a_rebase_that_changes_messages_is_undone_whole() {
        let dir = fixture();
        let path = dir.to_str().unwrap();
        git(&dir, &["switch", "-q", "-c", "work"]);
        for n in ["two", "three", "four"] {
            commit(&dir, &format!("{n}.txt"), n, n);
        }
        let was = head(&dir);
        let plan = crate::git::rebase::rebase_plan(path, "main").unwrap();
        let steps: Vec<_> = plan
            .iter()
            .map(|c| crate::git::rebase::RebaseStep {
                action: if c.message == "two" { "reword" } else { "pick" }.into(),
                oid: c.commit.id.clone(),
                message: (c.message == "two").then(|| "two, better".into()),
            })
            .collect();
        crate::git::rebase::rebase_interactive(path, "main", &steps, None, None, &[]).unwrap();
        let now = head(&dir);
        assert_ne!(now, was);
        assert_eq!(undo_plan(path).unwrap().unwrap().target_oid, was);
        undo(path, &now).unwrap();
        assert_eq!(head(&dir), was);
        redo(path, &was).unwrap();
        assert_eq!(head(&dir), now);

        // One that was given up is nothing to undo, and what comes after it is itself again.
        cli::run_in(path, &["rebase", "-x", "false", "main"], &[]).unwrap();
        git(&dir, &["rebase", "--abort"]);
        commit(&dir, "five.txt", "five", "five");
        let plan = undo_plan(path).unwrap().unwrap();
        assert_eq!((plan.op.as_str(), plan.target_oid), ("commit", now));
        fs::remove_dir_all(&dir).ok();
    }
}
