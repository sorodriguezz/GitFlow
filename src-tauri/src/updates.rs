//! New versions of the app, from the releases of its repository.
//!
//! What is downloaded is only installed if it carries the signature of whoever publishes the app, over
//! that very version: the public half of the key is in `tauri.conf.json`. Nothing about the user is sent.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Error, Update, Updater, UpdaterExt};

use crate::services::Services;

/// The one that was found, with its package once it is here, until it is installed or another check says
/// otherwise.
#[derive(Default)]
pub struct Found(Mutex<Option<(Update, Option<Vec<u8>>)>>);

/// Another place to look in, and the key of what is there: `<address> <public key>`. Only for the tests.
fn elsewhere() -> Option<(tauri::Url, String)> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let both = std::env::var("GITFLOW_UPDATES").ok()?;
    let (address, key) = both.split_once(' ')?;
    Some((address.parse().ok()?, key.to_string()))
}

/// Whether this build replaces itself: not one that somebody is working on, and not on Linux, where no
/// release is published and the package manager is who installs.
pub fn enabled() -> bool {
    elsewhere().is_some() || !(cfg!(any(debug_assertions, feature = "test-bridge")) || cfg!(target_os = "linux"))
}

fn updater(app: &AppHandle) -> Result<Updater, Error> {
    let builder = app.updater_builder().timeout(Duration::from_secs(30));
    let builder = match elsewhere() {
        Some((address, key)) => builder.endpoints(vec![address])?.pubkey(key),
        None => builder,
    };
    // On Windows the installer takes over and this process ends there and then.
    builder.on_before_exit(crate::git::cli::cancel_all).build()
}

/// What it was, with the marker the window knows it by.
fn why(error: Error) -> String {
    match error {
        Error::ReleaseNotFound | Error::TargetNotFound(_) | Error::TargetsNotFound(_) => "UPDATE_UNPUBLISHED: ".into(),
        Error::Reqwest(_) | Error::Network(_) => "UPDATE_UNREACHABLE: ".into(),
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => "UPDATE_UNSIGNED: ".into(),
        other => format!("UPDATE_FAILED: {}", crate::redact::scrub(&other.to_string())),
    }
}

/// The version that could be installed, if there is one newer than this.
#[tauri::command]
pub async fn update_check(app: AppHandle, found: State<'_, Found>) -> Result<Option<String>, String> {
    if !enabled() {
        return Ok(None);
    }
    let update = updater(&app).map_err(why)?.check().await.map_err(why)?;
    let version = update.as_ref().map(|update| update.version.clone());
    let mut kept = found.0.lock().map_err(|e| e.to_string())?;
    // The same one again, and already downloaded: that still serves.
    let here = kept.as_ref().is_some_and(|(kept, bytes)| bytes.is_some() && Some(&kept.version) == version.as_ref());
    if !here {
        *kept = update.map(|update| (update, None));
    }
    Ok(version)
}

#[derive(Clone, Serialize)]
struct Progress {
    done: u64,
    total: Option<u64>,
}

/// Downloads the one that was found. Installing it is another step: work goes on in the meantime.
#[tauri::command]
pub async fn update_download(app: AppHandle, found: State<'_, Found>) -> Result<(), String> {
    let kept =
        found.0.lock().map_err(|e| e.to_string())?.as_ref().map(|(update, bytes)| (update.clone(), bytes.is_some()));
    let (update, here) = kept.ok_or("UPDATE_UNPUBLISHED: ")?;
    if here {
        return Ok(());
    }
    let mut done = 0;
    let mut told = 0;
    let bytes = update
        .download(
            |chunk, total| {
                done += chunk as u64;
                // A hundred times is plenty.
                if done - told >= total.unwrap_or(10_000_000) / 100 {
                    told = done;
                    let _ = app.emit("update:progress", Progress { done, total });
                }
            },
            || {},
        )
        .await
        .map_err(why)?;
    *found.0.lock().map_err(|e| e.to_string())? = Some((update, Some(bytes)));
    Ok(())
}

/// Puts the downloaded one in the place of this one and opens it. It only comes back if it could not:
/// `UPDATE_BUSY` while something is being done to a repository, `UPDATE_UNFINISHED` when a window has
/// something that closing would lose, unless `lose` says that it may be.
#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    services: State<'_, Services>,
    found: State<'_, Found>,
    lose: bool,
) -> Result<(), String> {
    let kept = found.0.lock().map_err(|e| e.to_string())?.clone();
    let Some((update, Some(bytes))) = kept else { return Err("UPDATE_UNPUBLISHED: ".into()) };
    services.leave(lose)?;
    // It moves files, and on some systems asks for a password: not on the thread of the answers.
    let installed = tauri::async_runtime::spawn_blocking(move || update.install(bytes)).await;
    if let Err(error) = installed.map_err(|e| e.to_string()).and_then(|done| done.map_err(why)) {
        services.stay();
        return Err(error);
    }
    app.restart()
}

/// A window says whether it has something started that closing it would lose.
#[tauri::command]
pub fn hold_open(services: State<Services>, window: tauri::WebviewWindow, unfinished: bool) {
    services.hold(window.label(), unfinished);
}
