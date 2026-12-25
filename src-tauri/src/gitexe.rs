//! Which git runs, where it lives and what it can do.
//!
//! An app opened from the Finder, the Start menu or a Linux launcher does not get the `PATH` of a
//! terminal: Homebrew, nvm and the like are missing from it. So the git to use is looked for in the
//! places it is installed, not only in `PATH`, and every child gets a `PATH` with those places added —
//! a hook that calls `node` needs it as much as git does.

use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

use serde::Serialize;

#[derive(Debug, Clone, Serialize, Default)]
pub struct GitInfo {
    /// The executable in use, or `None` when there is none.
    pub path: Option<String>,
    pub version: Option<String>,
    /// The user chose it, rather than it being found.
    pub chosen: bool,
    pub libgit2: String,
    pub lfs: bool,
    pub ssh: bool,
    pub gpg: bool,
    /// `--force-if-includes`, git 2.30.
    pub force_if_includes: bool,
    /// Older than what GitFlow is tested with.
    pub old: bool,
}

/// The oldest git the operations here are written for: `git stash push`, `--force-with-lease=<ref>:<oid>`,
/// `git switch`-era messages and `-c safe` behaviours are all older than this.
pub const MINIMUM: (u32, u32) = (2, 30);

fn chosen() -> &'static RwLock<Option<PathBuf>> {
    static CHOSEN: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
    CHOSEN.get_or_init(Default::default)
}

fn found() -> &'static RwLock<Option<PathBuf>> {
    static FOUND: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
    FOUND.get_or_init(Default::default)
}

/// Uses `path` from now on; `None` goes back to looking for one. Refused when it is not a git.
pub fn choose(path: Option<&str>) -> Result<(), String> {
    let path = path.map(str::trim).filter(|p| !p.is_empty()).map(PathBuf::from);
    if let Some(path) = &path {
        if !path.is_file() {
            return Err(format!("{} is not a file", path.display()));
        }
        version_of(path).ok_or_else(|| format!("{} did not answer as git", path.display()))?;
    }
    *chosen().write().unwrap_or_else(|p| p.into_inner()) = path;
    Ok(())
}

/// Folders where developer tools live that a windowed app's `PATH` misses.
fn tool_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    #[cfg(unix)]
    {
        dirs.extend(
            ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from),
        );
        #[cfg(target_os = "linux")]
        dirs.push("/snap/bin".into());
        if let Some(home) = dirs::home_dir() {
            dirs.extend([".local/bin", "bin", ".volta/bin", ".cargo/bin", ".bun/bin"].map(|d| home.join(d)));
        }
    }
    #[cfg(windows)]
    for var in ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"] {
        if let Some(root) = std::env::var_os(var).map(PathBuf::from) {
            let root = if var == "LocalAppData" { root.join("Programs") } else { root };
            dirs.push(root.join("Git").join("cmd"));
            dirs.push(root.join("Git LFS"));
        }
    }
    dirs
}

/// The `PATH` children run with: the app's own first, then the shell's, then the usual places.
pub fn path_var() -> std::ffi::OsString {
    static PATH: OnceLock<std::ffi::OsString> = OnceLock::new();
    PATH.get_or_init(|| {
        let own = std::env::var_os("PATH").unwrap_or_default();
        let mut dirs: Vec<PathBuf> = std::env::split_paths(&own).collect();
        dirs.extend(shell_path());
        dirs.extend(tool_dirs());
        let mut seen = std::collections::HashSet::new();
        dirs.retain(|d| !d.as_os_str().is_empty() && seen.insert(d.clone()));
        std::env::join_paths(dirs).unwrap_or(own)
    })
    .clone()
}

/// The `PATH` of the user's login shell, asked once and only when the app was not started from a
/// terminal. This is where nvm, asdf or a custom prefix put the tools a hook calls.
#[cfg(unix)]
fn shell_path() -> Vec<PathBuf> {
    if std::env::var_os("TERM").is_some() || std::env::var_os("GITFLOW_NO_SHELL_PATH").is_some() {
        return Vec::new();
    }
    let Some(shell) = std::env::var_os("SHELL").filter(|s| Path::new(s).is_file()) else { return Vec::new() };
    let mut cmd = crate::proc::command(shell);
    cmd.args(["-l", "-i", "-c", "printf '\\n__GITFLOW__%s__GITFLOW__\\n' \"$PATH\""])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    let Ok(mut child) = cmd.spawn() else { return Vec::new() };
    let Some(mut out) = child.stdout.take() else { return Vec::new() };
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = std::io::Read::read_to_end(&mut out, &mut text);
        let _ = tx.send(text);
    });
    // A shell profile that hangs must not hold the app: three seconds, and then without it.
    let text = rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap_or_default();
    crate::proc::stop_tree(&mut child, std::time::Duration::from_millis(50));
    let text = String::from_utf8_lossy(&text);
    let Some(path) = text.split("__GITFLOW__").nth(1) else { return Vec::new() };
    std::env::split_paths(path).collect()
}

#[cfg(not(unix))]
fn shell_path() -> Vec<PathBuf> {
    Vec::new()
}

/// `/usr/bin/git` on a Mac without the command line tools is a stub that opens an installer window.
#[cfg(target_os = "macos")]
fn is_stub(path: &Path) -> bool {
    path == Path::new("/usr/bin/git")
        && !crate::proc::command("/usr/bin/xcode-select").arg("-p").output().is_ok_and(|out| out.status.success())
}

#[cfg(not(target_os = "macos"))]
fn is_stub(_path: &Path) -> bool {
    false
}

fn lookup(name: &str) -> Option<PathBuf> {
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    std::env::split_paths(&path_var()).map(|dir| dir.join(&file)).find(|p| p.is_file() && !is_stub(p))
}

/// The git to run. `Err` is [`MISSING`].
pub fn path() -> Result<PathBuf, String> {
    if let Some(path) = chosen().read().unwrap_or_else(|p| p.into_inner()).clone() {
        return Ok(path);
    }
    if let Some(path) = found().read().unwrap_or_else(|p| p.into_inner()).clone().filter(|p| p.is_file()) {
        return Ok(path);
    }
    let path = lookup("git").ok_or_else(|| MISSING.to_string())?;
    *found().write().unwrap_or_else(|p| p.into_inner()) = Some(path.clone());
    Ok(path)
}

/// There is no git on this machine, or none GitFlow can find.
pub const MISSING: &str = "GIT_MISSING: git was not found";

fn version_of(path: &Path) -> Option<String> {
    let out = crate::proc::command(path).arg("--version").stdin(std::process::Stdio::null()).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    text.strip_prefix("git version ").map(str::to_string)
}

fn parse(version: &str) -> Option<(u32, u32)> {
    let mut parts = version.split(|c: char| !c.is_ascii_digit()).filter(|p| !p.is_empty());
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

/// Whether this git moves the branches inside a rebase along with it (`update-ref`, since 2.38).
pub fn carries() -> bool {
    static KNOWN: std::sync::Mutex<Option<(PathBuf, bool)>> = std::sync::Mutex::new(None);
    let Ok(path) = path() else { return false };
    let mut known = KNOWN.lock().unwrap_or_else(|p| p.into_inner());
    if let Some((_, yes)) = known.as_ref().filter(|(of, _)| *of == path) {
        return *yes;
    }
    let yes = version_of(&path).as_deref().and_then(parse).is_some_and(|v| v >= (2, 38));
    *known = Some((path, yes));
    yes
}

pub fn info() -> GitInfo {
    let (major, minor, patch) = git2::Version::get().libgit2_version();
    let libgit2 = format!("{major}.{minor}.{patch}");
    let path = path().ok();
    let version = path.as_deref().and_then(version_of);
    let parsed = version.as_deref().and_then(parse);
    GitInfo {
        chosen: chosen().read().unwrap_or_else(|p| p.into_inner()).is_some(),
        lfs: version.is_some() && crate::git::cli::lfs_available(),
        ssh: lookup("ssh").is_some() || (cfg!(windows) && path.is_some()),
        gpg: lookup("gpg").is_some(),
        force_if_includes: parsed.is_some_and(|v| v >= (2, 30)),
        old: parsed.is_some_and(|v| v < MINIMUM),
        path: path.map(|p| p.display().to_string()),
        version,
        libgit2,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_are_read_from_every_vendor() {
        assert_eq!(parse("2.54.0 (Apple Git-160)"), Some((2, 54)));
        assert_eq!(parse("2.47.1.windows.2"), Some((2, 47)));
        assert_eq!(parse("2.30"), Some((2, 30)));
        assert_eq!(parse("nope"), None);
    }

    #[test]
    fn a_file_that_is_not_git_is_refused() {
        assert!(choose(Some("/definitely/not/here")).is_err());
        assert!(info().version.is_some());
    }
}
