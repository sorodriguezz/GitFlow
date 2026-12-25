//! A repository to try things on, with an identity of its own and nothing of the user's.

use std::path::Path;
use std::process::Command;

pub struct World {
    dir: tempfile::TempDir,
    path: String,
}

impl Default for World {
    fn default() -> Self {
        Self::new()
    }
}

impl World {
    pub fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let path = dunce::canonicalize(dir.path()).unwrap().to_str().unwrap().to_string();
        let w = World { dir, path };
        w.git(&["init", "-q"]);
        for (key, value) in [
            ("user.name", "t"),
            ("user.email", "t@example.invalid"),
            ("core.autocrlf", "false"),
            ("commit.gpgSign", "false"),
        ] {
            w.git(&["config", key, value]);
        }
        w
    }

    pub fn path(&self) -> &str {
        &self.path
    }

    pub fn git(&self, args: &[&str]) -> String {
        let out = Command::new("git")
            .args(args)
            .current_dir(self.dir.path())
            .env("GIT_CONFIG_GLOBAL", if cfg!(windows) { "NUL" } else { "/dev/null" })
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').to_string()
    }

    pub fn head(&self) -> String {
        self.git(&["rev-parse", "HEAD"])
    }

    pub fn commit(&self, file: &str, content: &str, message: &str) {
        let full = self.dir.path().join(file);
        std::fs::create_dir_all(full.parent().unwrap_or(Path::new("."))).unwrap();
        std::fs::write(full, content).unwrap();
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", message]);
    }
}
