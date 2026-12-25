//! The files as they were at a commit: all of them, not only those it changed.

use std::path::Path;

use git2::{ObjectType, TreeWalkMode, TreeWalkResult};
use serde::Serialize;

use super::cli;
use super::repo::{commit_of, open};

const MOST: usize = 200_000;

#[derive(Debug, Clone, Serialize)]
pub struct TreeFiles {
    pub paths: Vec<String>,
    /// There are more than are told.
    pub cut: bool,
}

pub fn files_at(path: &str, rev: &str) -> Result<TreeFiles, String> {
    let repo = open(path)?;
    let tree = commit_of(&repo, rev)?.tree().map_err(|e| e.message().to_string())?;
    let mut paths = Vec::new();
    let mut cut = false;
    let walked = tree.walk(TreeWalkMode::PreOrder, |dir, entry| {
        if entry.kind() == Some(ObjectType::Blob) {
            if paths.len() == MOST {
                cut = true;
                return TreeWalkResult::Abort;
            }
            paths.push(format!("{}{}", dir, String::from_utf8_lossy(entry.name_bytes())));
        }
        TreeWalkResult::Ok
    });
    if let (Err(e), false) = (walked, cut) {
        return Err(e.message().to_string());
    }
    Ok(TreeFiles { paths, cut })
}

/// The file as it would be written in the folder, line ends and LFS included.
pub fn content_at(path: &str, rev: &str, file: &str) -> Result<Vec<u8>, String> {
    let oid = commit_of(&open(path)?, rev)?.id();
    let out = cli::run_in(path, &["cat-file", "--filters", &format!("{oid}:{file}")], &[])?;
    if out.success {
        Ok(out.bytes)
    } else {
        Err(out.detail())
    }
}

/// Puts files back as they were at a commit. Only the folder changes: the index and the history stay.
pub fn restore(path: &str, rev: &str, files: &[String]) -> Result<(), String> {
    let repo = open(path)?;
    super::merge::refuse_in_progress(&repo)?;
    let commit = commit_of(&repo, rev)?;
    let tree = commit.tree().map_err(|e| e.message().to_string())?;
    if let Some(gone) = files.iter().find(|f| tree.get_path(Path::new(f)).is_err()) {
        return Err(format!("NOT_THERE: {gone}"));
    }
    let source = format!("--source={}", commit.id());
    let mut args = vec!["restore", source.as_str(), "--worktree", "--"];
    args.extend(files.iter().map(String::as_str));
    let out = cli::run_in(path, &args, super::features::LITERAL)?;
    if out.success {
        Ok(())
    } else {
        Err(out.detail())
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn lists_reads_and_puts_back() {
        let w = World::new();
        // Read as a pattern it would be the other file as well. Windows has no such names, but has these.
        let odd = if cfg!(windows) { "dir/a[b].txt" } else { "dir/a*.txt" };
        w.commit(odd, "old\n", "one");
        let old = w.head();
        w.commit("dir/ab.txt", "b\n", "two");
        w.commit(odd, "new\n", "three");
        assert_eq!(files_at(w.path(), &old).unwrap().paths, [odd]);
        assert_eq!(files_at(w.path(), "HEAD").unwrap().paths.len(), 2);
        assert_eq!(content_at(w.path(), &old, odd).unwrap(), b"old\n");
        restore(w.path(), &old, &[odd.into()]).unwrap();
        assert_eq!(w.git(&["diff", "--name-only"]), odd);
        assert_eq!(w.git(&["diff", "--cached", "--name-only"]), "");
        assert!(restore(w.path(), &old, &["dir/ab.txt".into()]).unwrap_err().starts_with("NOT_THERE"));
    }
}
