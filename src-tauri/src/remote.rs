//! Everything that talks to a remote, through the system's git, so the user's ssh keys, credential
//! manager and configuration are used as they are. GitFlow never holds a credential.
//!
//! None of these runs has a terminal, and anything that waits on one waits for ever: an HTTPS prompt,
//! ssh asking about a host it has never seen, a passphrase with no agent. So prompts are off, ssh runs
//! in batch mode (which forbids asking, not agents), and every run has a deadline. What comes back is
//! classified ([`classify_failure`]), so the window can say which of those it was and what to do.
//! Neither TLS nor host key checking is ever relaxed.

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::git::cli::{self, not_an_option, Ended, Pipe, Run};
use crate::git::merge::{OperationKind, OPERATION_CONFLICTS_PREFIX};

/// The end of one run, for the activity log and the status bar.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDoneEvent {
    pub repo_path: String,
    pub operation: String,
    pub success: bool,
    pub message: String,
}

/// Marks a failure [`classify_failure`] recognised. The code follows the prefix up to the first
/// newline (`auth_required`, `network`, …); git's own text follows that, for anyone who wants it.
pub const REMOTE_FAILURE_PREFIX: &str = "GIT_REMOTE: ";

/// Marks a pull git refused because the branches diverged and nothing says how to reconcile them
/// (git ≥ 2.33 asks instead of merging). The UI answers with a choice: merge, rebase or
/// fast-forward only.
pub const PULL_DIVERGED_PREFIX: &str = "PULL_DIVERGED: ";

/// Marks a push the remote rejected as not a fast-forward — the branch was rewritten (an amend) or
/// the remote has commits this one does not. The UI offers a force push *with lease* from here.
pub const PUSH_REJECTED_PREFIX: &str = "PUSH_REJECTED: ";

/// Why a remote operation failed, when it is one of the failures with a sentence of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteFailure {
    /// HTTPS wanted a username and password and nothing could supply them: no credential helper,
    /// or one with nothing stored for this host.
    AuthRequired,
    /// Credentials were offered and refused.
    AuthFailed,
    /// Who you are is known, and it is not enough: no permission on this repository.
    Forbidden,
    /// The server has a rule against writing this branch directly.
    Protected,
    /// The server's certificate could not be verified.
    Certificate,
    /// SSH found no key the server accepts — which is also what a passphrase-protected key looks
    /// like when no agent holds it, since batch mode cannot ask for the passphrase.
    SshKey,
    /// SSH does not know the host's key (or it changed), and will not trust it without asking.
    HostKey,
    /// The host could not be reached at all.
    Network,
    /// The server answered and has no such repository — or will not admit to it.
    RepoNotFound,
    /// Our own deadline ran out — see [`timeout_for`].
    Timeout,
    /// A force push *with lease* refused because the remote moved since this clone last looked.
    StaleLease,
    /// This git is older than `--force-if-includes` (2.30), which a safe force push needs.
    GitTooOld,
    /// The user pressed Cancel. Not a failure: the UI says nothing.
    Cancelled,
    /// A push was cut short after it had started sending: the server may or may not have taken it.
    PushUnverified,
}

impl RemoteFailure {
    pub fn code(self) -> &'static str {
        match self {
            RemoteFailure::AuthRequired => "auth_required",
            RemoteFailure::AuthFailed => "auth_failed",
            RemoteFailure::Forbidden => "forbidden",
            RemoteFailure::Protected => "protected_branch",
            RemoteFailure::Certificate => "certificate",
            RemoteFailure::SshKey => "ssh_key",
            RemoteFailure::HostKey => "host_key",
            RemoteFailure::Network => "network",
            RemoteFailure::RepoNotFound => "repo_not_found",
            RemoteFailure::Timeout => "timeout",
            RemoteFailure::StaleLease => "stale_lease",
            RemoteFailure::GitTooOld => "git_too_old",
            RemoteFailure::Cancelled => "cancelled",
            RemoteFailure::PushUnverified => "push_unverified",
        }
    }
}

/// Recognises the common ways a remote operation fails, from git's (and ssh's, and curl's) output.
///
/// Order matters where the texts overlap: an ssh failure also says "Could not read from remote
/// repository … make sure … the repository exists", so the ssh causes are checked before "not
/// found", and that generic line is never matched on its own.
pub fn classify_failure(output: &str) -> Option<RemoteFailure> {
    let o = output.to_lowercase();
    let has = |needle: &str| o.contains(needle);

    if has("unknown option") && has("force-if-includes") {
        return Some(RemoteFailure::GitTooOld);
    }
    if has("(stale info)") || has("remote ref updated since checkout") {
        return Some(RemoteFailure::StaleLease);
    }
    // Said by the server, so it is checked before the generic rejections it comes with.
    if has("protected branch")
        || has("gh006")
        || has("gh013")
        || has("not allowed to push code to protected")
        || has("tf402455")
        || has("pushes to this branch are not permitted")
    {
        return Some(RemoteFailure::Protected);
    }
    if has("host key verification failed")
        || has("remote host identification has changed")
        || has("no matching host key type")
    {
        return Some(RemoteFailure::HostKey);
    }
    if has("permission denied (publickey")
        || has("permission denied (password")
        || has("too many authentication failures")
    {
        return Some(RemoteFailure::SshKey);
    }
    if has("terminal prompts disabled") || has("could not read username") || has("could not read password") {
        return Some(RemoteFailure::AuthRequired);
    }
    if has("authentication failed")
        || has("invalid username or password")
        || has("http basic: access denied")
        || has("the requested url returned error: 401")
    {
        return Some(RemoteFailure::AuthFailed);
    }
    if has("the requested url returned error: 403")
        || (has("permission to ") && has(" denied to "))
        || has("you are not allowed to push code to this project")
        || has("tf401027")
        || has("insufficient permission")
    {
        return Some(RemoteFailure::Forbidden);
    }
    if has("ssl certificate problem")
        || has("server certificate verification failed")
        || has("certificate verify failed")
    {
        return Some(RemoteFailure::Certificate);
    }
    if has("repository not found")
        || (has("repository '") && has("' not found"))
        || has("the requested url returned error: 404")
        || has("does not appear to be a git repository")
    {
        return Some(RemoteFailure::RepoNotFound);
    }
    if has("could not resolve host")
        || has("could not resolve hostname")
        || has("failed to connect to")
        || has("network is unreachable")
        || has("no route to host")
        || has("connection timed out")
        || has("operation timed out")
        || has("connection refused")
        || has("temporary failure in name resolution")
        || has("name or service not known")
        || has("nodename nor servname provided")
    {
        return Some(RemoteFailure::Network);
    }
    None
}

/// Whether a push that failed had already begun sending, so its outcome on the server is unknown.
fn cut_short(output: &str) -> bool {
    let o = output.to_lowercase();
    [
        "remote end hung up unexpectedly",
        "unexpected disconnect",
        "broken pipe",
        "connection reset",
        "early eof",
        "rpc failed",
    ]
    .iter()
    .any(|needle| o.contains(needle))
        && (o.contains("writing objects") || o.contains("total ") || o.contains("send-pack"))
}

/// A pull git would not do because the branches have diverged and nothing configured says whether
/// to merge or rebase — or because the configuration says "fast-forward only" and it cannot.
pub fn is_divergent_pull(output: &str) -> bool {
    let o = output.to_lowercase();
    o.contains("need to specify how to reconcile divergent branches")
        || o.contains("you have divergent branches")
        || o.contains("not possible to fast-forward")
}

/// A push the remote turned down because it is not a fast-forward. Deliberately *not* the lease
/// rejections (`stale info`, `remote ref updated since checkout`): those are the force push
/// refusing to overwrite work, and answering them with another force push would defeat it.
pub fn is_push_rejected(output: &str) -> bool {
    let o = output.to_lowercase();
    (o.contains("[rejected]") && (o.contains("(non-fast-forward)") || o.contains("(fetch first)")))
        || o.contains("updates were rejected because the tip of your current branch is behind")
        || o.contains("updates were rejected because the remote contains work")
}

/// A pull, rebase step or sequencer command that *started* and stopped on conflicts — which leaves
/// the repository mid-operation, for the conflicts banner rather than for an error toast. The kind
/// of operation it stopped in.
pub fn stopped_on_conflicts(output: &str) -> Option<&'static str> {
    let o = output.to_lowercase();
    if o.contains("git rebase --continue") || (o.contains("could not apply") && o.contains("rebase")) {
        return Some(OperationKind::Rebase.as_str());
    }
    if o.contains("git cherry-pick --continue") || (o.contains("could not apply") && o.contains("cherry-pick")) {
        return Some(OperationKind::CherryPick.as_str());
    }
    if o.contains("git revert --continue") || o.contains("could not revert") {
        return Some(OperationKind::Revert.as_str());
    }
    if o.contains("automatic merge failed") {
        return Some(OperationKind::Merge.as_str());
    }
    None
}

/// The error a failed run reports: tagged when it is one of the cases the UI answers with a choice
/// or a specific sentence, git's own text otherwise.
///
/// `output` is everything the run printed, stdout and stderr both — a conflicted pull announces its
/// "Automatic merge failed" on stdout while stderr holds only the fetch's progress. `detail` is what
/// is shown when nothing more specific applies.
pub fn failure_message(op: &str, output: &str, detail: &str) -> String {
    let plain = format!("git {op} failed: {detail}");
    if op == "pull" && is_divergent_pull(output) {
        return format!("{PULL_DIVERGED_PREFIX}{plain}");
    }
    if op == "push" && is_push_rejected(output) {
        return format!("{PUSH_REJECTED_PREFIX}{plain}");
    }
    if let Some(kind) = stopped_on_conflicts(output) {
        return format!("{OPERATION_CONFLICTS_PREFIX}{kind}");
    }
    let failure =
        classify_failure(output).or((op == "push" && cut_short(output)).then_some(RemoteFailure::PushUnverified));
    match failure {
        Some(failure) => format!("{REMOTE_FAILURE_PREFIX}{}\n{plain}", failure.code()),
        None => plain,
    }
}

/// How long a run may take before it is killed.
///
/// Five minutes is far past any fetch, pull or push that is merely slow, and short enough that a
/// hung one gives the buttons back within the same sitting. A clone moves the whole history, so it
/// gets an hour. This is a bound on the pathological case, not an estimate.
pub fn timeout_for(op: &str) -> Duration {
    match op {
        // A submodule update can be a clone too — of every submodule at once, recursively.
        "clone" | "submodule" => Duration::from_secs(60 * 60),
        _ => Duration::from_secs(5 * 60),
    }
}

/// What batch mode adds to ssh: no prompt of any kind (host key, passphrase, password), and a
/// deadline on the TCP connect itself.
const SSH_BATCH_OPTIONS: &str = "-o BatchMode=yes -o ConnectTimeout=30";

/// The program of a command line: the first word, or the first quoted run when the path has spaces
/// in it (`"C:\Program Files\Git\usr\bin\ssh.exe" -i key`).
fn first_word(command: &str) -> Option<&str> {
    let command = command.trim_start();
    if let Some(rest) = command.strip_prefix('"') {
        return rest.split('"').next();
    }
    if let Some(rest) = command.strip_prefix('\'') {
        return rest.split('\'').next();
    }
    command.split_whitespace().next()
}

/// The `GIT_SSH_COMMAND` to run with, or `None` to leave ssh exactly as the user has it.
///
/// `configured` is the user's own command — `GIT_SSH_COMMAND`, else `core.sshCommand` — and it is
/// kept, with the batch options appended, when it runs OpenSSH: a `-i ~/.ssh/work` in it is how
/// somebody picks the key for this host, and replacing it would break exactly the setups that are
/// configured with care. Options go after theirs because ssh takes the *first* value it sees for
/// each, so an explicit choice of their own still wins. Anything that is not OpenSSH (plink, a
/// wrapper script) takes other arguments and is left alone, as is `GIT_SSH`, which names a program
/// git runs without a shell.
pub fn ssh_command(configured: Option<&str>, git_ssh_set: bool) -> Option<String> {
    match configured.map(str::trim).filter(|c| !c.is_empty()) {
        None if git_ssh_set => None,
        None => Some(format!("ssh {SSH_BATCH_OPTIONS}")),
        Some(command) => {
            let program = first_word(command)?;
            let base = program.rsplit(['/', '\\']).next().unwrap_or(program).to_lowercase();
            (base == "ssh" || base == "ssh.exe").then(|| format!("{command} {SSH_BATCH_OPTIONS}"))
        }
    }
}

/// `core.sshCommand` from the repository's config (which includes the global one), or from the
/// global config alone for a clone, which has no repository yet.
fn configured_ssh_command(cwd: Option<&str>) -> Option<String> {
    let config = match cwd.and_then(|dir| git2::Repository::open(dir).ok()) {
        Some(repo) => repo.config().ok()?,
        None => git2::Config::open_default().ok()?,
    };
    config.get_string("core.sshCommand").ok()
}

/// The environment every run gets — see the module note.
pub(crate) fn network_env(cwd: Option<&str>) -> Vec<(&'static str, String)> {
    let mut env = vec![("GIT_TERMINAL_PROMPT", "0".to_string())];
    let configured =
        std::env::var("GIT_SSH_COMMAND").ok().filter(|v| !v.trim().is_empty()).or_else(|| configured_ssh_command(cwd));
    if let Some(command) = ssh_command(configured.as_deref(), std::env::var_os("GIT_SSH").is_some()) {
        env.push(("GIT_SSH_COMMAND", command));
    }
    env
}

/// Where a run's events go: the window in the app, a collector in tests.
pub type Sink = Arc<dyn Fn(RemoteEvent) + Send + Sync>;

#[derive(Debug, Clone)]
pub enum RemoteEvent {
    Progress(RemoteProgressEvent),
    Done(GitDoneEvent),
}

pub fn silent() -> Sink {
    Arc::new(|_| {})
}

/// The subcommands that print their progress meters only when stderr is a terminal — which a pipe
/// never is — unless told `--progress`.
fn wants_progress_flag(args: &[&str]) -> bool {
    matches!(args.first().copied(), Some("fetch" | "pull" | "push" | "clone")) && !args.contains(&"--progress")
}

/// Runs a git that may use the network. `cwd` is the repository, or `None` for a clone, whose `key` is
/// then the folder it is being made in.
fn run(
    sink: &Sink,
    op: &str,
    key: &str,
    cwd: Option<&str>,
    args: &[&str],
    extra_env: &[(&str, &str)],
) -> Result<(), String> {
    if let Some(repo) = cwd {
        crate::trust::require(repo)?;
    }
    let mut full: Vec<&str> = args.to_vec();
    if wants_progress_flag(args) {
        full.insert(1, "--progress");
    }
    let network = network_env(cwd);
    let env: Vec<(&str, &str)> =
        network.iter().map(|(k, v)| (*k, v.as_str())).chain(extra_env.iter().copied()).collect();

    let story = Arc::new(Mutex::new((Vec::<String>::new(), Vec::<String>::new())));
    let on_line = {
        let (sink, story) = (sink.clone(), story.clone());
        let (repo_path, operation) = (key.to_string(), op.to_string());
        let throttle = Mutex::new(Throttle::new(PROGRESS_INTERVAL));
        move |pipe: Pipe, line: &str| {
            let shown = crate::redact::scrub(line);
            let meter = (pipe == Pipe::Err).then(|| parse_progress(&shown)).flatten();
            let percent = meter.as_ref().and_then(|m| m.percent);
            // Meters are not part of the story of a failure.
            if meter.is_none() {
                let mut story = story.lock().unwrap_or_else(|p| p.into_inner());
                if pipe == Pipe::Err {
                    story.0.push(shown.clone())
                } else {
                    story.1.push(shown.clone())
                }
            }
            let due = throttle
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .allow(std::time::Instant::now(), percent == Some(100) || meter.is_none());
            if due {
                sink(RemoteEvent::Progress(RemoteProgressEvent {
                    repo_path: repo_path.clone(),
                    operation: operation.clone(),
                    line: shown,
                    phase: meter.map(|m| m.phase),
                    percent,
                }));
            }
        }
    };

    let limit = timeout_for(op);
    let (ended, out) = cli::execute(Run {
        cwd: cwd.map(Path::new),
        repo: Some(key),
        op,
        args: &full,
        env: &env,
        timeout: limit,
        input: None,
        on_line: Some(Arc::new(on_line)),
    })?;
    let sending = op == "push" && out.stderr.to_lowercase().contains("writing objects");
    let (stderr, stdout) = std::mem::take(&mut *story.lock().unwrap_or_else(|p| p.into_inner()));
    let detail = match (stderr.is_empty(), stdout.is_empty()) {
        (false, _) => stderr.join("\n"),
        (true, false) => stdout.join("\n"),
        _ => format!("git {op} exited with {}", out.code.map_or("a signal".into(), |c| c.to_string())),
    };
    let result = match ended {
        Ended::Exited(Some(0)) => Ok(()),
        // Stopped while sending: neither "it was published" nor "it was not" can be said.
        Ended::Cancelled | Ended::TimedOut if sending => {
            Err(format!("{REMOTE_FAILURE_PREFIX}{}\ngit push was interrupted", RemoteFailure::PushUnverified.code()))
        }
        Ended::Cancelled => Err(cancelled_message(op)),
        Ended::TimedOut => Err(format!(
            "{REMOTE_FAILURE_PREFIX}{}\ngit {op} stopped after {} minutes with no answer",
            RemoteFailure::Timeout.code(),
            limit.as_secs() / 60
        )),
        Ended::Exited(_) => {
            let all = format!(
                "{}\n{}\n{}",
                stderr.join("\n"),
                stdout.join("\n"),
                if sending { "writing objects" } else { "" }
            );
            Err(failure_message(op, &all, &detail))
        }
    };
    sink(RemoteEvent::Done(GitDoneEvent {
        repo_path: key.to_string(),
        operation: op.to_string(),
        success: result.is_ok(),
        message: result.as_ref().err().cloned().unwrap_or_else(|| "ok".to_string()),
    }));
    result
}

/// What a run the user stopped resolves with: tagged like every classified failure, so a stop is told
/// from a failure without reading git's text.
pub fn cancelled_message(op: &str) -> String {
    format!("{REMOTE_FAILURE_PREFIX}{}\ngit {op} cancelled", RemoteFailure::Cancelled.code())
}

/// One redraw of git's progress, or one line of its text, from a running fetch, pull or push.
/// camelCase, as the TS side reads it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteProgressEvent {
    pub repo_path: String,
    /// `"fetch"`, `"pull"`, `"push"` — the same names `git:done` carries.
    pub operation: String,
    /// Credentials in a URL are already masked (`redact::scrub`).
    pub line: String,
    /// `"Receiving objects"`, `"Resolving deltas"`… for a progress meter; `None` for other text.
    pub phase: Option<String>,
    /// 0–100 when the meter has one (`Enumerating objects: 5, done.` does not).
    pub percent: Option<u8>,
}

/// At most five events a second reach the webview; see [`Throttle`].
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);

/// Rate limit for the progress stream. A fetch of a large repository redraws its meter hundreds of
/// times a second, and every event is a trip across the IPC boundary.
struct Throttle {
    interval: Duration,
    last: Option<std::time::Instant>,
}

impl Throttle {
    fn new(interval: Duration) -> Self {
        Self { interval, last: None }
    }

    /// Whether an event at `now` may go out. `force` (a meter reaching 100%) always may, so the
    /// bar is never left at 97% by the redraw that fell inside the window.
    fn allow(&mut self, now: std::time::Instant, force: bool) -> bool {
        let due = self.last.is_none_or(|last| now.duration_since(last) >= self.interval);
        if due || force {
            self.last = Some(now);
            return true;
        }
        false
    }
}

struct Meter {
    phase: String,
    percent: Option<u8>,
}

/// git's progress meters: `Receiving objects:  45% (45/100), 1.2 MiB | 2.3 MiB/s`,
/// `remote: Counting objects: 100% (5/5), done.`, `Enumerating objects: 5, done.`. Matched by the
/// phase names git prints rather than by shape, so an ordinary `remote:` message is not mistaken
/// for one.
fn parse_progress(line: &str) -> Option<Meter> {
    const PHASES: [&str; 11] = [
        "enumerating objects",
        "counting objects",
        "compressing objects",
        "receiving objects",
        "writing objects",
        "resolving deltas",
        "unpacking objects",
        "updating files",
        "checking out files",
        "finding sources",
        "analyzing objects",
    ];
    let text = line.trim();
    let text = text.strip_prefix("remote:").map(str::trim_start).unwrap_or(text);
    let (phase, rest) = text.split_once(':')?;
    if !PHASES.contains(&phase.trim().to_lowercase().as_str()) {
        return None;
    }
    let percent = rest.find('%').and_then(|at| {
        let digits: String =
            rest[..at].chars().rev().take_while(char::is_ascii_digit).collect::<Vec<_>>().into_iter().rev().collect();
        digits.parse::<u8>().ok().filter(|p| *p <= 100)
    });
    Some(Meter { phase: phase.trim().to_string(), percent })
}

/// Whether `url` is something git should be given as an address: not an option, not one of the
/// transports that run a program (`ext::`, `fd::`).
pub fn check_url(url: &str) -> Result<&str, String> {
    let url = not_an_option(url)?;
    if url.split_once("::").is_some_and(|(helper, _)| helper.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')) {
        return Err(format!("INVALID_URL: {}", crate::redact::url(url)));
    }
    Ok(url)
}

/// Clones into `dest`, which must not exist or be empty. A clone that is stopped or fails leaves
/// nothing behind: git removes what it had written.
///
/// With `depth`, only the last commits of each branch come; the rest can be brought later with
/// [`FetchOptions::deepen`].
pub fn clone(sink: &Sink, url: &str, dest: &str, recursive: bool, depth: Option<u32>) -> Result<(), String> {
    let (url, dest) = (check_url(url)?, not_an_option(dest)?);
    let mut args = vec!["clone"];
    let deep = depth.map(|n| format!("--depth={}", n.max(1)));
    if let Some(deep) = &deep {
        args.extend([deep.as_str(), "--no-single-branch"]);
    }
    if recursive {
        args.push("--recurse-submodules");
    }
    args.extend(["--", url, dest]);
    run(sink, "clone", dest, None, &args, &[])
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FetchOptions {
    /// `None` is the repository's default remote.
    pub remote: Option<String>,
    pub all: bool,
    /// Forget the remote-tracking branches whose branch is gone from the server.
    pub prune: bool,
    /// Started by the timer: nothing extra is followed.
    pub automatic: bool,
    /// In a copy cut short: how many commits more to bring, or `0` for all there are.
    pub deepen: Option<u32>,
}

pub fn fetch(sink: &Sink, repo_path: &str, options: &FetchOptions) -> Result<(), String> {
    let mut args = vec!["fetch"];
    if options.prune {
        args.push("--prune");
    }
    if options.automatic {
        args.extend(["--no-recurse-submodules", "--no-auto-maintenance"]);
    }
    let deepen = options.deepen.map(|n| if n == 0 { "--unshallow".to_string() } else { format!("--deepen={n}") });
    if let Some(deepen) = &deepen {
        args.push(deepen);
    }
    let remote;
    if options.all {
        args.push("--all");
    } else {
        remote = crate::git::remote_refs::remote_or_default(repo_path, options.remote.clone())?;
        args.extend(["--", not_an_option(&remote)?]);
    }
    run(sink, "fetch", repo_path, Some(repo_path), &args, &[])
}

/// `git lfs pull`: the objects the checked-out files point at, in place of their pointers.
pub fn lfs_pull(sink: &Sink, repo_path: &str) -> Result<(), String> {
    if !crate::git::cli::lfs_available() {
        return Err("LFS_MISSING: ".into());
    }
    run(sink, "lfs", repo_path, Some(repo_path), &["lfs", "pull"], &[])
}

/// How a pull reconciles a branch that has diverged from its upstream — the three answers git ≥ 2.33
/// insists on before it will pull one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PullMode {
    Merge,
    Rebase,
    FfOnly,
}

/// The command line for a pull. `None` is a bare `git pull`, which follows whatever the user's
/// config says — including a choice remembered for this repository.
///
/// A merge is `--no-rebase --ff`, not just `--no-rebase`: `--ff` is what overrides a `pull.ff=only`
/// in the user's global config, which older gits would otherwise honour and refuse the merge the
/// user just asked for.
pub fn pull_args(mode: Option<PullMode>) -> Vec<&'static str> {
    match mode {
        None => vec!["pull"],
        Some(PullMode::Merge) => vec!["pull", "--no-rebase", "--ff"],
        Some(PullMode::Rebase) => vec!["pull", "--rebase"],
        Some(PullMode::FfOnly) => vec!["pull", "--ff-only"],
    }
}

/// The repository-level config that makes the choice stick — the same keys git's own hint
/// suggests (`git config pull.rebase false`…), so a plain `git pull` in a terminal remembers it
/// too. `None` removes the key.
pub fn pull_config(mode: PullMode) -> [(&'static str, Option<&'static str>); 2] {
    match mode {
        PullMode::Merge => [("pull.rebase", Some("false")), ("pull.ff", Some("true"))],
        PullMode::Rebase => [("pull.rebase", Some("true")), ("pull.ff", None)],
        PullMode::FfOnly => [("pull.rebase", Some("false")), ("pull.ff", Some("only"))],
    }
}

fn remember_pull_mode(repo_path: &str, mode: PullMode) -> Result<(), String> {
    let repo = crate::git::repo::open(repo_path)?;
    let mut config =
        repo.config().and_then(|c| c.open_level(git2::ConfigLevel::Local)).map_err(|e| e.message().to_string())?;
    for (key, value) in pull_config(mode) {
        match value {
            Some(value) => config.set_str(key, value).map_err(|e| e.message().to_string())?,
            None => {
                if let Err(e) = config.remove(key) {
                    if e.code() != git2::ErrorCode::NotFound {
                        return Err(e.message().to_string());
                    }
                }
            }
        }
    }
    Ok(())
}

/// The pull of the checked-out branch. `None` follows the user's configuration; a mode answers
/// [`PULL_DIVERGED_PREFIX`], and `remember` writes it to the repository's configuration first.
pub fn pull(sink: &Sink, repo_path: &str, mode: Option<PullMode>, remember: bool) -> Result<(), String> {
    crate::trust::require(repo_path)?;
    refuse_busy(repo_path)?;
    if let Some(mode) = mode.filter(|_| remember) {
        remember_pull_mode(repo_path, mode)?;
    }
    run(sink, "pull", repo_path, Some(repo_path), &pull_args(mode), &[])
}

fn refuse_busy(repo_path: &str) -> Result<(), String> {
    crate::git::merge::refuse_in_progress(&crate::git::repo::open(repo_path)?)
}

/// Brings one branch's remote-tracking ref up to date and nothing else.
pub fn fetch_branch(sink: &Sink, repo_path: &str, branch: &str) -> Result<(), String> {
    let (remote, merge_ref) = crate::git::branch::upstream_of(repo_path, branch)?;
    let short = merge_ref.strip_prefix("refs/heads/").unwrap_or(&merge_ref);
    let refspec = format!("+{merge_ref}:refs/remotes/{remote}/{short}");
    run(sink, "fetch", repo_path, Some(repo_path), &["fetch", "--", &remote, &refspec], &[])
}

/// Another worktree has this branch checked out. What follows is its folder.
pub const BRANCH_IN_WORKTREE_PREFIX: &str = "BRANCH_IN_WORKTREE: ";

/// Updates a branch from its upstream, checked out or not.
///
/// The checked-out one takes an ordinary pull. Any other is fast-forwarded in place by fetching into
/// its ref, with no `+`: git refuses anything that is not a fast-forward, so a branch nobody is
/// looking at is never rewritten. One that another worktree has checked out is refused by name: moving
/// it from here would leave that folder's files behind its own HEAD.
pub fn pull_branch(sink: &Sink, repo_path: &str, branch: &str) -> Result<(), String> {
    if crate::git::branch::is_head_branch(repo_path, branch)? {
        return pull(sink, repo_path, None, false);
    }
    if let Some(folder) = crate::git::worktree::holding(repo_path, branch)? {
        return Err(format!("{BRANCH_IN_WORKTREE_PREFIX}{folder}"));
    }
    let (remote, merge_ref) = crate::git::branch::upstream_of(repo_path, branch)?;
    let short = merge_ref.strip_prefix("refs/heads/").unwrap_or(&merge_ref);
    let into_branch = format!("{merge_ref}:refs/heads/{branch}");
    let into_tracking = format!("+{merge_ref}:refs/remotes/{remote}/{short}");
    run(sink, "pull", repo_path, Some(repo_path), &["fetch", "--", &remote, &into_branch, &into_tracking], &[])
}

/// Where a push of a branch would land, spelled out before it happens.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PushTarget {
    pub branch: String,
    pub remote: String,
    /// The push URL, without credentials.
    pub url: String,
    /// `refs/heads/…` on the server.
    pub remote_ref: String,
    pub has_upstream: bool,
    pub local_oid: String,
    /// The last known tip there; `None` when the server's branch has not been seen.
    pub known_oid: Option<String>,
    pub ahead: usize,
    pub behind: usize,
}

/// The remote a branch is pushed to, in git's own order: `branch.<name>.pushRemote`,
/// `remote.pushDefault`, the branch's upstream, and the repository's default remote.
pub fn push_target(repo_path: &str, branch: &str) -> Result<PushTarget, String> {
    let repo = crate::git::repo::open(repo_path)?;
    let local =
        repo.find_branch(branch, git2::BranchType::Local).map_err(|_| format!("no local branch named {branch}"))?;
    let local_oid = local.get().peel_to_commit().map_err(|e| e.message().to_string())?.id();
    let config = repo.config().map_err(|e| e.message().to_string())?;
    let upstream = crate::git::branch::upstream_of(repo_path, branch).ok();
    let remote = config
        .get_string(&format!("branch.{branch}.pushRemote"))
        .or_else(|_| config.get_string("remote.pushDefault"))
        .ok()
        .or_else(|| upstream.as_ref().map(|(remote, _)| remote.clone()));
    let remote = crate::git::remote_refs::remote_or_default(repo_path, remote)?;
    let remote_ref = match &upstream {
        Some((from, merge)) if *from == remote => merge.clone(),
        _ => format!("refs/heads/{branch}"),
    };
    let short = remote_ref.strip_prefix("refs/heads/").unwrap_or(&remote_ref);
    let known = repo.find_reference(&format!("refs/remotes/{remote}/{short}")).ok().and_then(|r| r.target());
    let (ahead, behind) = known.and_then(|k| repo.graph_ahead_behind(local_oid, k).ok()).unwrap_or((0, 0));
    let url = repo
        .find_remote(&remote)
        .ok()
        .and_then(|r| r.pushurl().ok().flatten().map(str::to_string).or_else(|| r.url().ok().map(str::to_string)))
        .unwrap_or_else(|| remote.clone());
    Ok(PushTarget {
        branch: branch.to_string(),
        url: crate::redact::url(&url),
        has_upstream: upstream.is_some(),
        local_oid: local_oid.to_string(),
        known_oid: known.map(|id| id.to_string()),
        remote,
        remote_ref,
        ahead,
        behind,
    })
}

/// Publishes a branch to where [`push_target`] says, and starts following it when it followed nothing.
pub fn push_branch(sink: &Sink, repo_path: &str, branch: &str, remote: Option<&str>) -> Result<(), String> {
    crate::git::branch::guard_branch_unlocked_at(repo_path, branch)?;
    let mut target = push_target(repo_path, branch)?;
    if let Some(remote) = remote.filter(|r| *r != target.remote) {
        target.remote = not_an_option(remote)?.to_string();
        target.remote_ref = format!("refs/heads/{branch}");
    }
    let refspec = format!("refs/heads/{branch}:{}", target.remote_ref);
    let mut args = vec!["push"];
    if !target.has_upstream {
        args.push("-u");
    }
    args.extend(["--", &target.remote, &refspec]);
    run(sink, "push", repo_path, Some(repo_path), &args, &[])
}

/// The forced publication names commits the user did not see: what was reviewed is not what is there.
pub const LEASE_UNREVIEWED_PREFIX: &str = "LEASE_UNREVIEWED: ";

/// What a rewritten branch would replace on the server, read from the server.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForcePlan {
    pub target: PushTarget,
    /// The server's tip now, not the last one fetched.
    pub remote_oid: String,
    /// Commits there that this branch does not have: what would stop being reachable.
    pub replaced: Vec<crate::git::graph::CommitInfo>,
    pub published: Vec<crate::git::graph::CommitInfo>,
}

/// Asks the server where the branch is, brings those commits here to be looked at, and lists both
/// sides. Writes nothing but the remote-tracking ref a fetch writes.
pub fn force_plan(sink: &Sink, repo_path: &str, branch: &str) -> Result<ForcePlan, String> {
    crate::git::branch::guard_branch_unlocked_at(repo_path, branch)?;
    let target = push_target(repo_path, branch)?;
    let short = target.remote_ref.strip_prefix("refs/heads/").unwrap_or(&target.remote_ref).to_string();
    let tracking = format!("refs/remotes/{}/{short}", target.remote);
    let refspec = format!("+{}:{tracking}", target.remote_ref);
    run(sink, "fetch", repo_path, Some(repo_path), &["fetch", "--no-tags", "--", &target.remote, &refspec], &[])?;
    let repo = crate::git::repo::open(repo_path)?;
    let remote_oid = repo
        .find_reference(&tracking)
        .ok()
        .and_then(|r| r.target())
        .ok_or_else(|| format!("{} has no {short}", target.remote))?;
    let local = git2::Oid::from_str(&target.local_oid).map_err(|e| e.message().to_string())?;
    let target = push_target(repo_path, branch)?;
    Ok(ForcePlan {
        replaced: crate::git::graph::between(&repo, local, remote_oid, FORCE_LIST)?,
        published: crate::git::graph::between(&repo, remote_oid, local, FORCE_LIST)?,
        remote_oid: remote_oid.to_string(),
        target,
    })
}

const FORCE_LIST: usize = 500;

/// The only forced push there is: an explicit lease on the exact commit that was reviewed.
///
/// `--force-with-lease=<ref>:<oid>` makes the server's ref move only from `<oid>`, whatever a
/// background fetch did to the tracking ref meanwhile. With an explicit value git does not apply
/// `--force-if-includes`, so the other half — that the user saw what they are replacing — is checked
/// here instead: `reviewed` must be exactly the commits that would be lost. The local side is frozen
/// too, by pushing the commit reviewed rather than whatever the branch holds by now.
pub fn force_push(
    sink: &Sink,
    repo_path: &str,
    branch: &str,
    local_oid: &str,
    remote_oid: &str,
    reviewed: &[String],
) -> Result<(), String> {
    crate::git::branch::guard_branch_unlocked_at(repo_path, branch)?;
    let target = push_target(repo_path, branch)?;
    let parse = |oid: &str| git2::Oid::from_str(oid).map_err(|e| e.message().to_string());
    let (local, remote) = (parse(local_oid)?, parse(remote_oid)?);
    if target.local_oid != local.to_string() {
        return Err(format!("{LEASE_UNREVIEWED_PREFIX}local"));
    }
    {
        let repo = crate::git::repo::open(repo_path)?;
        let replaced = crate::git::graph::between(&repo, local, remote, FORCE_LIST)?;
        let mut seen: Vec<&str> = reviewed.iter().map(String::as_str).collect();
        let mut lost: Vec<&str> = replaced.iter().map(|c| c.id.as_str()).collect();
        seen.sort_unstable();
        lost.sort_unstable();
        if seen != lost {
            return Err(format!("{LEASE_UNREVIEWED_PREFIX}remote"));
        }
    }
    let lease = format!("--force-with-lease={}:{remote}", target.remote_ref);
    let refspec = format!("{local}:{}", target.remote_ref);
    run(sink, "push", repo_path, Some(repo_path), &["push", &lease, "--", &target.remote, &refspec], &[])
}

/// Whether the server's branch is where this one is: the question after a push that was cut short.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushCheck {
    pub published: bool,
    pub remote_oid: Option<String>,
}

pub fn verify_push(repo_path: &str, branch: &str) -> Result<PushCheck, String> {
    let target = push_target(repo_path, branch)?;
    crate::trust::require(repo_path)?;
    let network = network_env(Some(repo_path));
    let env: Vec<(&str, &str)> = network.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let (_, out) = cli::execute(Run {
        cwd: Some(Path::new(repo_path)),
        repo: Some(repo_path),
        op: "ls-remote",
        args: &["ls-remote", "--", &target.remote, &target.remote_ref],
        env: &env,
        timeout: Duration::from_secs(60),
        input: None,
        on_line: None,
    })?;
    if !out.success {
        return Err(failure_message("ls-remote", &out.combined(), &crate::redact::scrub(&out.detail())));
    }
    let remote_oid = out.stdout.split_whitespace().next().map(str::to_string);
    Ok(PushCheck { published: remote_oid.as_deref() == Some(target.local_oid.as_str()), remote_oid })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SequencerAction {
    Continue,
    Abort,
    Skip,
}

/// The command that moves an operation git's own sequencer is running: a rebase, or a revert or
/// cherry-pick of several commits (see `git::merge::is_sequenced`).
pub fn sequencer_args(kind: OperationKind, action: SequencerAction) -> [&'static str; 2] {
    let command = match kind {
        OperationKind::Rebase => "rebase",
        OperationKind::Revert => "revert",
        OperationKind::CherryPick => "cherry-pick",
        OperationKind::Merge => "merge",
    };
    let flag = match action {
        SequencerAction::Continue => "--continue",
        SequencerAction::Abort => "--abort",
        SequencerAction::Skip => "--skip",
    };
    [command, flag]
}

pub fn sequencer(sink: &Sink, repo_path: &str, kind: OperationKind, action: SequencerAction) -> Result<(), String> {
    let args = sequencer_args(kind, action);
    run(sink, args[0], repo_path, Some(repo_path), &args, &[("GIT_EDITOR", "true")])
}

fn run_args(sink: &Sink, op: &str, repo_path: &str, args: Vec<String>) -> Result<(), String> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    run(sink, op, repo_path, Some(repo_path), &refs, &[])
}

/// Publishes one tag. `remote: None` is the repository's default remote.
pub fn push_tag(sink: &Sink, repo_path: &str, remote: Option<String>, tag: &str) -> Result<(), String> {
    let remote = crate::git::remote_refs::remote_or_default(repo_path, remote)?;
    run_args(sink, "push", repo_path, crate::git::remote_refs::push_tag_args(&remote, not_an_option(tag)?))
}

/// Publishes every tag the remote does not have yet. Tags only: nothing of GitFlow's own namespace.
pub fn push_all_tags(sink: &Sink, repo_path: &str, remote: Option<String>) -> Result<(), String> {
    let remote = crate::git::remote_refs::remote_or_default(repo_path, remote)?;
    run_args(sink, "push", repo_path, crate::git::remote_refs::push_all_tags_args(&remote))
}

/// Deletes a tag on the server. The local one is left alone.
pub fn delete_remote_tag(sink: &Sink, repo_path: &str, remote: &str, tag: &str) -> Result<(), String> {
    run_args(
        sink,
        "push",
        repo_path,
        crate::git::remote_refs::delete_remote_tag_args(not_an_option(remote)?, not_an_option(tag)?),
    )
}

/// Deletes a branch on the server, named as its remote-tracking ref. A locked name is refused, and so
/// is one that moved since it was looked at.
pub fn delete_remote_branch(
    sink: &Sink,
    repo_path: &str,
    remote_branch: &str,
    expected: Option<&str>,
) -> Result<(), String> {
    let (remote, branch) = crate::git::remote_refs::split_remote_branch_at(repo_path, remote_branch)?;
    crate::git::branch::guard_branch_unlocked_at(repo_path, &branch)?;
    let mut args = crate::git::remote_refs::delete_remote_branch_args(&remote, &branch);
    if let Some(oid) = expected {
        git2::Oid::from_str(oid).map_err(|e| e.message().to_string())?;
        args.insert(1, format!("--force-with-lease=refs/heads/{branch}:{oid}"));
    }
    run_args(sink, "push", repo_path, args)
}

/// `git submodule update --init [--recursive] [-- <path>]`, only ever because it was asked for.
pub fn submodule_update(sink: &Sink, repo_path: &str, path: Option<&str>, recursive: bool) -> Result<(), String> {
    run_args(sink, "submodule", repo_path, crate::git::submodule::update_args(path, recursive))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pull_spells_out_each_reconciliation() {
        assert_eq!(pull_args(None), vec!["pull"]);
        assert_eq!(pull_args(Some(PullMode::Merge)), vec!["pull", "--no-rebase", "--ff"]);
        assert_eq!(pull_args(Some(PullMode::Rebase)), vec!["pull", "--rebase"]);
        assert_eq!(pull_args(Some(PullMode::FfOnly)), vec!["pull", "--ff-only"]);
    }

    /// The remembered choice is the config git's own hint suggests, so a terminal pull follows it.
    #[test]
    fn remembering_writes_the_keys_git_reads() {
        assert_eq!(pull_config(PullMode::Merge), [("pull.rebase", Some("false")), ("pull.ff", Some("true"))]);
        assert_eq!(pull_config(PullMode::Rebase), [("pull.rebase", Some("true")), ("pull.ff", None)]);
        assert_eq!(pull_config(PullMode::FfOnly), [("pull.rebase", Some("false")), ("pull.ff", Some("only"))]);
    }

    #[test]
    fn remembering_a_mode_lands_in_the_repository_config() {
        let dir = std::env::temp_dir().join(format!("gf-remote-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        git2::Repository::init(&dir).unwrap();
        let path = dir.to_str().unwrap();

        remember_pull_mode(path, PullMode::FfOnly).unwrap();
        remember_pull_mode(path, PullMode::Rebase).unwrap();

        let config =
            git2::Repository::open(&dir).unwrap().config().unwrap().open_level(git2::ConfigLevel::Local).unwrap();
        assert_eq!(config.get_string("pull.rebase").unwrap(), "true");
        assert!(config.get_string("pull.ff").is_err(), "the earlier ff-only is cleared, not left to fight");

        std::fs::remove_dir_all(&dir).ok();
    }
    #[test]
    fn the_sequencer_runs_the_operations_own_subcommand() {
        assert_eq!(sequencer_args(OperationKind::Rebase, SequencerAction::Continue), ["rebase", "--continue"]);
        assert_eq!(sequencer_args(OperationKind::CherryPick, SequencerAction::Abort), ["cherry-pick", "--abort"]);
        assert_eq!(sequencer_args(OperationKind::Revert, SequencerAction::Continue), ["revert", "--continue"]);
    }

    #[test]
    fn ssh_runs_in_batch_mode_unless_the_user_chose_something_else() {
        // Nothing configured: plain ssh, in batch mode.
        assert_eq!(ssh_command(None, false).as_deref(), Some("ssh -o BatchMode=yes -o ConnectTimeout=30"));
        // Their own OpenSSH command keeps its key choice and gains the options.
        assert_eq!(
            ssh_command(Some("ssh -i ~/.ssh/work -o IdentitiesOnly=yes"), false).as_deref(),
            Some("ssh -i ~/.ssh/work -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=30"),
        );
        assert!(ssh_command(Some("/usr/bin/ssh"), false).is_some());
        assert!(ssh_command(Some("\"C:\\Program Files\\Git\\usr\\bin\\ssh.exe\" -i key"), false).is_some());
        // Anything else speaks other arguments and is left exactly as it is.
        assert_eq!(ssh_command(Some("plink -batch"), false), None);
        assert_eq!(ssh_command(Some("/opt/bin/my-ssh-wrapper.sh"), false), None);
        // `GIT_SSH` is a program git runs as-is; setting `GIT_SSH_COMMAND` would override it.
        assert_eq!(ssh_command(None, true), None);
        assert_eq!(ssh_command(Some("   "), true), None);
    }

    #[test]
    fn clone_gets_a_longer_deadline_than_the_rest() {
        assert_eq!(timeout_for("fetch"), Duration::from_secs(300));
        assert_eq!(timeout_for("push"), Duration::from_secs(300));
        assert!(timeout_for("clone") > timeout_for("pull"));
    }

    /// Real output, trimmed, for each failure that has a sentence of its own.
    #[test]
    fn common_failures_are_recognised() {
        let cases = [
            (
                "fatal: could not read Username for 'https://example.com': terminal prompts disabled",
                RemoteFailure::AuthRequired,
            ),
            ("remote: Invalid username or password.\nfatal: Authentication failed for 'https://example.com/o/r.git/'", RemoteFailure::AuthFailed),
            ("remote: HTTP Basic: Access denied", RemoteFailure::AuthFailed),
            ("fatal: unable to access 'https://example.com/o/r.git/': The requested URL returned error: 403", RemoteFailure::Forbidden),
            (
                "git@example.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.",
                RemoteFailure::SshKey,
            ),
            ("Host key verification failed.\nfatal: Could not read from remote repository.", RemoteFailure::HostKey),
            ("@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @", RemoteFailure::HostKey),
            ("fatal: unable to access 'https://example.com/o/r.git/': Could not resolve host: example.com", RemoteFailure::Network),
            ("ssh: Could not resolve hostname example.com: nodename nor servname provided, or not known", RemoteFailure::Network),
            ("fatal: unable to access 'https://example.com/': Failed to connect to example.com port 443 after 75004 ms: Couldn't connect to server", RemoteFailure::Network),
            ("ssh: connect to host example.com port 22: Operation timed out", RemoteFailure::Network),
            ("remote: Repository not found.\nfatal: repository 'https://example.com/o/r.git/' not found", RemoteFailure::RepoNotFound),
            ("ERROR: Repository not found.\nfatal: Could not read from remote repository.", RemoteFailure::RepoNotFound),
            (" ! [rejected]        main -> main (stale info)", RemoteFailure::StaleLease),
            (" ! [rejected]        main -> main (remote ref updated since checkout)", RemoteFailure::StaleLease),
            ("error: unknown option `force-if-includes'", RemoteFailure::GitTooOld),
            ("remote: error: GH006: Protected branch update failed for refs/heads/main.\n ! [remote rejected] main -> main (protected branch hook declined)", RemoteFailure::Protected),
            ("fatal: unable to access 'https://example.com/': SSL certificate problem: self-signed certificate", RemoteFailure::Certificate),
        ];
        for (output, expected) in cases {
            assert_eq!(classify_failure(output), Some(expected), "for: {output}");
        }
        assert_eq!(classify_failure("error: pathspec 'x' did not match any file(s) known to git"), None);
    }

    #[test]
    fn a_divergent_pull_and_a_rejected_push_are_tagged() {
        let diverged = "hint: You have divergent branches and need to specify how to reconcile them.\nfatal: Need to specify how to reconcile divergent branches.";
        assert!(failure_message("pull", diverged, diverged).starts_with(PULL_DIVERGED_PREFIX));
        let ff_only = "fatal: Not possible to fast-forward, aborting.";
        assert!(failure_message("pull", ff_only, ff_only).starts_with(PULL_DIVERGED_PREFIX));

        let rejected = " ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs to 'https://example.com/o/r.git'\nhint: Updates were rejected because the tip of your current branch is behind";
        assert!(failure_message("push", rejected, rejected).starts_with(PUSH_REJECTED_PREFIX));
        let fetch_first = " ! [rejected]        main -> main (fetch first)";
        assert!(failure_message("push", fetch_first, fetch_first).starts_with(PUSH_REJECTED_PREFIX));

        // A lease refusal is the force push protecting someone's work: it must never be answered
        // with another force push, so it is not a plain rejection.
        let stale = " ! [rejected]        main -> main (stale info)";
        assert!(!is_push_rejected(stale));
        assert!(failure_message("push", stale, stale).starts_with(&format!("{REMOTE_FAILURE_PREFIX}stale_lease")));
    }

    #[test]
    fn a_run_that_stopped_on_conflicts_is_an_operation_not_an_error() {
        let merge = "Auto-merging a.txt\nCONFLICT (content): Merge conflict in a.txt\nAutomatic merge failed; fix conflicts and then commit the result.";
        assert_eq!(failure_message("pull", merge, "From example.com"), format!("{OPERATION_CONFLICTS_PREFIX}merge"));
        let rebase = "error: could not apply 1234567... change\nhint: Resolve all conflicts manually, mark them as resolved with\nhint: \"git add/rm <conflicted_files>\", then run \"git rebase --continue\".";
        assert_eq!(failure_message("pull", rebase, rebase), format!("{OPERATION_CONFLICTS_PREFIX}rebase"));
    }

    #[test]
    fn a_classified_failure_keeps_gits_text_after_the_code() {
        let output = "fatal: could not read Username for 'https://example.com': terminal prompts disabled";
        let message = failure_message("fetch", output, output);
        let rest = message.strip_prefix(REMOTE_FAILURE_PREFIX).unwrap();
        let (code, detail) = rest.split_once('\n').unwrap();
        assert_eq!(code, "auth_required");
        assert!(detail.contains("terminal prompts disabled"));
        // Nothing recognised: the plain sentence, as before.
        assert_eq!(failure_message("fetch", "boom", "boom"), "git fetch failed: boom");
    }

    #[test]
    fn git_progress_meters_are_parsed_by_phase_and_percent() {
        let m = parse_progress("Receiving objects:  45% (45/100), 1.2 MiB | 2.3 MiB/s").unwrap();
        assert_eq!((m.phase.as_str(), m.percent), ("Receiving objects", Some(45)));
        let m = parse_progress("remote: Counting objects: 100% (5/5), done.").unwrap();
        assert_eq!((m.phase.as_str(), m.percent), ("Counting objects", Some(100)));
        let m = parse_progress("Enumerating objects: 5, done.").unwrap();
        assert_eq!((m.phase.as_str(), m.percent), ("Enumerating objects", None));
        assert!(parse_progress("remote: Resolving the thing is not a meter").is_none());
        assert!(parse_progress("fatal: could not read Username: terminal prompts disabled").is_none());
        assert!(parse_progress("From https://example.com/o/r").is_none());
    }

    #[test]
    fn progress_is_limited_to_about_five_events_a_second() {
        let mut throttle = Throttle::new(PROGRESS_INTERVAL);
        let t0 = std::time::Instant::now();
        assert!(throttle.allow(t0, false), "the first always goes");
        assert!(!throttle.allow(t0 + Duration::from_millis(50), false));
        assert!(!throttle.allow(t0 + Duration::from_millis(199), false));
        assert!(throttle.allow(t0 + Duration::from_millis(250), false));
        assert!(throttle.allow(t0 + Duration::from_millis(260), true), "100% is never swallowed");
    }
    /// A local bare remote whose `pre-receive` hook sleeps stands in for a slow server.
    #[cfg(unix)]
    fn slow_remote() -> (std::path::PathBuf, std::path::PathBuf) {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("gf-slow-{}", uuid::Uuid::new_v4()));
        let bare = root.join("remote.git");
        let work = root.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let git = |dir: &std::path::Path, args: &[&str]| {
            let out = std::process::Command::new("git")
                .args(["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"])
                .args(args)
                .current_dir(dir)
                .output()
                .unwrap();
            assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        };
        git(&root, &["init", "--bare", "remote.git"]);
        let hook = bare.join("hooks").join("pre-receive");
        std::fs::write(&hook, "#!/bin/sh\nsleep 30\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        git(&work, &["init"]);
        std::fs::write(work.join("a.txt"), "a").unwrap();
        git(&work, &["add", "."]);
        git(&work, &["commit", "-m", "one"]);
        git(&work, &["remote", "add", "origin", bare.to_str().unwrap()]);
        (root, work)
    }

    #[cfg(unix)]
    fn collector() -> (Sink, Arc<Mutex<Vec<String>>>, Arc<Mutex<Vec<Option<String>>>>) {
        let done = Arc::new(Mutex::new(Vec::new()));
        let phases = Arc::new(Mutex::new(Vec::new()));
        let (d, p) = (done.clone(), phases.clone());
        let sink: Sink = Arc::new(move |event| match event {
            RemoteEvent::Done(e) => d.lock().unwrap().push(e.message),
            RemoteEvent::Progress(e) => p.lock().unwrap().push(e.phase),
        });
        (sink, done, phases)
    }

    /// Cancel takes down the whole tree — git, receive-pack and the sleeping hook — at once. The push
    /// had already sent its objects, so nobody can say whether the server kept them.
    #[cfg(unix)]
    #[test]
    fn cancelling_a_slow_push_says_it_is_unverified() {
        let (root, work) = slow_remote();
        let repo = work.to_str().unwrap().to_string();
        let (sink, done, _) = collector();
        let canceller = {
            let repo = repo.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1200));
                cli::cancel(&repo)
            })
        };
        let started = std::time::Instant::now();
        let result = run(&sink, "push", &repo, Some(&repo), &["push", "origin", "HEAD:refs/heads/main"], &[]);
        assert_eq!(canceller.join().unwrap(), ["push"]);
        let err = result.unwrap_err();
        assert!(err.starts_with("GIT_REMOTE: push_unverified\n"), "{err}");
        assert!(started.elapsed() < Duration::from_secs(15), "did not wait for the hook: {:?}", started.elapsed());
        assert_eq!(done.lock().unwrap().len(), 1, "it is announced once");
        assert!(cli::cancel(&repo).is_empty(), "the run left the registry");
        assert!(!work.join(".git").join("index.lock").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    /// `--progress` is what makes git print its meters into a pipe at all.
    #[cfg(unix)]
    #[test]
    fn a_push_reports_progress_phases() {
        use std::os::unix::fs::PermissionsExt;
        let (root, work) = slow_remote();
        let hook = root.join("remote.git").join("hooks").join("pre-receive");
        std::fs::write(&hook, "#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (sink, _, phases) = collector();
        let repo = work.to_str().unwrap();
        run(&sink, "push", repo, Some(repo), &["push", "origin", "HEAD:refs/heads/main"], &[]).unwrap();
        assert!(phases.lock().unwrap().iter().any(Option::is_some), "no meter seen: {:?}", phases.lock().unwrap());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn an_address_that_runs_a_program_is_refused() {
        assert!(check_url("ext::sh -c id").is_err());
        assert!(check_url("--upload-pack=id").is_err());
        for good in [
            "https://example.com/a.git",
            "git@example.com:a/b.git",
            "ssh://git@[::1]/a.git",
            "/srv/a b.git",
            "C:\\repos\\a",
        ] {
            assert!(check_url(good).is_ok(), "{good}");
        }
    }

    #[test]
    fn a_push_cut_while_sending_is_unverified_and_one_that_never_connected_is_not() {
        let cut = "Writing objects: 40%\nfatal: the remote end hung up unexpectedly";
        assert!(failure_message("push", cut, cut).starts_with("GIT_REMOTE: push_unverified"));
        let never = "fatal: unable to access 'https://x/': Could not resolve host: x";
        assert!(failure_message("push", never, never).starts_with("GIT_REMOTE: network"));
    }

    #[test]
    fn a_clone_cut_short_can_be_completed() {
        let from = crate::git::testing::World::new();
        for n in 0..5 {
            from.commit("a.txt", &format!("{n}\n"), &format!("commit {n}"));
        }
        from.git(&["branch", "other", "HEAD~1"]);
        let place = tempfile::tempdir().unwrap();
        let dest = place.path().join("copy");
        let dest = dest.to_str().unwrap();
        // By its folder, git would copy it whole.
        let url = url::Url::from_file_path(from.path()).unwrap().to_string();
        // Two of each branch: the other one, a commit behind, brings a third that this one also has.
        clone(&silent(), &url, dest, false, Some(2)).unwrap();
        let count = || {
            let out = std::process::Command::new("git").args(["-C", dest, "rev-list", "--count", "HEAD"]).output();
            String::from_utf8(out.unwrap().stdout).unwrap().trim().to_string()
        };
        assert_eq!(count(), "3");
        assert!(crate::git::graph::is_shallow(dest).unwrap());
        assert!(git2::Repository::open(dest).unwrap().find_branch("origin/other", git2::BranchType::Remote).is_ok());
        let more = |n| fetch(&silent(), dest, &FetchOptions { deepen: Some(n), ..Default::default() });
        more(1).unwrap();
        assert_eq!(count(), "4");
        more(0).unwrap();
        assert_eq!(count(), "5");
        assert!(!crate::git::graph::is_shallow(dest).unwrap());
    }
}
