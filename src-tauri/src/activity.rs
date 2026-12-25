//! What GitFlow did to each repository, to read when something went wrong.
//!
//! The last few hundred entries are kept in memory and the file keeps up to two megabytes. What is
//! written has been through [`crate::redact`]: the log is what people paste in a report.

use std::collections::VecDeque;
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;

const KEPT: usize = 500;
const FILE: u64 = 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: u64,
    pub time: i64,
    pub repo_path: String,
    /// `commit`, `fetch`, `merge`…
    pub op: String,
    /// What it was about: a branch, a remote, a file.
    pub detail: Option<String>,
    /// `running`, `done`, `failed`, `cancelled`.
    pub status: String,
    /// The error, with its prefix; what git said comes after it.
    pub error: Option<String>,
    pub ms: u64,
    /// The timer started it, not a person.
    pub automatic: bool,
}

type Listener = Arc<dyn Fn(&Entry) + Send + Sync>;

pub struct Activity {
    entries: Mutex<VecDeque<Entry>>,
    next: AtomicU64,
    listener: Listener,
}

impl Activity {
    pub fn new(listener: Listener) -> Self {
        Activity { entries: Mutex::default(), next: AtomicU64::new(1), listener }
    }

    pub fn start(&self, repo_path: &str, op: &str, detail: Option<String>, automatic: bool) -> Entry {
        let entry = Entry {
            id: self.next.fetch_add(1, Ordering::Relaxed),
            time: chrono::Utc::now().timestamp_millis(),
            repo_path: repo_path.to_string(),
            op: op.to_string(),
            detail: detail.map(|d| crate::redact::scrub(&d)),
            status: "running".into(),
            error: None,
            ms: 0,
            automatic,
        };
        self.keep(&entry);
        entry
    }

    /// Closes an entry. The error comes back scrubbed, which is how the caller should pass it on.
    pub fn finish(&self, mut entry: Entry, error: Option<&str>) -> Option<String> {
        entry.ms = (chrono::Utc::now().timestamp_millis() - entry.time).max(0) as u64;
        let error = error.map(crate::redact::scrub);
        entry.status = match &error {
            None => "done",
            Some(e) if e.contains(": cancelled") => "cancelled",
            Some(_) => "failed",
        }
        .into();
        entry.error = error.clone();
        self.keep(&entry);
        write(&entry);
        error
    }

    fn keep(&self, entry: &Entry) {
        {
            let mut entries = self.entries.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(known) = entries.iter_mut().rev().find(|e| e.id == entry.id) {
                *known = entry.clone();
            } else {
                if entries.len() == KEPT {
                    entries.pop_front();
                }
                entries.push_back(entry.clone());
            }
        }
        (self.listener)(entry);
    }

    /// Whether something somebody asked for is still being done.
    pub fn busy(&self) -> bool {
        let entries = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        entries.iter().any(|e| e.status == "running" && !e.automatic)
    }

    /// Newest first.
    pub fn list(&self, repo_path: Option<&str>) -> Vec<Entry> {
        let entries = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        entries.iter().rev().filter(|e| repo_path.is_none_or(|p| p == e.repo_path)).cloned().collect()
    }

    pub fn clear(&self) {
        self.entries.lock().unwrap_or_else(|p| p.into_inner()).retain(|e| e.status == "running");
    }
}

fn write(entry: &Entry) {
    if cfg!(test) {
        return;
    }
    static FILE_LOCK: Mutex<()> = Mutex::new(());
    let _held = FILE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let dir = crate::paths::private_dir(crate::paths::data_dir().join("logs"));
    let file = dir.join("activity.log");
    if file.metadata().is_ok_and(|m| m.len() > FILE) {
        let _ = std::fs::rename(&file, dir.join("activity.1.log"));
    }
    let when = chrono::DateTime::from_timestamp_millis(entry.time).map(|t| t.to_rfc3339()).unwrap_or_default();
    let tell =
        |text: &Option<String>| text.as_deref().map(|t| format!(" {}", t.replace('\n', " | "))).unwrap_or_default();
    let line = format!(
        "{when} {} {} {}ms {}{}{}\n",
        entry.status,
        entry.op,
        entry.ms,
        entry.repo_path,
        tell(&entry.detail),
        tell(&entry.error)
    );
    if let Ok(mut out) = std::fs::OpenOptions::new().create(true).append(true).open(&file) {
        let _ = out.write_all(line.as_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_entry_is_told_twice_kept_once_and_never_with_a_password() {
        let told = Arc::new(AtomicU64::new(0));
        let count = told.clone();
        let log = Activity::new(Arc::new(move |_| {
            count.fetch_add(1, Ordering::Relaxed);
        }));
        let entry = log.start("/r", "fetch", Some("https://ana:hunter2x@h.example/a".into()), false);
        let error = log.finish(entry, Some("GIT_REMOTE: auth\nfatal: https://ana:hunter2x@h.example/a")).unwrap();
        let kept = log.list(Some("/r"));
        assert_eq!((kept.len(), told.load(Ordering::Relaxed), kept[0].status.as_str()), (1, 2, "failed"));
        assert!(!log.busy());
        assert!(!error.contains("hunter2x") && !format!("{kept:?}").contains("hunter2x"));
        let (own, timer) = (log.start("/r", "push", None, false), log.start("/r", "fetch", None, true));
        assert!(log.busy());
        log.finish(own, None);
        assert!(!log.busy(), "the automatic fetch keeps nobody waiting");
        log.finish(timer, None);
        for _ in 0..600 {
            log.finish(log.start("/r", "stage", None, false), None);
        }
        assert_eq!(log.list(None).len(), KEPT);
    }
}
