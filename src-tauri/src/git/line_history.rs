//! Some lines of a file through time: each commit that changed them, with only what it changed of them.
//! It is git's own `log -L`, which follows the lines as they move and the file as it changes name.

use git2::Diff;
use serde::{Deserialize, Serialize};

use super::diff::{collect_diff, DiffHunkInfo};
use super::graph::{build_commit_info, build_ref_map, CommitInfo};
use super::repo::{commit_of, open};
use super::{cli, features};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinesCommit {
    #[serde(flatten)]
    pub commit: CommitInfo,
    /// What the file was called then.
    pub path: String,
    pub hunks: Vec<DiffHunkInfo>,
}

pub fn line_history(
    path: &str,
    file: &str,
    rev: &str,
    from: u32,
    to: u32,
    limit: usize,
) -> Result<Vec<LinesCommit>, String> {
    let repo = open(path)?;
    let rev = commit_of(&repo, rev)?.id().to_string();
    let lines = format!("-L{},{}:{}", from.max(1), to.max(from).max(1), file);
    let most = format!("-n{limit}");
    // Whatever is configured to change how a diff reads is left out: this is read by a program.
    let out = cli::run_in(
        path,
        &[
            "log",
            "--format=%x00%H",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-show-signature",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            &most,
            &lines,
            &rev,
        ],
        features::LITERAL,
    )?;
    if out.cancelled {
        return Err(crate::remote::cancelled_message("log"));
    }
    if !out.success {
        return Err(out.detail());
    }
    let refs = build_ref_map(&repo);
    let mut all = Vec::new();
    for part in out.bytes.split(|byte| *byte == 0).filter(|part| !part.is_empty()) {
        let end = part.iter().position(|byte| *byte == b'\n').unwrap_or(part.len());
        let oid = git2::Oid::from_str(&String::from_utf8_lossy(&part[..end])).map_err(|e| e.message().to_string())?;
        let patch: Vec<u8> = part[end..].iter().copied().skip_while(|byte| *byte == b'\n').collect();
        let diff = Diff::from_buffer(&patch).map_err(|e| e.message().to_string())?;
        let Some(change) = collect_diff(&diff)?.into_iter().next() else { continue };
        all.push(LinesCommit {
            commit: build_commit_info(&repo, oid, &refs)?,
            path: change.new_path.unwrap_or_else(|| file.to_string()),
            hunks: change.hunks,
        });
    }
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn follows_some_lines_and_nothing_else() {
        let w = World::new();
        w.commit("a ñ.txt", "one\ntwo\nthree\nfour\n", "begin");
        w.commit("a ñ.txt", "one\nTWO\nthree\nfour\n", "second line");
        w.commit("a ñ.txt", "zero\none\nTWO\nthree\nFOUR\n", "around it");
        w.git(&["mv", "a ñ.txt", "b.txt"]);
        w.git(&["commit", "-q", "-m", "another name"]);
        w.commit("b.txt", "zero\none\n2\nthree\nFOUR\n", "second line again");
        w.git(&["config", "diff.noprefix", "true"]);
        w.git(&["config", "log.showSignature", "true"]);

        let seen = line_history(w.path(), "b.txt", "HEAD", 3, 3, 50).unwrap();
        let said: Vec<_> = seen.iter().map(|one| (one.commit.summary.as_str(), one.path.as_str())).collect();
        assert_eq!(said, [("second line again", "b.txt"), ("second line", "a ñ.txt"), ("begin", "a ñ.txt")]);
        let changed: Vec<_> = seen[0].hunks[0].lines.iter().map(|l| format!("{}{}", l.origin, l.content)).collect();
        assert_eq!(changed, ["-TWO", "+2"]);
        assert_eq!(seen[0].hunks[0].lines[1].new_lineno, Some(3));

        // From an older one, with the numbers and the name of then.
        assert_eq!(line_history(w.path(), "a ñ.txt", "HEAD~3", 2, 2, 50).unwrap().len(), 2);
        assert_eq!(line_history(w.path(), "b.txt", "HEAD", 3, 3, 1).unwrap().len(), 1);
        assert!(line_history(w.path(), "b.txt", "HEAD", 80, 90, 5).is_err());
    }
}
