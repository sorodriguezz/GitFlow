//! The git CLI: everything libgit2 cannot do, or does without honouring the user's own setup.
//!
//! libgit2 is in-process and cannot prompt, but it is a reimplementation: it knows nothing of hooks,
//! commit signing, filter programs (Git LFS), bisect, the rebase sequencer, or the user's ssh and
//! credential helpers. All of that is the system's git, run from here and nowhere else.
//!
//! No run has a terminal, and anything that waits for one waits forever. So: no stdin,
//! `GIT_TERMINAL_PROMPT=0`, an editor that accepts what git prepared, a deadline, and a way to stop
//! it ([`cancel`]) that takes down what it started too.

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// A bound on a hook that hung, not an estimate of one that works: a `pre-commit` that type-checks
/// and tests a real project takes minutes.
pub const LOCAL_TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    Exited(Option<i32>),
    TimedOut,
    Cancelled,
}

/// What a finished run printed, and whether it succeeded.
#[derive(Debug, Clone)]
pub struct Output {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
    /// The run was killed at its deadline rather than finishing.
    pub timed_out: bool,
    pub cancelled: bool,
    pub code: Option<i32>,
    /// `stdout` as it came: a patch or a file is not necessarily UTF-8.
    pub bytes: Vec<u8>,
}

impl Output {
    /// Everything the run printed, stderr first: a hook explains itself there and dumps whatever it
    /// was running on stdout.
    pub fn combined(&self) -> String {
        [self.stderr.trim_end(), self.stdout.trim_end()]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub fn detail(&self) -> String {
        let text = if self.stderr.trim().is_empty() { &self.stdout } else { &self.stderr };
        text.trim().to_string()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pipe {
    Out,
    Err,
}

pub struct Run<'a> {
    pub cwd: Option<&'a Path>,
    /// Whose operation this is, for [`cancel`]. `None` cannot be cancelled.
    pub repo: Option<&'a str>,
    pub op: &'a str,
    pub args: &'a [&'a str],
    pub env: &'a [(&'a str, &'a str)],
    pub timeout: Duration,
    /// A file for it to read, in place of nothing.
    pub input: Option<&'a Path>,
    /// Each line, or redraw of a progress meter, as it arrives.
    pub on_line: Option<Arc<dyn Fn(Pipe, &str) + Send + Sync>>,
}

pub fn execute(run: Run) -> Result<(Ended, Output), String> {
    let git = crate::gitexe::path()?;
    let input = match run.input {
        Some(file) => Stdio::from(std::fs::File::open(file).map_err(|e| e.to_string())?),
        None => Stdio::null(),
    };
    let mut cmd = crate::proc::command(&git);
    cmd.args(run.args)
        .env("PATH", crate::gitexe::path_var())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        // Messages are recognised by their text (`remote::classify_failure`), so they are asked for in
        // the language they are recognised in.
        .env("LC_MESSAGES", "C")
        .env("LANGUAGE", "C")
        .stdin(input)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // A variable of whoever launched the app must not redirect every repository it opens.
    for var in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_COMMON_DIR",
        "GIT_OBJECT_DIRECTORY",
        "GIT_NAMESPACE",
        "LC_ALL",
    ] {
        cmd.env_remove(var);
    }
    if let Some(cwd) = run.cwd {
        cmd.current_dir(cwd);
    }
    for (key, value) in run.env {
        cmd.env(key, value);
    }

    // Registered before the process exists, so a Cancel pressed while it starts is not lost.
    let live = run.repo.map(|repo| register(repo, run.op));
    let mut child = cmd.spawn().map_err(|e| format!("could not run git: {e}"))?;
    let out = drain(child.stdout.take(), Pipe::Out, run.on_line.clone());
    let err = drain(child.stderr.take(), Pipe::Err, run.on_line.clone());

    let deadline = Instant::now() + run.timeout;
    let mut nap = Duration::from_millis(1);
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ended::Exited(status.code()),
            Ok(None) => {}
            Err(e) => return Err(e.to_string()),
        }
        if live.as_ref().is_some_and(|l| l.cancel.load(Ordering::Relaxed)) {
            crate::proc::stop_tree(&mut child, Duration::from_secs(2));
            break Ended::Cancelled;
        }
        if Instant::now() >= deadline {
            crate::proc::stop_tree(&mut child, Duration::from_secs(2));
            break Ended::TimedOut;
        }
        std::thread::sleep(nap);
        nap = (nap * 2).min(Duration::from_millis(15));
    };
    drop(live);

    // The pipes close once the group is gone. Bounded anyway: a daemon a hook left behind can keep
    // one open for ever, and it must not keep the window waiting with it.
    let bytes = out.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    let stderr = err.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    Ok((
        ended,
        Output {
            success: ended == Ended::Exited(Some(0)),
            stdout: String::from_utf8_lossy(&bytes).into_owned(),
            stderr: String::from_utf8_lossy(&stderr).into_owned(),
            timed_out: ended == Ended::TimedOut,
            cancelled: ended == Ended::Cancelled,
            code: if let Ended::Exited(code) = ended { code } else { None },
            bytes,
        },
    ))
}

/// Reads a pipe on a thread of its own — a hook that prints more than a pipe holds would otherwise
/// block on its write while this waits for it to exit. A meter redraws itself with a bare `\r`, so
/// that ends a line too.
fn drain(
    pipe: Option<impl Read + Send + 'static>,
    which: Pipe,
    on_line: Option<Arc<dyn Fn(Pipe, &str) + Send + Sync>>,
) -> std::sync::mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut all = Vec::new();
        let mut line = Vec::new();
        let mut buf = [0u8; 8192];
        if let Some(mut pipe) = pipe {
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                all.extend_from_slice(&buf[..n]);
                let Some(on_line) = &on_line else { continue };
                for &byte in &buf[..n] {
                    if byte != b'\n' && byte != b'\r' {
                        line.push(byte);
                    } else if !line.is_empty() {
                        on_line(which, &String::from_utf8_lossy(&line));
                        line.clear();
                    }
                }
            }
        }
        if let Some(on_line) = on_line.filter(|_| !line.is_empty()) {
            on_line(which, &String::from_utf8_lossy(&line));
        }
        let _ = tx.send(all);
    });
    rx
}

/// Runs `git <args>` in `cwd` and waits for it. `Err` only when git could not be started: one that ran
/// and failed is an `Ok` with `success: false`, for the caller to read in its own terms.
pub fn run(cwd: &Path, args: &[&str], env: &[(&str, &str)], timeout: Duration) -> Result<Output, String> {
    execute(Run { cwd: Some(cwd), repo: None, op: "", args, env, timeout, input: None, on_line: None })
        .map(|(_, out)| out)
}

/// [`run`] in a repository, which the user must trust: git runs what the repository is configured to.
pub fn run_in(repo_path: &str, args: &[&str], env: &[(&str, &str)]) -> Result<Output, String> {
    here(repo_path, args, env, None)
}

/// [`run_in`], reading a file.
pub fn run_with(repo_path: &str, args: &[&str], input: &Path) -> Result<Output, String> {
    here(repo_path, args, &[], Some(input))
}

fn here(repo_path: &str, args: &[&str], env: &[(&str, &str)], input: Option<&Path>) -> Result<Output, String> {
    crate::trust::require(repo_path)?;
    execute(Run {
        cwd: Some(Path::new(repo_path)),
        repo: Some(repo_path),
        op: args.iter().find(|a| !a.starts_with('-') && !a.contains('=')).unwrap_or(&"git"),
        args,
        env,
        timeout: LOCAL_TIMEOUT,
        input,
        on_line: None,
    })
    .map(|(_, out)| out)
}

/// [`run_in`] where only success matters.
pub fn check(repo_path: &str, args: &[&str]) -> Result<Output, String> {
    let out = run_in(repo_path, args, &[])?;
    if out.cancelled {
        return Err(crate::remote::cancelled_message(args.first().copied().unwrap_or("git")));
    }
    if out.success {
        Ok(out)
    } else {
        Err(out.detail())
    }
}

/// A revision or name that git would read as an option. Everything of the user's that git takes
/// before a `--` goes through here.
pub fn not_an_option(text: &str) -> Result<&str, String> {
    let text = text.trim();
    if text.is_empty() || text.starts_with('-') || text.contains(['\0', '\n', '\r']) {
        return Err(format!("INVALID_NAME: {text}"));
    }
    Ok(text)
}

// ---------- what is running, and stopping it ----------

struct Live {
    repo: String,
    op: String,
    cancel: Arc<AtomicBool>,
}

fn lives() -> &'static Mutex<HashMap<u64, Live>> {
    static LIVES: OnceLock<Mutex<HashMap<u64, Live>>> = OnceLock::new();
    LIVES.get_or_init(Default::default)
}

struct Registered {
    id: u64,
    cancel: Arc<AtomicBool>,
}

impl Drop for Registered {
    fn drop(&mut self) {
        lives().lock().unwrap_or_else(|p| p.into_inner()).remove(&self.id);
    }
}

/// Trailing separators do not make another repository.
fn norm(path: &str) -> String {
    let trimmed = path.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        path.to_string()
    } else {
        trimmed.to_string()
    }
}

fn register(repo: &str, op: &str) -> Registered {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let cancel = Arc::new(AtomicBool::new(false));
    lives()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(id, Live { repo: norm(repo), op: op.to_string(), cancel: cancel.clone() });
    Registered { id, cancel }
}

/// Stops every git GitFlow is running for `repo` — and only those — answering their names.
pub fn cancel(repo: &str) -> Vec<String> {
    let key = norm(repo);
    lives()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .values()
        .filter(|live| live.repo == key)
        .map(|live| {
            live.cancel.store(true, Ordering::Relaxed);
            live.op.clone()
        })
        .collect()
}

/// Stops everything still running and gives it the time to leave the repository in order. Called when
/// the app closes.
pub fn cancel_all() {
    let running = || {
        let lives = lives().lock().unwrap_or_else(|p| p.into_inner());
        lives.values().for_each(|live| live.cancel.store(true, Ordering::Relaxed));
        !lives.is_empty()
    };
    let until = Instant::now() + Duration::from_secs(3);
    while running() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(30));
    }
}

/// Whether `git lfs` answers. A repository can say `filter=lfs` on a machine without it, and then git
/// stages the raw file. Asked again until it is there, so installing it does not need a restart.
pub fn lfs_available() -> bool {
    static AVAILABLE: AtomicBool = AtomicBool::new(false);
    static ASKED: Mutex<Option<Instant>> = Mutex::new(None);
    if AVAILABLE.load(Ordering::Relaxed) {
        return true;
    }
    let mut asked = ASKED.lock().unwrap_or_else(|p| p.into_inner());
    if asked.is_some_and(|at| at.elapsed() < Duration::from_secs(60)) {
        return AVAILABLE.load(Ordering::Relaxed);
    }
    let found =
        run(&std::env::temp_dir(), &["lfs", "version"], &[], Duration::from_secs(10)).is_ok_and(|out| out.success);
    AVAILABLE.store(found, Ordering::Relaxed);
    *asked = Some(Instant::now());
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_successful_run_reports_its_output() {
        let out = run(&std::env::temp_dir(), &["--version"], &[], Duration::from_secs(30)).unwrap();
        assert!(out.success);
        assert!(out.stdout.starts_with("git version"), "{:?}", out.stdout);
        assert!(!out.timed_out);
    }

    #[test]
    fn a_failing_run_is_ok_with_success_false() {
        let dir = tempfile::tempdir().unwrap();
        let out = run(dir.path(), &["rev-parse", "HEAD"], &[], Duration::from_secs(30)).unwrap();
        assert!(!out.success);
        assert!(!out.detail().is_empty());
    }

    #[test]
    fn combined_puts_stderr_first_and_skips_empty_parts() {
        let out = |stdout: &str, stderr: &str| Output {
            success: false,
            stdout: stdout.into(),
            stderr: stderr.into(),
            timed_out: false,
            cancelled: false,
            code: Some(1),
            bytes: vec![],
        };
        assert_eq!(out("ran 3 checks\n", "lint failed\n").combined(), "lint failed\nran 3 checks");
        assert_eq!(out("", "only this\n").combined(), "only this");
        assert_eq!(out("", "only this\n").detail(), "only this");
    }

    #[test]
    fn an_option_is_not_a_name() {
        assert!(not_an_option("--upload-pack=x").is_err());
        assert!(not_an_option("a\nb").is_err());
        assert_eq!(not_an_option(" feature/pagos ").unwrap(), "feature/pagos");
    }

    /// A run that is cancelled stops at once, with what it started, and another repository's goes on.
    #[cfg(unix)]
    #[test]
    fn cancel_stops_only_that_repository() {
        let slow = |repo: &'static str| {
            std::thread::spawn(move || {
                let at = Instant::now();
                let run = Run {
                    cwd: None,
                    repo: Some(repo),
                    op: "slow",
                    args: &["-c", "alias.nap=!sleep 3", "nap"],
                    env: &[],
                    timeout: Duration::from_secs(20),
                    input: None,
                    on_line: None,
                };
                (execute(run).unwrap().0, at.elapsed())
            })
        };
        let (a, b) = (slow("/x/a"), slow("/x/b/"));
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(cancel("/x/a/"), vec!["slow".to_string()]);
        let (ended, took) = a.join().unwrap();
        assert_eq!(ended, Ended::Cancelled);
        assert!(took < Duration::from_millis(2500), "{took:?}");
        assert_eq!(b.join().unwrap().0, Ended::Exited(Some(0)));
    }
}
