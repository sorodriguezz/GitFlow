//! Readings: nothing here changes a repository.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::git::{
    bisect, blame, blobs, branch, browse, conflict, diff, features, flow, forecast, graph, history, identity, inspect,
    line_history, merge, patch, rebase, recovery, reflog, remotes, repo, scope, stack, stash, submodule, summary,
    template, tidy, worktree,
};
use crate::services::{read, Services};

/// Everything around the graph, read together so that it is all of the same moment.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    status: repo::RepoStatusInfo,
    branches: Vec<branch::BranchInfo>,
    tags: Vec<history::TagInfo>,
    stashes: Vec<stash::StashInfo>,
    remotes: Vec<remotes::RemoteInfo>,
    worktrees: Vec<worktree::WorktreeInfo>,
    submodules: Vec<submodule::SubmoduleInfo>,
    operation: merge::OperationState,
    bisect: bisect::BisectState,
    undo: Option<reflog::UndoPlan>,
    redo: Option<reflog::UndoPlan>,
    flow: Option<flow::Flow>,
    /// Only the last commits of each branch are here.
    shallow: bool,
    /// This git can take the branches inside a rebase along with it.
    carries: bool,
}

#[tauri::command]
pub async fn get_snapshot(repo_path: String) -> Result<Snapshot, String> {
    read(move || {
        let path = repo_path.as_str();
        std::thread::scope(|s| {
            // The two slow ones on their own: a status walks the files, and branches are counted
            // against their upstreams.
            let status = s.spawn(|| repo::get_status(path));
            let branches = s.spawn(|| branch::list_branches(path));
            let submodules = s.spawn(|| submodule::list(path).unwrap_or_default());
            let rest = (
                history::list_tags(path)?,
                stash::list_stashes(path)?,
                remotes::shown(path)?,
                worktree::list(path).unwrap_or_default(),
                merge::operation_state(path)?,
                bisect::state(path)?,
                reflog::undo_plan(path).unwrap_or_default(),
                reflog::redo_plan(path).unwrap_or_default(),
            );
            let failed = |_| "the reading stopped".to_string();
            let (tags, stashes, remotes, worktrees, operation, bisect, undo, redo) = rest;
            Ok(Snapshot {
                status: status.join().map_err(failed)??,
                branches: branches.join().map_err(failed)??,
                submodules: submodules.join().map_err(failed)?,
                tags,
                stashes,
                remotes,
                worktrees,
                operation,
                bisect,
                undo,
                redo,
                flow: flow::get(path)?,
                shallow: graph::is_shallow(path)?,
                carries: crate::gitexe::carries(),
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn get_repo_status(repo_path: String) -> Result<repo::RepoStatusInfo, String> {
    read(move || repo::get_status(&repo_path)).await
}

#[tauri::command]
pub async fn list_commits_page(
    repo_path: String,
    view: graph::View,
    skip: usize,
    limit: usize,
    expected: Option<String>,
) -> Result<graph::CommitPage, String> {
    read(move || graph::page(&repo_path, &view, skip, limit.min(5000), expected.as_deref())).await
}

#[tauri::command]
pub async fn locate_commit(
    repo_path: String,
    view: graph::View,
    rev: String,
) -> Result<Option<(usize, String)>, String> {
    read(move || graph::locate(&repo_path, &view, &rev)).await
}

#[tauri::command]
pub async fn search_commits(
    services: State<'_, Services>,
    id: String,
    repo_path: String,
    view: graph::View,
    filter: graph::LogFilter,
    limit: usize,
    within: Option<usize>,
) -> Result<graph::SearchResult, String> {
    let stop = Arc::new(AtomicBool::new(false));
    services.searches.lock().unwrap_or_else(|p| p.into_inner()).insert(id.clone(), stop.clone());
    let result = read(move || graph::search(&repo_path, &view, &filter, limit.min(5000), within, &stop)).await;
    services.searches.lock().unwrap_or_else(|p| p.into_inner()).remove(&id);
    result
}

#[tauri::command]
pub fn cancel_search(services: State<Services>, id: String) {
    if let Some(stop) = services.searches.lock().unwrap_or_else(|p| p.into_inner()).get(&id) {
        stop.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn list_unpushed_commits(repo_path: String) -> Result<Vec<graph::CommitInfo>, String> {
    read(move || graph::list_unpushed_commits(&repo_path)).await
}

#[tauri::command]
pub async fn get_commit(repo_path: String, oid: String) -> Result<inspect::CommitDetail, String> {
    read(move || inspect::commit(&repo_path, &oid)).await
}

#[tauri::command]
pub async fn verify_signature(repo_path: String, oid: String) -> Result<inspect::Signature, String> {
    read(move || inspect::verify(&repo_path, &oid)).await
}

#[tauri::command]
pub async fn list_changes(repo_path: String, source: inspect::Source) -> Result<inspect::FileChanges, String> {
    read(move || inspect::files(&repo_path, &source)).await
}

#[tauri::command]
pub async fn get_file_diff(
    repo_path: String,
    source: inspect::Source,
    path: String,
    old_path: Option<String>,
    options: inspect::FileDiffOptions,
) -> Result<inspect::FileDiff, String> {
    read(move || inspect::file(&repo_path, &source, &path, old_path.as_deref(), &options)).await
}

#[tauri::command]
pub async fn compare_refs(repo_path: String, from: String, to: String) -> Result<inspect::Relation, String> {
    read(move || inspect::relation(&repo_path, &from, &to)).await
}

#[tauri::command]
pub async fn file_at_revision(repo_path: String, revision: String, path: String) -> Result<Option<String>, String> {
    read(move || diff::file_at_revision(&repo_path, &revision, &path)).await
}

#[tauri::command]
pub async fn git_file_side(repo_path: String, path: String, side: String) -> Result<blobs::FileSide, String> {
    read(move || blobs::file_side(&repo_path, &path, &side)).await
}

#[tauri::command]
pub async fn get_file_blame(repo_path: String, path: String) -> Result<blame::FileBlame, String> {
    read(move || blame::blame_file(&repo_path, &path, None)).await
}

#[tauri::command]
pub async fn file_history(repo_path: String, rel_path: String, limit: usize) -> Result<Vec<graph::FileCommit>, String> {
    read(move || graph::file_history(&repo_path, &rel_path, limit)).await
}

#[tauri::command]
pub async fn line_history(
    repo_path: String,
    path: String,
    rev: String,
    from: u32,
    to: u32,
) -> Result<Vec<line_history::LinesCommit>, String> {
    read(move || line_history::line_history(&repo_path, &path, &rev, from, to, 300)).await
}

#[tauri::command]
pub async fn commit_template(repo_path: String) -> Result<Option<template::Template>, String> {
    read(move || template::read(&repo_path)).await
}

#[tauri::command]
pub async fn branch_unmerged_count(repo_path: String, name: String) -> Result<usize, String> {
    read(move || branch::unmerged_commit_count(&repo_path, &name)).await
}

#[tauri::command]
pub async fn head_commit_message(repo_path: String) -> Result<String, String> {
    read(move || history::head_commit_message(&repo_path)).await
}

#[tauri::command]
pub async fn rebase_plan(repo_path: String, base: String) -> Result<Vec<rebase::PlanCommit>, String> {
    read(move || rebase::rebase_plan(&repo_path, &base)).await
}

#[tauri::command]
pub async fn rebase_preview(repo_path: String, onto: String) -> Result<rebase::RebasePreview, String> {
    read(move || rebase::rebase_preview(&repo_path, &onto)).await
}

/// How much of a branch the one it would go onto already has.
#[tauri::command]
pub async fn rebase_scope(repo_path: String, onto: String, branch: String) -> Result<scope::RebaseScope, String> {
    read(move || scope::rebase_scope(&repo_path, &onto, &branch)).await
}

#[tauri::command]
pub async fn get_conflict_detail(repo_path: String, rel_path: String) -> Result<conflict::ConflictDetail, String> {
    read(move || conflict::detail(&repo_path, &rel_path)).await
}

#[tauri::command]
pub async fn get_conflict_merge_text(repo_path: String, rel_path: String) -> Result<String, String> {
    read(move || conflict::merged_text(&repo_path, &rel_path)).await
}

#[tauri::command]
pub async fn list_reflog(repo_path: String, limit: usize) -> Result<Vec<reflog::ReflogEntry>, String> {
    read(move || reflog::list(&repo_path, limit)).await
}

#[tauri::command]
pub async fn list_backups(repo_path: String) -> Result<Vec<reflog::BackupRef>, String> {
    read(move || reflog::list_backups(&repo_path)).await
}

#[tauri::command]
pub async fn get_repo_features(repo_path: String) -> Result<features::RepoFeatures, String> {
    read(move || features::detect(&repo_path)).await
}

#[tauri::command]
pub async fn get_effective_identity(repo_path: String) -> Result<identity::EffectiveIdentity, String> {
    read(move || identity::effective_for_repo(&repo_path)).await
}

#[tauri::command]
pub async fn scan_staged_secrets(repo_path: String) -> Result<crate::secret_scan::Scan, String> {
    read(move || crate::secret_scan::scan_staged(&repo_path)).await
}

#[tauri::command]
pub async fn preview_discard(
    repo_path: String,
    paths: Vec<String>,
    staged: bool,
) -> Result<Vec<recovery::Kept>, String> {
    read(move || recovery::preview(&repo_path, &paths, staged)).await
}

#[tauri::command]
pub async fn list_recovery(repo_path: String) -> Result<Vec<recovery::Copy>, String> {
    read(move || Ok(recovery::list(Some(&repo_path)))).await
}

/// A kept file's text, or `None` when it is not text.
#[tauri::command]
pub async fn read_recovery(id: String, path: String) -> Result<Option<String>, String> {
    read(move || {
        recovery::read_file(&id, &path).map(|bytes| String::from_utf8(bytes).ok().filter(|t| !t.contains('\0')))
    })
    .await
}

#[tauri::command]
pub async fn preview_ignore(
    repo_path: String,
    pattern: String,
    shared: bool,
) -> Result<inspect::IgnorePreview, String> {
    read(move || inspect::ignore_preview(&repo_path, &pattern, shared)).await
}

/// A few words on repositories that are listed but not open.
#[tauri::command]
pub async fn summarize_repos(paths: Vec<String>) -> Result<Vec<summary::RepoSummary>, String> {
    read(move || Ok(paths.iter().map(|p| summary::summarize(p)).collect())).await
}

/// Opens the page of a commit or a branch on the remote's site. The address is worked out here, from
/// the repository's own remote: the window cannot ask for any other.
#[tauri::command]
pub async fn open_on_web(
    app: AppHandle,
    repo_path: String,
    remote: String,
    oid: Option<String>,
    branch: Option<String>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let url = web_url(repo_path, remote, oid, branch).await?.ok_or("NO_WEB_PAGE: ")?;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Opens the page of the remote's site that begins a pull request from a branch, which is made there.
#[tauri::command]
pub async fn open_pull_request(
    app: AppHandle,
    repo_path: String,
    remote: String,
    branch: String,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let url = read(move || {
        let found = remotes::list_remotes(&repo_path)?.into_iter().find(|r| r.name == remote);
        found.and_then(|r| inspect::pull_request_url(&r.url, &branch)).ok_or_else(|| "NO_WEB_PAGE: ".to_string())
    })
    .await?;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Whether joining histories would stop at a conflict, without doing it.
#[tauri::command]
pub async fn forecast_conflicts(
    repo_path: String,
    onto: String,
    with: Vec<String>,
    joining: forecast::Joining,
) -> Result<forecast::Forecast, String> {
    read(move || forecast::forecast(&repo_path, &onto, &with, joining)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tidy {
    base: Option<String>,
    branches: Vec<tidy::TidyBranch>,
}

/// The local branches, and whether `base` has what each one did.
#[tauri::command]
pub async fn list_tidy_branches(repo_path: String, base: Option<String>) -> Result<Tidy, String> {
    read(move || {
        let base = match base {
            Some(base) => Some(base),
            None => tidy::default_base(&repo_path)?,
        };
        let branches = base.as_deref().map(|b| tidy::list(&repo_path, b)).transpose()?.unwrap_or_default();
        Ok(Tidy { base, branches })
    })
    .await
}

#[tauri::command]
pub async fn list_files_at(repo_path: String, rev: String) -> Result<browse::TreeFiles, String> {
    read(move || browse::files_at(&repo_path, &rev)).await
}

/// Asks for a patch file and reads what it would do. `None` when none is chosen.
#[tauri::command]
pub async fn pick_patch(app: AppHandle, repo_path: String) -> Result<Option<patch::PatchPreview>, String> {
    let Some(file) = crate::commands::profile::pick_file(app).await else { return Ok(None) };
    read(move || patch::preview(&repo_path, &file)).await.map(Some)
}

/// Reads what a copied patch would do.
#[tauri::command]
pub async fn paste_patch(repo_path: String, text: String) -> Result<patch::PatchPreview, String> {
    read(move || patch::preview(&repo_path, &patch::pasted(&text)?)).await
}

/// A commit as a patch, to copy it.
#[tauri::command]
pub async fn patch_text(repo_path: String, oid: String) -> Result<String, String> {
    read(move || String::from_utf8(history::format_patch(&repo_path, &oid)?).map_err(|_| "PATCH_BYTES: ".to_string()))
        .await
}

/// The branches that were left over what `branch` was before it was written again.
#[tauri::command]
pub async fn branches_above(repo_path: String, branch: String) -> Result<Vec<stack::Follower>, String> {
    read(move || stack::above(&repo_path, &branch)).await
}

/// The address as it is written, credentials included: only for whoever is about to change it.
#[tauri::command]
pub async fn get_remote_url(repo_path: String, name: String) -> Result<String, String> {
    read(move || {
        let found = remotes::list_remotes(&repo_path)?.into_iter().find(|r| r.name == name);
        found.map(|r| r.url).ok_or_else(|| "NO_REMOTE: ".to_string())
    })
    .await
}

async fn web_url(
    repo_path: String,
    remote: String,
    oid: Option<String>,
    branch: Option<String>,
) -> Result<Option<String>, String> {
    read(move || {
        let found = remotes::list_remotes(&repo_path)?.into_iter().find(|r| r.name == remote);
        Ok(found.and_then(|r| inspect::web_url(&r.url, oid.as_deref(), branch.as_deref())))
    })
    .await
}
