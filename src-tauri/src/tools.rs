//! The terminals and editors a repository's folder can be opened in. A fixed list, looked for where
//! each is installed: the window says which one of it and never a program, a path or an argument.

use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct Tool {
    pub id: &'static str,
    pub name: &'static str,
    /// `terminal` or `editor`.
    pub kind: &'static str,
}

struct Known {
    tool: Tool,
    /// macOS: the names of its bundle. Elsewhere: its program, by name or under a folder of the system.
    places: &'static [&'static str],
    /// What goes before the folder.
    args: &'static [&'static str],
}

const fn known(
    id: &'static str,
    name: &'static str,
    kind: &'static str,
    places: &'static [&'static str],
    args: &'static [&'static str],
) -> Known {
    Known { tool: Tool { id, name, kind }, places, args }
}

#[cfg(target_os = "macos")]
const KNOWN: &[Known] = &[
    known("terminal", "Terminal", "terminal", &["Terminal.app"], &[]),
    known("iterm", "iTerm", "terminal", &["iTerm.app"], &[]),
    known("ghostty", "Ghostty", "terminal", &["Ghostty.app"], &[]),
    known("warp", "Warp", "terminal", &["Warp.app"], &[]),
    known("vscode", "Visual Studio Code", "editor", &["Visual Studio Code.app"], &[]),
    known("cursor", "Cursor", "editor", &["Cursor.app"], &[]),
    known("zed", "Zed", "editor", &["Zed.app"], &[]),
    known("sublime", "Sublime Text", "editor", &["Sublime Text.app"], &[]),
    known("idea", "IntelliJ IDEA", "editor", &["IntelliJ IDEA.app", "IntelliJ IDEA CE.app"], &[]),
    known("webstorm", "WebStorm", "editor", &["WebStorm.app"], &[]),
    known("xcode", "Xcode", "editor", &["Xcode.app"], &[]),
];

#[cfg(target_os = "windows")]
const KNOWN: &[Known] = &[
    known("wt", "Windows Terminal", "terminal", &["%LOCALAPPDATA%\\Microsoft\\WindowsApps\\wt.exe"], &["-d"]),
    known("gitbash", "Git Bash", "terminal", &["%ProgramFiles%\\Git\\git-bash.exe"], &[]),
    known(
        "vscode",
        "Visual Studio Code",
        "editor",
        &["%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\Code.exe", "%ProgramFiles%\\Microsoft VS Code\\Code.exe"],
        &[],
    ),
    known("cursor", "Cursor", "editor", &["%LOCALAPPDATA%\\Programs\\cursor\\Cursor.exe"], &[]),
    known("sublime", "Sublime Text", "editor", &["%ProgramFiles%\\Sublime Text\\sublime_text.exe"], &[]),
];

#[cfg(all(unix, not(target_os = "macos")))]
const KNOWN: &[Known] = &[
    known("gnome", "GNOME Terminal", "terminal", &["gnome-terminal"], &[]),
    known("konsole", "Konsole", "terminal", &["konsole"], &[]),
    known("ghostty", "Ghostty", "terminal", &["ghostty"], &[]),
    known("kitty", "kitty", "terminal", &["kitty"], &[]),
    known("xterm", "xterm", "terminal", &["xterm"], &[]),
    known("vscode", "Visual Studio Code", "editor", &["code"], &["."]),
    known("cursor", "Cursor", "editor", &["cursor"], &["."]),
    known("zed", "Zed", "editor", &["zed"], &["."]),
    known("sublime", "Sublime Text", "editor", &["subl"], &["."]),
];

#[cfg(target_os = "macos")]
fn locate(one: &Known) -> Option<PathBuf> {
    let home = dirs::home_dir().map(|h| h.join("Applications"));
    let roots = ["/Applications", "/System/Applications/Utilities", "/Applications/Utilities"].map(PathBuf::from);
    one.places.iter().flat_map(|name| roots.iter().chain(&home).map(move |r| r.join(name))).find(|p| p.is_dir())
}

#[cfg(target_os = "windows")]
fn locate(one: &Known) -> Option<PathBuf> {
    one.places.iter().find_map(|place| {
        let (var, rest) = place.strip_prefix('%')?.split_once('%')?;
        let full = PathBuf::from(std::env::var_os(var)?).join(rest.trim_start_matches('\\'));
        // An alias of the store is not a plain file, and says so.
        std::fs::symlink_metadata(&full).is_ok().then_some(full)
    })
}

#[cfg(all(unix, not(target_os = "macos")))]
fn locate(one: &Known) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    one.places.iter().find_map(|name| {
        // Only absolute folders: a `.` in the path would be whatever folder this is.
        std::env::split_paths(&path).filter(|d| d.is_absolute()).map(|d| d.join(name)).find(|p| p.is_file())
    })
}

pub fn found() -> Vec<Tool> {
    KNOWN.iter().filter(|one| locate(one).is_some()).map(|one| one.tool.clone()).collect()
}

pub fn open(id: &str, folder: &Path) -> Result<(), String> {
    let one = KNOWN.iter().find(|one| one.tool.id == id).ok_or_else(|| format!("NO_TOOL: {id}"))?;
    let place = locate(one).ok_or_else(|| format!("NO_TOOL: {}", one.tool.name))?;
    let mut cmd = if cfg!(target_os = "macos") {
        let mut open = crate::proc::command("/usr/bin/open");
        open.arg("-a").arg(place).args(one.args).arg(folder);
        open
    } else {
        let mut cmd = crate::proc::command(place);
        cmd.args(one.args).current_dir(folder);
        // Windows starts them all in the folder; only some take it as what to open.
        if cfg!(windows) {
            cmd.arg(folder);
        }
        cmd
    };
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    // It is waited for apart, so that it leaves no process behind when it ends.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_nothing_that_is_not_in_the_list() {
        for id in ["", "sh", "../Terminal", "/bin/sh", "Terminal.app"] {
            assert!(open(id, Path::new("/")).unwrap_err().starts_with("NO_TOOL"), "{id}");
        }
        let ids: std::collections::HashSet<_> = KNOWN.iter().map(|one| one.tool.id).collect();
        assert_eq!(ids.len(), KNOWN.len());
        #[cfg(target_os = "macos")]
        assert!(found().iter().any(|one| one.id == "terminal"));
    }
}
