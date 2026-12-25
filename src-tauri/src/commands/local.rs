//! Changes that need no network.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::git::{
    bisect, branch, browse, conflict, diff, drift, flow, history, hunk, inspect, lines, merge, patch, rebase, recovery,
    reflog, remotes, repo, stack, stash, worktree,
};
use crate::remote;
use crate::services::{write, Lock, Services};

fn some(text: &str) -> Option<String> {
    Some(text.to_string())
}

fn how_many(paths: &[String]) -> Option<String> {
    match paths {
        [one] => some(one),
        many => Some(format!("{} files", many.len())),
    }
}

// ---- index and files

#[tauri::command]
pub async fn stage_files(app: AppHandle, repo_path: String, paths: Vec<String>) -> Result<(), String> {
    let detail = how_many(&paths);
    write(app, repo_path, "stage", detail, Lock::Index, move |repo, _| diff::stage_files(repo, &paths)).await
}

#[tauri::command]
pub async fn unstage_files(app: AppHandle, repo_path: String, paths: Vec<String>) -> Result<(), String> {
    let detail = how_many(&paths);
    write(app, repo_path, "unstage", detail, Lock::Index, move |repo, _| diff::unstage_files(repo, &paths)).await
}

#[tauri::command]
pub async fn stage_all(app: AppHandle, repo_path: String) -> Result<(), String> {
    write(app, repo_path, "stage", None, Lock::Index, |repo, _| diff::stage_all(repo)).await
}

#[tauri::command]
pub async fn unstage_all(app: AppHandle, repo_path: String) -> Result<(), String> {
    write(app, repo_path, "unstage", None, Lock::Index, |repo, _| diff::unstage_all(repo)).await
}

/// Throws changes away: those of `paths`, or all of them. With `keep`, a copy is made first, and a
/// copy that cannot be made stops it.
#[tauri::command]
pub async fn discard_changes(
    app: AppHandle,
    repo_path: String,
    paths: Vec<String>,
    keep: bool,
) -> Result<Option<recovery::Copy>, String> {
    let detail = if paths.is_empty() { None } else { how_many(&paths) };
    write(app, repo_path, "discard", detail, Lock::Index, move |repo, _| {
        let copy = if keep { recovery::keep(repo, &paths, false, "discard")? } else { None };
        if paths.is_empty() {
            diff::discard_all_changes(repo)?;
        } else {
            for path in &paths {
                diff::discard_file_changes(repo, path)?;
            }
        }
        Ok(copy)
    })
    .await
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Part {
    Stage,
    Unstage,
    Discard,
}

fn keep_part(repo: &str, part: Part, keep: bool, file: &str) -> Result<Option<recovery::Copy>, String> {
    if part == Part::Discard && keep {
        recovery::keep(repo, &[file.to_string()], false, "discard_part")
    } else {
        Ok(None)
    }
}

fn part_name(part: Part) -> &'static str {
    match part {
        Part::Stage => "stage",
        Part::Unstage => "unstage",
        Part::Discard => "discard",
    }
}

fn line_op(part: Part) -> lines::LineOp {
    match part {
        Part::Stage => lines::LineOp::Stage,
        Part::Unstage => lines::LineOp::Unstage,
        Part::Discard => lines::LineOp::Discard,
    }
}

#[tauri::command]
pub async fn apply_hunk(
    app: AppHandle,
    repo_path: String,
    hunk: hunk::HunkRef,
    part: Part,
    context_lines: u32,
    keep: bool,
) -> Result<Option<recovery::Copy>, String> {
    write(app, repo_path, part_name(part), some(&hunk.file_path), Lock::Index, move |repo, _| {
        let copy = keep_part(repo, part, keep, &hunk.file_path)?;
        let op = match part {
            Part::Stage => hunk::HunkOp::Stage,
            Part::Unstage => hunk::HunkOp::Unstage,
            Part::Discard => hunk::HunkOp::Discard,
        };
        match hunk::apply_hunk(repo, &hunk, op, context_lines) {
            // A new, deleted or renamed file: libgit2 cannot be shown a block of it, but the block is
            // also the lines in it, and those are checked one by one.
            Err(e) if e.starts_with(hunk::HUNK_UNSUPPORTED_PREFIX) && !e.ends_with("lfs") => {
                let lines = hunk.lines.into_iter().filter(|l| l.origin == "+" || l.origin == "-").collect();
                lines::apply_lines(repo, &lines::LineSelection { file_path: hunk.file_path, lines }, line_op(part))
            }
            done => done,
        }
        .map(|_| copy)
    })
    .await
}

#[tauri::command]
pub async fn apply_lines(
    app: AppHandle,
    repo_path: String,
    selection: lines::LineSelection,
    part: Part,
    keep: bool,
) -> Result<Option<recovery::Copy>, String> {
    write(app, repo_path, part_name(part), some(&selection.file_path), Lock::Index, move |repo, _| {
        let copy = keep_part(repo, part, keep, &selection.file_path)?;
        lines::apply_lines(repo, &selection, line_op(part)).map(|_| copy)
    })
    .await
}

#[tauri::command]
pub async fn restore_recovery(
    app: AppHandle,
    repo_path: String,
    id: String,
    paths: Vec<String>,
) -> Result<recovery::Restored, String> {
    write(app, repo_path, "recover", None, Lock::Index, move |_, _| recovery::restore(&id, &paths)).await
}

#[tauri::command]
pub async fn forget_recovery(id: String) -> Result<(), String> {
    crate::services::read(move || recovery::forget(&id)).await
}

#[tauri::command]
pub async fn add_ignore_rule(
    app: AppHandle,
    repo_path: String,
    pattern: String,
    shared: bool,
    before: String,
) -> Result<(), String> {
    write(app, repo_path, "ignore", some(&pattern), Lock::Index, move |repo, _| {
        inspect::ignore_add(repo, &pattern, shared, &before)
    })
    .await
}

// ---- commits

/// Something that looks like a credential is about to be committed, and what was reviewed is not this.
pub const SECRETS_PREFIX: &str = "SECRETS_FOUND: ";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitRequest {
    pub message: String,
    /// Where the window believes it is about to land.
    pub target: drift::CommitTarget,
    pub amend: bool,
    /// The index whose findings the user looked at and accepted.
    pub accepted: Option<String>,
}

#[tauri::command]
pub async fn commit(app: AppHandle, repo_path: String, request: CommitRequest) -> Result<String, String> {
    let done = app.clone();
    let op = if request.amend { "amend" } else { "commit" };
    let detail = request.message.lines().next().and_then(some);
    write(app, repo_path, op, detail, Lock::All, move |repo, _| {
        // CodeFlow lets one commit on a locked branch and stops the push. Here the padlock is about
        // the branch not moving, so it is said before there is something to undo.
        branch::guard_head_unlocked_at(repo)?;
        drift::guard(repo, &request.target)?;
        let scan = crate::secret_scan::scan_staged(repo)?;
        if !scan.hits.is_empty() && request.accepted.as_deref() != Some(scan.index_version.as_str()) {
            return Err(format!("{SECRETS_PREFIX}{}", scan.hits.len()));
        }
        let oid = if request.amend {
            history::amend_commit(repo, &request.message, None, None)?
        } else {
            diff::commit(repo, &request.message, None, None)?
        };
        let db = &done.state::<Services>().db;
        let _ = db.used_message(repo, &request.message);
        let _ = db.set_draft(repo, None);
        Ok(oid)
    })
    .await
}

/// Moves the branch to a commit. `hard` can keep a copy of the files it is about to overwrite.
#[tauri::command]
pub async fn reset_to_commit(
    app: AppHandle,
    repo_path: String,
    oid: String,
    mode: String,
    expected_head: String,
    keep: bool,
) -> Result<Option<String>, String> {
    write(app, repo_path, "reset", Some(format!("{mode} {oid}")), Lock::All, move |repo, _| {
        still_at(repo, &expected_head)?;
        if mode == "hard" && keep {
            recovery::keep(repo, &[], true, "reset")?;
        }
        repo::reset_to_commit(repo, &oid, &mode)
    })
    .await
}

/// HEAD is not where the screen that asked says.
pub const HEAD_MOVED_PREFIX: &str = "HEAD_MOVED: ";

fn still_at(repo: &str, expected: &str) -> Result<(), String> {
    let now = drift::current(&repo::open(repo)?).head_oid.unwrap_or_default();
    if now == expected {
        Ok(())
    } else {
        Err(format!("{HEAD_MOVED_PREFIX}{now}"))
    }
}

/// Cherry-picks (`revert: false`) or reverts commits, oldest first.
#[tauri::command]
pub async fn apply_commits(
    app: AppHandle,
    repo_path: String,
    oids: Vec<String>,
    revert: bool,
    options: history::ApplyOptions,
) -> Result<String, String> {
    let op = if revert { "revert" } else { "cherry_pick" };
    write(app, repo_path, op, Some(oids.join(" ")), Lock::All, move |repo, _| {
        history::apply_commits(repo, &oids, revert, &options)
    })
    .await
}

#[tauri::command]
pub async fn rebase_interactive(
    app: AppHandle,
    repo_path: String,
    base: String,
    steps: Vec<rebase::RebaseStep>,
    head: String,
    onto: Option<String>,
    carry: Vec<String>,
) -> Result<(), String> {
    write(app, repo_path, "rebase", some(&base), Lock::All, move |repo, _| {
        rebase::rebase_interactive(repo, &base, &steps, Some(&head), onto.as_deref(), &carry)
    })
    .await
}

#[tauri::command]
pub async fn rebase_onto(
    app: AppHandle,
    repo_path: String,
    upstream: String,
    head: String,
    onto: String,
    skip: Option<String>,
    carry: Vec<String>,
) -> Result<(), String> {
    write(app, repo_path, "rebase", some(&upstream), Lock::All, move |repo, _| {
        rebase::rebase_onto(repo, &upstream, Some(&head), Some(&onto), skip.as_deref(), &carry)
    })
    .await
}

/// Puts the branches that were over what `branch` was on what it is. Answers where each went, to go back.
#[tauri::command]
pub async fn restack(
    app: AppHandle,
    repo_path: String,
    branch: String,
    tip: String,
    moving: Vec<stack::Move>,
) -> Result<Vec<stack::Move>, String> {
    write(app, repo_path, "restack", some(&branch), Lock::All, move |repo, _| {
        stack::restack(repo, &branch, &tip, &moving)
    })
    .await
}

/// Takes back what [`restack`] did, if nothing moved since.
#[tauri::command]
pub async fn unstack(app: AppHandle, repo_path: String, moves: Vec<stack::Move>) -> Result<(), String> {
    write(app, repo_path, "restack", None, Lock::All, move |repo, _| {
        stack::carry_out(repo, &moves, "rebase: moved back", "restack")
    })
    .await
}

#[tauri::command]
pub async fn merge_branch(
    app: AppHandle,
    repo_path: String,
    branch_name: String,
    mode: merge::MergeMode,
) -> Result<merge::MergeOutcome, String> {
    write(app, repo_path, "merge", some(&branch_name), Lock::All, move |repo, _| {
        merge::merge_branch(repo, &branch_name, mode)
    })
    .await
}

/// Continues, aborts or skips whatever is under way, started here or in a terminal.
#[tauri::command]
pub async fn step_operation(
    app: AppHandle,
    repo_path: String,
    action: remote::SequencerAction,
    message: Option<String>,
) -> Result<(), String> {
    use remote::SequencerAction::*;
    let op = match action {
        Continue => "continue",
        Abort => "abort",
        Skip => "skip",
    };
    write(app, repo_path, op, None, Lock::All, move |repo, sink| {
        let state = merge::operation_state(repo)?;
        let kind = state.kind.ok_or("NO_OPERATION: ")?;
        match action {
            Skip if !state.can_skip => Err("CANNOT_SKIP: ".into()),
            Continue if !state.conflicts.is_empty() => {
                Err(format!("{}{}", merge::UNRESOLVED_CONFLICTS_PREFIX, state.conflicts.join(", ")))
            }
            _ if state.sequenced => remote::sequencer(sink, repo, kind, action),
            Continue => merge::continue_operation(repo, message.as_deref()).map(|_| ()),
            Abort => merge::abort_operation(repo),
            Skip => Err("CANNOT_SKIP: ".into()),
        }
    })
    .await
}

// ---- conflicts

/// How a conflicted file is settled.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Resolution {
    /// One side whole: `ours` or `theirs`.
    Side {
        side: String,
    },
    Text {
        text: String,
    },
    /// The file as it is on disk.
    AsIs,
    Deleted,
}

#[tauri::command]
pub async fn resolve_conflict(
    app: AppHandle,
    repo_path: String,
    rel_path: String,
    resolution: Resolution,
) -> Result<(), String> {
    write(app, repo_path, "resolve", some(&rel_path), Lock::Index, move |repo, _| match resolution {
        Resolution::Side { side } => merge::resolve_conflict_side(repo, &rel_path, &side),
        Resolution::Text { text } => conflict::resolve_with_text(repo, &rel_path, &text),
        Resolution::AsIs => merge::mark_conflict_resolved(repo, &rel_path),
        Resolution::Deleted => conflict::resolve_deleted(repo, &rel_path),
    })
    .await
}

// ---- undo

#[tauri::command]
pub async fn undo_last_operation(
    app: AppHandle,
    repo_path: String,
    expected_head: String,
) -> Result<Option<String>, String> {
    write(app, repo_path, "undo", None, Lock::All, move |repo, _| reflog::undo(repo, &expected_head)).await
}

#[tauri::command]
pub async fn redo_last_operation(
    app: AppHandle,
    repo_path: String,
    expected_head: String,
) -> Result<Option<String>, String> {
    write(app, repo_path, "redo", None, Lock::All, move |repo, _| reflog::redo(repo, &expected_head)).await
}

#[tauri::command]
pub async fn restore_reflog_entry(app: AppHandle, repo_path: String, oid: String) -> Result<Option<String>, String> {
    write(app, repo_path, "restore", some(&oid), Lock::All, move |repo, _| reflog::restore(repo, &oid)).await
}

// ---- branches and tags

#[tauri::command]
pub async fn create_branch(
    app: AppHandle,
    repo_path: String,
    name: String,
    start_point: Option<String>,
    switch: bool,
) -> Result<(), String> {
    write(app, repo_path, "branch", some(&name), Lock::All, move |repo, _| {
        branch::create_branch(repo, &name, start_point)?;
        if switch {
            branch::checkout_local_branch(repo, &name)
        } else {
            Ok(())
        }
    })
    .await
}

#[tauri::command]
pub async fn delete_branch(
    app: AppHandle,
    repo_path: String,
    name: String,
    is_remote: bool,
) -> Result<Option<String>, String> {
    write(app, repo_path, "branch_delete", some(&name), Lock::All, move |repo, _| {
        branch::delete_branch(repo, &name, is_remote)
    })
    .await
}

#[tauri::command]
pub async fn rename_branch(app: AppHandle, repo_path: String, name: String, new_name: String) -> Result<(), String> {
    write(app, repo_path, "branch_rename", Some(format!("{name} → {new_name}")), Lock::All, move |repo, _| {
        branch::rename_branch(repo, &name, &new_name)
    })
    .await
}

#[tauri::command]
pub async fn set_upstream(
    app: AppHandle,
    repo_path: String,
    name: String,
    upstream: Option<String>,
) -> Result<(), String> {
    write(app, repo_path, "upstream", some(&name), Lock::All, move |repo, _| {
        branch::set_upstream(repo, &name, upstream.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn set_branch_locked(app: AppHandle, repo_path: String, name: String, locked: bool) -> Result<(), String> {
    write(app, repo_path, "lock", some(&name), Lock::All, move |repo, _| branch::set_branch_locked(repo, &name, locked))
        .await
}

#[tauri::command]
pub async fn checkout_local_branch(app: AppHandle, repo_path: String, name: String) -> Result<(), String> {
    write(app, repo_path, "checkout", some(&name), Lock::All, move |repo, _| branch::checkout_local_branch(repo, &name))
        .await
}

#[tauri::command]
pub async fn checkout_detached(app: AppHandle, repo_path: String, rev: String) -> Result<(), String> {
    write(app, repo_path, "checkout", some(&rev), Lock::All, move |repo, _| branch::checkout_detached(repo, &rev)).await
}

/// The local branch that follows a remote one, made if it is missing; with `switch`, checked out.
#[tauri::command]
pub async fn checkout_remote_tracking(
    app: AppHandle,
    repo_path: String,
    remote_branch: String,
    switch: bool,
) -> Result<String, String> {
    write(app, repo_path, "checkout", some(&remote_branch), Lock::All, move |repo, _| {
        if switch {
            branch::checkout_remote_tracking(repo, &remote_branch)
        } else {
            branch::track_remote_branch(repo, &remote_branch)
        }
    })
    .await
}

#[tauri::command]
pub async fn create_tag(
    app: AppHandle,
    repo_path: String,
    name: String,
    oid: String,
    message: String,
) -> Result<(), String> {
    write(app, repo_path, "tag", some(&name), Lock::All, move |repo, _| {
        history::create_tag(repo, &name, &oid, &message, None, None)
    })
    .await
}

#[tauri::command]
pub async fn delete_tag(app: AppHandle, repo_path: String, name: String) -> Result<(), String> {
    write(app, repo_path, "tag_delete", some(&name), Lock::All, move |repo, _| history::delete_tag(repo, &name)).await
}

// ---- stashes, by id: their number changes with each one that comes or goes

#[tauri::command]
pub async fn stash_save(
    app: AppHandle,
    repo_path: String,
    message: Option<String>,
    include_untracked: bool,
    paths: Vec<String>,
) -> Result<(), String> {
    write(app, repo_path, "stash", message.clone(), Lock::All, move |repo, _| {
        stash::stash_save(repo, message, include_untracked, &paths)
    })
    .await
}

/// Only what is staged, or a copy that leaves everything where it is.
#[tauri::command]
pub async fn stash_part(
    app: AppHandle,
    repo_path: String,
    message: Option<String>,
    part: stash::StashPart,
) -> Result<(), String> {
    write(app, repo_path, "stash", message.clone(), Lock::All, move |repo, _| stash::stash_part(repo, message, part))
        .await
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StashAction {
    Apply,
    Pop,
}

#[tauri::command]
pub async fn stash_bring(
    app: AppHandle,
    repo_path: String,
    oid: String,
    action: StashAction,
) -> Result<stash::StashOutcome, String> {
    let op = if action == StashAction::Pop { "stash_pop" } else { "stash_apply" };
    write(app, repo_path, op, some(&oid), Lock::All, move |repo, _| match action {
        StashAction::Apply => stash::stash_apply(repo, &oid),
        StashAction::Pop => stash::stash_pop(repo, &oid),
    })
    .await
}

#[tauri::command]
pub async fn stash_drop(app: AppHandle, repo_path: String, oid: String) -> Result<String, String> {
    write(app, repo_path, "stash_drop", some(&oid), Lock::All, move |repo, _| stash::stash_drop(repo, &oid)).await
}

#[tauri::command]
pub async fn rename_stash(app: AppHandle, repo_path: String, oid: String, new_message: String) -> Result<(), String> {
    write(app, repo_path, "stash_rename", some(&new_message), Lock::All, move |repo, _| {
        stash::rename_stash(repo, &oid, &new_message)
    })
    .await
}

// ---- remotes, worktrees, bisect, LFS

#[tauri::command]
pub async fn add_remote(app: AppHandle, repo_path: String, name: String, url: String) -> Result<(), String> {
    write(app, repo_path, "remote_add", some(&name), Lock::All, move |repo, _| {
        remotes::add_remote(repo, &name, remote::check_url(&url)?)
    })
    .await
}

#[tauri::command]
pub async fn set_remote_url(app: AppHandle, repo_path: String, name: String, url: String) -> Result<(), String> {
    write(app, repo_path, "remote_url", some(&name), Lock::All, move |repo, _| {
        remotes::set_remote_url(repo, &name, remote::check_url(&url)?)
    })
    .await
}

#[tauri::command]
pub async fn rename_remote(app: AppHandle, repo_path: String, name: String, new_name: String) -> Result<(), String> {
    write(app, repo_path, "remote_rename", Some(format!("{name} → {new_name}")), Lock::All, move |repo, _| {
        remotes::rename_remote(repo, &name, &new_name)
    })
    .await
}

#[tauri::command]
pub async fn remove_remote(app: AppHandle, repo_path: String, name: String) -> Result<(), String> {
    write(app, repo_path, "remote_remove", some(&name), Lock::All, move |repo, _| remotes::remove_remote(repo, &name))
        .await
}

#[tauri::command]
pub async fn add_worktree(
    app: AppHandle,
    repo_path: String,
    target: String,
    branch: String,
    new_branch: bool,
    start_point: Option<String>,
) -> Result<(), String> {
    write(app, repo_path, "worktree_add", some(&target), Lock::All, move |repo, _| {
        worktree::add(repo, &target, &branch, new_branch, start_point.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn remove_worktree(app: AppHandle, repo_path: String, target: String, force: bool) -> Result<(), String> {
    write(app, repo_path, "worktree_remove", some(&target), Lock::All, move |repo, _| {
        worktree::remove(repo, &target, force)
    })
    .await
}

#[tauri::command]
pub async fn prune_worktrees(app: AppHandle, repo_path: String) -> Result<(), String> {
    write(app, repo_path, "worktree_prune", None, Lock::All, |repo, _| worktree::prune(repo)).await
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BisectStep {
    /// Begins by saying what is known of one commit: `good` or `bad`.
    Start {
        verdict: String,
        rev: String,
    },
    /// `good`, `bad` or `skip`; of the candidate when no commit is named.
    Mark {
        verdict: String,
        rev: Option<String>,
    },
    Reset,
}

#[tauri::command]
pub async fn bisect(app: AppHandle, repo_path: String, step: BisectStep) -> Result<(), String> {
    write(app, repo_path, "bisect", None, Lock::All, move |repo, _| match step {
        BisectStep::Start { verdict, rev } => bisect::start(repo, &verdict, &rev).map(|_| ()),
        BisectStep::Mark { verdict, rev } => bisect::mark(repo, &verdict, rev.as_deref()).map(|_| ()),
        BisectStep::Reset => bisect::reset(repo),
    })
    .await
}

#[tauri::command]
pub async fn git_lfs_track(app: AppHandle, repo_path: String, pattern: String) -> Result<(), String> {
    write(app, repo_path, "lfs_track", some(&pattern), Lock::Index, move |repo, _| {
        crate::git::features::lfs_track(repo, &pattern)
    })
    .await
}

/// Saves a commit as a patch where the user says. `None` when they say nowhere.
#[tauri::command]
pub async fn save_patch(app: AppHandle, repo_path: String, oid: String) -> Result<Option<String>, String> {
    let patch = crate::services::read(move || history::format_patch(&repo_path, &oid).map(|p| (p, oid))).await?;
    let name = format!("{}.patch", &patch.1[..patch.1.len().min(10)]);
    let Some(to) = crate::commands::profile::ask_where_to_save(&app, &name).await else { return Ok(None) };
    std::fs::write(&to, patch.0).map_err(|e| e.to_string())?;
    Ok(Some(to))
}

/// Saves a file as it was at a commit where the user says. `None` when they say nowhere.
#[tauri::command]
pub async fn save_file_at(
    app: AppHandle,
    repo_path: String,
    rev: String,
    path: String,
) -> Result<Option<String>, String> {
    let name = path.rsplit('/').next().unwrap_or("file").to_string();
    let bytes = crate::services::read(move || browse::content_at(&repo_path, &rev, &path)).await?;
    let Some(to) = crate::commands::profile::ask_where_to_save(&app, &name).await else { return Ok(None) };
    std::fs::write(&to, bytes).map_err(|e| e.to_string())?;
    Ok(Some(to))
}

/// Puts files back as they were at a commit. With `keep`, what they had that is in no commit is copied first.
#[tauri::command]
pub async fn restore_files_at(
    app: AppHandle,
    repo_path: String,
    rev: String,
    paths: Vec<String>,
    keep: bool,
) -> Result<Option<recovery::Copy>, String> {
    write(app, repo_path, "restore_file", how_many(&paths), Lock::Index, move |repo, _| {
        let copy = if keep { recovery::keep(repo, &paths, false, "discard")? } else { None };
        browse::restore(repo, &rev, &paths)?;
        Ok(copy)
    })
    .await
}

/// Applies the patch that was shown, if the file still says the same.
#[tauri::command]
pub async fn apply_patch(app: AppHandle, repo_path: String, file: String, stamp: String) -> Result<(), String> {
    let name = file.rsplit(['/', '\\']).next().map(str::to_string);
    write(app, repo_path, "patch", name, Lock::Index, move |repo, _| patch::apply(repo, &file, &stamp)).await
}

/// Makes the commits of the patch that was shown, with their author and message.
#[tauri::command]
pub async fn commit_patch(app: AppHandle, repo_path: String, file: String, stamp: String) -> Result<(), String> {
    let name = file.rsplit(['/', '\\']).next().map(str::to_string);
    write(app, repo_path, "patch", name, Lock::All, move |repo, _| patch::commit(repo, &file, &stamp)).await
}

/// Writes down which branches git-flow uses here, and makes the one for the work under way.
#[tauri::command]
pub async fn set_up_flow(app: AppHandle, repo_path: String, flow: flow::Flow) -> Result<(), String> {
    write(app, repo_path, "flow", None, Lock::All, move |repo, _| flow::set_up(repo, &flow)).await
}
