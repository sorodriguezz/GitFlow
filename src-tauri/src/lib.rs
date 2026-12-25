//! GitFlow: a visual Git client. The engine (`git`, `remote`) knows nothing of windows; `commands` is
//! what the windows can ask of it.

pub mod activity;
mod commands;
pub mod db;
pub mod git;
pub mod gitexe;
mod menu;
pub mod paths;
pub mod proc;
pub mod redact;
pub mod remote;
pub mod repo_identity;
pub mod secret_scan;
mod self_check;
mod services;
#[cfg(feature = "test-bridge")]
mod test_bridge;
pub mod tools;
pub mod trust;
mod updates;
pub mod watcher;
mod web_chrome;
mod windows;

use tauri::{Emitter, Manager};

fn prepare(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Before any repository is opened: see `git/no_mmap.rs`.
    git::no_mmap::install();
    git::leave_system_config_out();
    let file = paths::database();
    let db = db::Db::open(&file).inspect_err(|error| {
        use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
        app.dialog()
            .message(format!("{error}\n\n{}", file.display()))
            .title("GitFlow")
            .kind(MessageDialogKind::Error)
            .blocking_show();
    })?;
    trust::load(db.trusted()?);
    git::lock_rules::set_rules(git::lock_rules::resolve_stored(db.setting(git::lock_rules::SETTING_KEY).as_deref()));
    if let Some(path) = db.setting("git_path") {
        // One that was uninstalled since is not a reason not to start: the app looks for another.
        let _ = gitexe::choose(Some(&path));
    }
    let language = db.setting("language");
    app.manage(services::Services::new(app.handle(), db));
    menu::install(app.handle(), language.as_deref())?;
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        paths::clean_scratch(std::time::Duration::from_secs(30 * 86_400));
        git::recovery::clean();
        handle.state::<services::Services>().db.clean();
    });
    services::start_autofetch(app.handle().clone());

    let window = windows::main(app.handle())?;
    // Driven by the desktop suite, it stays out of the way of whoever is at the machine.
    #[cfg(feature = "test-bridge")]
    test_bridge::start(app, &window);
    #[cfg(not(feature = "test-bridge"))]
    window.show()?;
    Ok(())
}

pub fn run() {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|arg| arg == "--self-check") {
        std::process::exit(self_check::run(std::path::Path::new(&args.next().unwrap_or_default())));
    }
    let builder = tauri::Builder::default();
    // First: a second launch raises this window instead of opening the same database twice. A
    // disposable profile is meant to run beside the real one, so it does not take part.
    let builder = if paths::profile_dir().is_none() {
        builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
    } else {
        builder
    };
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Found::default())
        .setup(prepare)
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let services = window.state::<services::Services>();
                services.closed(None, window.label());
                services.watchers.release(window.label());
                services.hold(window.label(), false);
            }
        })
        .on_menu_event(|app, event| {
            // For the window in front, not for all of them.
            let id = event.id().0.as_str();
            let front = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false));
            let _ = match front {
                Some(window) => app.emit_to(window.label(), "menu:action", id),
                None => app.emit_to("main", "menu:action", id),
            };
        })
        .invoke_handler(tauri::generate_handler![
            commands::view::get_snapshot,
            commands::view::get_repo_status,
            commands::view::list_commits_page,
            commands::view::locate_commit,
            commands::view::search_commits,
            commands::view::cancel_search,
            commands::view::list_unpushed_commits,
            commands::view::get_commit,
            commands::view::verify_signature,
            commands::view::list_changes,
            commands::view::get_file_diff,
            commands::view::compare_refs,
            commands::view::file_at_revision,
            commands::view::git_file_side,
            commands::view::get_file_blame,
            commands::view::file_history,
            commands::view::line_history,
            commands::view::commit_template,
            commands::view::branch_unmerged_count,
            commands::view::head_commit_message,
            commands::view::rebase_plan,
            commands::view::rebase_preview,
            commands::view::rebase_scope,
            commands::view::get_conflict_detail,
            commands::view::get_conflict_merge_text,
            commands::view::list_reflog,
            commands::view::list_backups,
            commands::view::get_repo_features,
            commands::view::get_effective_identity,
            commands::view::scan_staged_secrets,
            commands::view::preview_discard,
            commands::view::list_recovery,
            commands::view::read_recovery,
            commands::view::preview_ignore,
            commands::view::summarize_repos,
            commands::view::open_on_web,
            commands::view::get_remote_url,
            commands::view::open_pull_request,
            commands::view::forecast_conflicts,
            commands::view::list_tidy_branches,
            commands::view::list_files_at,
            commands::view::pick_patch,
            commands::view::paste_patch,
            commands::view::patch_text,
            commands::view::branches_above,
            commands::local::stage_files,
            commands::local::unstage_files,
            commands::local::stage_all,
            commands::local::unstage_all,
            commands::local::discard_changes,
            commands::local::apply_hunk,
            commands::local::apply_lines,
            commands::local::restore_recovery,
            commands::local::forget_recovery,
            commands::local::add_ignore_rule,
            commands::local::commit,
            commands::local::reset_to_commit,
            commands::local::apply_commits,
            commands::local::rebase_interactive,
            commands::local::rebase_onto,
            commands::local::merge_branch,
            commands::local::step_operation,
            commands::local::resolve_conflict,
            commands::local::undo_last_operation,
            commands::local::redo_last_operation,
            commands::local::restore_reflog_entry,
            commands::local::create_branch,
            commands::local::delete_branch,
            commands::local::rename_branch,
            commands::local::set_upstream,
            commands::local::set_branch_locked,
            commands::local::checkout_local_branch,
            commands::local::checkout_detached,
            commands::local::checkout_remote_tracking,
            commands::local::create_tag,
            commands::local::delete_tag,
            commands::local::stash_save,
            commands::local::stash_bring,
            commands::local::stash_drop,
            commands::local::rename_stash,
            commands::local::add_remote,
            commands::local::set_remote_url,
            commands::local::rename_remote,
            commands::local::remove_remote,
            commands::local::add_worktree,
            commands::local::remove_worktree,
            commands::local::prune_worktrees,
            commands::local::bisect,
            commands::local::git_lfs_track,
            commands::local::save_patch,
            commands::local::stash_part,
            commands::local::save_file_at,
            commands::local::restore_files_at,
            commands::local::apply_patch,
            commands::local::commit_patch,
            commands::local::restack,
            commands::local::unstack,
            commands::local::set_up_flow,
            commands::network::git_clone,
            commands::network::git_fetch,
            commands::network::git_fetch_branch,
            commands::network::git_pull,
            commands::network::git_pull_branch,
            commands::network::get_push_target,
            commands::network::git_push_branch,
            commands::network::plan_force_push,
            commands::network::git_push_force_with_lease,
            commands::network::verify_push,
            commands::network::git_push_tag,
            commands::network::git_push_all_tags,
            commands::network::git_delete_remote_tag,
            commands::network::git_delete_remote_branch,
            commands::network::git_submodule_update,
            commands::network::git_lfs_pull,
            commands::network::git_cancel,
            commands::profile::load_profile,
            commands::profile::set_setting,
            commands::profile::set_lock_rules,
            commands::profile::create_workspace,
            commands::profile::update_workspace,
            commands::profile::delete_workspace,
            commands::profile::reorder,
            commands::profile::add_repo,
            commands::profile::update_repo,
            commands::profile::forget_repo,
            commands::profile::open_repo,
            commands::profile::close_repo,
            commands::profile::start_watching,
            commands::profile::stop_watching,
            commands::profile::init_repository,
            commands::profile::trust_repo,
            commands::profile::distrust_repo,
            commands::profile::scan_folder,
            commands::profile::default_clone_dir,
            commands::profile::join_path,
            commands::profile::pick_folder,
            commands::profile::pick_file,
            commands::profile::reveal_path,
            commands::profile::open_file,
            commands::profile::list_tools,
            commands::profile::open_in_tool,
            commands::profile::open_window,
            commands::profile::get_repo_prefs,
            commands::profile::set_repo_pref,
            commands::profile::get_draft,
            commands::profile::set_draft,
            commands::profile::list_messages,
            commands::profile::get_git_identity,
            commands::profile::set_git_identity,
            commands::profile::set_repo_git_identity,
            commands::profile::app_info,
            commands::profile::choose_git,
            commands::profile::set_online,
            commands::profile::list_activity,
            commands::profile::clear_activity,
            commands::profile::preview_codeflow,
            commands::profile::import_codeflow,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            updates::hold_open,
            menu::set_menu_language,
            web_chrome::paste_into_page,
        ])
        .build(tauri::generate_context!())
        .expect("GitFlow could not start");
    app.run(|_, event| {
        if let tauri::RunEvent::Exit = event {
            // Nothing of git's outlives the app that started it.
            git::cli::cancel_all();
        }
    });
}

#[cfg(test)]
mod tests {
    /// The capability file is the list of what a window may call. A command that is in one of the two
    /// and not in the other is a button that does nothing, or a door nobody uses.
    #[test]
    fn every_command_is_allowed_and_nothing_else_is() {
        let source = include_str!("lib.rs");
        let list = source.split("generate_handler![").nth(1).unwrap().split(']').next().unwrap();
        let mut own: Vec<String> = list
            .split(',')
            .filter_map(|c| c.trim().rsplit("::").next())
            .filter(|c| !c.is_empty())
            .map(|c| format!("allow-{}", c.replace('_', "-")))
            .collect();
        let file: serde_json::Value = serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        let mut allowed: Vec<String> = file["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p.as_str())
            .filter(|p| p.starts_with("allow-"))
            .map(str::to_string)
            .collect();
        own.sort();
        allowed.sort();
        assert_eq!(own, allowed);
    }
}
