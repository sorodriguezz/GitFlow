//! What the windows share: the database, the log of what was done, the watchers and the automatic
//! fetch. And the two ways a command runs — [`read`] and [`write`] — so that each says only what it does.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::activity::Activity;
use crate::db::Db;
use crate::remote::{RemoteEvent, Sink};
use crate::watcher::Watchers;

pub struct Services {
    pub db: Db,
    pub activity: Activity,
    pub watchers: Watchers,
    /// Searches under way, by the id the window gave each.
    pub searches: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// The repositories open in a window, for the automatic fetch.
    open: Mutex<HashMap<String, Timer>>,
    pub offline: AtomicBool,
    /// This version is making way for the next: nothing new is started.
    leaving: AtomicBool,
    /// The windows with something started that closing would lose.
    held: Mutex<HashSet<String>>,
}

#[derive(Default)]
struct Timer {
    windows: HashSet<String>,
    last: Option<Instant>,
    failures: u32,
    running: bool,
    /// The last failure told, so the same one is not told every five minutes.
    told: Option<String>,
}

/// A line of git's progress, tied to the operation it is of.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    id: u64,
    repo_path: String,
    op: String,
    line: String,
    phase: Option<String>,
    percent: Option<u8>,
}

impl Services {
    pub fn new(app: &AppHandle, db: Db) -> Self {
        let (a, w) = (app.clone(), app.clone());
        Services {
            db,
            activity: Activity::new(Arc::new(move |entry| {
                let _ = a.emit("activity", entry);
            })),
            watchers: Watchers::new(Arc::new(move |change| {
                let _ = w.emit("repo:changed", change);
            })),
            searches: Mutex::default(),
            open: Mutex::default(),
            offline: AtomicBool::new(false),
            leaving: AtomicBool::new(false),
            held: Mutex::default(),
        }
    }

    pub fn opened(&self, repo_path: &str, window: &str) {
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        open.entry(repo_path.to_string()).or_default().windows.insert(window.to_string());
    }

    pub fn closed(&self, repo_path: Option<&str>, window: &str) {
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        open.retain(|path, timer| {
            if repo_path.is_none_or(|p| p == path) {
                timer.windows.remove(window);
            }
            !timer.windows.is_empty()
        });
    }

    pub fn hold(&self, window: &str, unfinished: bool) {
        let mut held = self.held.lock().unwrap_or_else(|p| p.into_inner());
        if unfinished {
            held.insert(window.to_string());
        } else {
            held.remove(window);
        }
    }

    /// Stops anything new from starting, if the app can be closed now without cutting anything short.
    pub fn leave(&self, lose: bool) -> Result<(), String> {
        if !lose && !self.held.lock().unwrap_or_else(|p| p.into_inner()).is_empty() {
            return Err("UPDATE_UNFINISHED: ".into());
        }
        // Said before looking: whoever starts writes it down first and looks at this after, so one of
        // the two always sees the other.
        self.leaving.store(true, Ordering::SeqCst);
        if self.activity.busy() {
            self.stay();
            return Err("UPDATE_BUSY: ".into());
        }
        Ok(())
    }

    pub fn stay(&self) {
        self.leaving.store(false, Ordering::SeqCst);
    }

    /// For what is about to start, once it is in the log.
    pub fn staying(&self) -> Result<(), String> {
        if self.leaving.load(Ordering::SeqCst) {
            return Err("UPDATE_LEAVING: ".into());
        }
        Ok(())
    }

    /// The repositories whose turn has come: trusted, asked for, and not failing over and over.
    fn due(&self) -> Vec<String> {
        const AT_ONCE: usize = 2;
        if self.offline.load(Ordering::Relaxed) || self.leaving.load(Ordering::SeqCst) {
            return vec![];
        }
        let default: u64 = self.db.setting("autofetch").and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        let mut running = open.values().filter(|t| t.running).count();
        let mut due = Vec::new();
        for (path, timer) in open.iter_mut() {
            if running >= AT_ONCE {
                break;
            }
            let own = self.db.prefs(path).ok().and_then(|p| p.get("autofetch").and_then(|v| v.as_u64()));
            let minutes = own.unwrap_or(default);
            if minutes == 0 || timer.running || !crate::trust::is_trusted(std::path::Path::new(path)) {
                continue;
            }
            let wait = Duration::from_secs(minutes * 60) * 2u32.pow(timer.failures.min(4));
            // Opening a repository is not a reason to go to the network at once.
            let since = *timer.last.get_or_insert_with(Instant::now);
            if since.elapsed() >= wait {
                timer.running = true;
                running += 1;
                due.push(path.clone());
            }
        }
        due
    }

    fn fetched(&self, repo_path: &str, error: Option<&str>) -> bool {
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        let Some(timer) = open.get_mut(repo_path) else { return false };
        timer.running = false;
        timer.last = Some(Instant::now());
        timer.failures = if error.is_some() { timer.failures + 1 } else { 0 };
        let kind = error.map(|e| e.lines().next().unwrap_or(e).to_string());
        let new = kind.is_some() && kind != timer.told;
        timer.told = kind;
        new
    }
}

/// The clock of the automatic fetch. It brings commits and moves remote branches; nothing else follows
/// from it: no pull, no rebase, no push.
pub fn start_autofetch(app: AppHandle) {
    let _ = std::thread::Builder::new().name("autofetch".into()).spawn(move || loop {
        std::thread::sleep(Duration::from_secs(20));
        for path in app.state::<Services>().due() {
            let app = app.clone();
            std::thread::spawn(move || {
                let services = app.state::<Services>();
                let entry = services.activity.start(&path, "fetch", None, true);
                let options = crate::remote::FetchOptions { automatic: true, ..Default::default() };
                let result = crate::remote::fetch(&crate::remote::silent(), &path, &options);
                let error = services.activity.finish(entry, result.as_ref().err().map(String::as_str));
                if services.fetched(&path, error.as_deref()) {
                    let _ = app.emit("autofetch:failed", serde_json::json!({ "repoPath": path, "error": error }));
                }
            });
        }
    });
}

/// What an operation keeps others from doing meanwhile. See `git::write_lock`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Lock {
    /// Git's own locks are enough: a fetch or a push, which may last minutes.
    None,
    Index,
    All,
}

/// Runs a reading off the window's thread.
pub async fn read<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?.map_err(|e| crate::redact::scrub(&e))
}

/// Runs a change: only in a trusted repository, one at a time where they would collide, written down
/// in the log, and with git's progress told to the windows.
pub async fn write<T: Send + 'static>(
    app: AppHandle,
    repo_path: String,
    op: &'static str,
    detail: Option<String>,
    lock: Lock,
    f: impl FnOnce(&str, &Sink) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::trust::require(&repo_path)?;
        let services = app.state::<Services>();
        let entry = services.activity.start(&repo_path, op, detail, false);
        let sink: Sink = {
            let (app, id, repo_path) = (app.clone(), entry.id, repo_path.clone());
            Arc::new(move |event| {
                if let RemoteEvent::Progress(p) = event {
                    let of = Progress {
                        id,
                        repo_path: repo_path.clone(),
                        op: op.into(),
                        line: p.line,
                        phase: p.phase,
                        percent: p.percent,
                    };
                    let _ = app.emit("git:progress", of);
                }
            })
        };
        let result = services.staying().and_then(|_| {
            let _all = (lock == Lock::All).then(|| crate::git::write_lock(&repo_path));
            let _own = (lock == Lock::Index).then(|| crate::git::index_lock(&repo_path));
            f(&repo_path, &sink)
        });
        match result {
            Ok(value) => {
                services.activity.finish(entry, None);
                Ok(value)
            }
            Err(error) => Err(services.activity.finish(entry, Some(&error)).unwrap_or(error)),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
