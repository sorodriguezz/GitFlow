//! A patch that came from somewhere else, onto the files of the folder.

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::cli;
use super::repo::open;

pub const PATCH_FAILED_PREFIX: &str = "PATCH_FAILED: ";
const MOST: u64 = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchPreview {
    /// Where it was read from. It is read again to apply it, and refused if it is another.
    pub file: String,
    pub stamp: String,
    pub files: Vec<PatchFile>,
    /// What git says when it does not fit.
    pub refused: Option<String>,
    /// The commits it carries, when it says who wrote them and why.
    pub commits: Vec<PatchCommit>,
    /// Why those cannot be made here: `staged`, `locked`, `operation`, `empty` when one changes nothing,
    /// or what git says.
    pub no_commits: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PatchCommit {
    pub subject: String,
    pub author: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PatchFile {
    pub path: String,
    /// `None` in a binary one.
    pub additions: Option<usize>,
    pub deletions: Option<usize>,
}

fn stamp(file: &str) -> Result<String, String> {
    if std::fs::metadata(file).map_err(|e| e.to_string())?.len() > MOST {
        return Err(format!("{PATCH_FAILED_PREFIX}> 20 MB"));
    }
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    git2::Oid::hash_object(git2::ObjectType::Blob, &bytes).map(|id| id.to_string()).map_err(|e| e.message().to_string())
}

/// Text that was copied somewhere, as a file git can read. Copying loses the end of the last line.
pub fn pasted(text: &str) -> Result<String, String> {
    if text.len() as u64 > MOST {
        return Err(format!("{PATCH_FAILED_PREFIX}> 20 MB"));
    }
    let file = crate::paths::scratch().join(format!("pasted-{}.patch", uuid::Uuid::new_v4()));
    let text = text.trim_start_matches(['\r', '\n']);
    std::fs::write(&file, if text.ends_with('\n') { text.to_string() } else { format!("{text}\n") })
        .map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().into_owned())
}

/// Its messages, when it is made of commits: what `git format-patch` writes, or a mail that was saved.
/// Git reads them, the same that will make them.
fn commits(path: &str, file: &str) -> Result<(Vec<PatchCommit>, bool), String> {
    let dir = crate::paths::scratch().join(format!("mails-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let read = read_mails(path, file, &dir);
    let _ = std::fs::remove_dir_all(&dir);
    read
}

fn read_mails(path: &str, file: &str, dir: &Path) -> Result<(Vec<PatchCommit>, bool), String> {
    let none = Ok((vec![], false));
    let split = cli::run_in(path, &["mailsplit", "-b", &format!("-o{}", dir.display()), "--", file], &[])?;
    if !split.success {
        return none;
    }
    let mut mails: Vec<PathBuf> =
        std::fs::read_dir(dir).map_err(|e| e.to_string())?.filter_map(|e| Some(e.ok()?.path())).collect();
    mails.sort();
    if mails.len() > MOST_COMMITS {
        return none;
    }
    let (body, change) = (dir.join("body"), dir.join("change"));
    let (body_arg, change_arg) = (body.to_string_lossy(), change.to_string_lossy());
    let mut out = Vec::new();
    let mut empty = false;
    for mail in &mails {
        let args = ["mailinfo", "-b", "--no-scissors", "--encoding=UTF-8", &body_arg, &change_arg];
        let info = cli::run_with(path, &args, mail)?;
        let field =
            |name: &str| info.stdout.lines().find_map(|l| l.strip_prefix(name)).unwrap_or("").trim().to_string();
        let (author, subject) = (field("Author: "), field("Subject: "));
        if !info.success || author.is_empty() || subject.is_empty() {
            return none;
        }
        empty |= std::fs::metadata(&change).map(|m| m.len()).unwrap_or(0) == 0;
        out.push(PatchCommit { subject, author });
    }
    Ok((out, empty))
}

const MOST_COMMITS: usize = 200;

fn applying(repo: &git2::Repository) -> PathBuf {
    repo.path().join("rebase-apply")
}

/// Why the commits of a patch cannot be made here and now.
fn no_commits(path: &str, file: &str, empty: bool) -> Result<Option<String>, String> {
    let repo = open(path)?;
    let why = if repo.state() != git2::RepositoryState::Clean {
        "operation"
    } else if super::branch::locked_head_branch(&repo).is_some() {
        "locked"
    } else if !super::merge::staged_paths(&repo)?.is_empty() {
        "staged"
    } else if empty {
        "empty"
    } else {
        // Against what is committed too: a file with changes of its own is in the way.
        let check = cli::run_in(path, &["apply", "--check", "--index", "--", file], &[])?;
        return Ok((!check.success).then(|| check.detail()));
    };
    Ok(Some(why.to_string()))
}

pub fn preview(path: &str, file: &str) -> Result<PatchPreview, String> {
    let stamp = stamp(file)?;
    let list = cli::run_in(path, &["apply", "--numstat", "-z", "--", file], &[])?;
    if !list.success {
        return Err(format!("{PATCH_FAILED_PREFIX}{}", list.detail()));
    }
    let files: Vec<PatchFile> = list
        .stdout
        .split('\0')
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\t');
            let (added, deleted) = (parts.next()?.parse().ok(), parts.next()?.parse().ok());
            Some(PatchFile { path: parts.next()?.to_string(), additions: added, deletions: deleted })
        })
        .collect();
    if files.is_empty() {
        return Err(PATCH_FAILED_PREFIX.to_string());
    }
    let check = cli::run_in(path, &["apply", "--check", "--", file], &[])?;
    let (commits, empty) = commits(path, file)?;
    let no_commits = if commits.is_empty() { None } else { no_commits(path, file, empty)? };
    let refused = (!check.success).then(|| check.detail());
    Ok(PatchPreview { file: file.to_string(), stamp, files, refused, commits, no_commits })
}

/// Makes the commits of a patch, with their author and message. All of them or none: when one does not
/// fit, git goes back to where it began.
pub fn commit(path: &str, file: &str, expected: &str) -> Result<(), String> {
    if stamp(file)? != expected {
        return Err("FILE_CHANGED: ".to_string());
    }
    let repo = open(path)?;
    super::merge::refuse_in_progress(&repo)?;
    super::branch::guard_head_unlocked(&repo)?;
    if repo.state() != git2::RepositoryState::Clean || applying(&repo).exists() {
        return Err(format!("{}am", super::merge::OPERATION_IN_PROGRESS_PREFIX));
    }
    // A saved mail ends its lines in CR LF, and those go; in any other, they belong to the files.
    let mail = std::fs::read(file).map_err(|e| e.to_string())?;
    let crlf = mail.iter().position(|b| *b == b'\n').is_some_and(|at| at > 0 && mail[at - 1] == b'\r');
    let keep = if crlf { "--no-keep-cr" } else { "--keep-cr" };
    let args = [
        "-c",
        "am.threeWay=false",
        "am",
        "--patch-format=mbox",
        "--keep-non-patch",
        "--no-scissors",
        "--whitespace=nowarn",
        keep,
        "--",
        file,
    ];
    // Each commit says in the reflog which patch it came in: undoing takes them back together.
    let id = uuid::Uuid::new_v4().simple().to_string();
    let action = format!("{}{}", super::reflog::PATCH_ACTION, &id[..8]);
    let out = cli::run_in(path, &args, &[("GIT_REFLOG_ACTION", &action)])?;
    if out.success {
        return Ok(());
    }
    // It was not there before: what is half way is this.
    if applying(&repo).exists() {
        let back = cli::run_in(path, &["am", "--abort"], &[])?;
        if !back.success {
            return Err(format!("{PATCH_FAILED_PREFIX}{}\n{}", out.detail(), back.detail()));
        }
    }
    if out.cancelled {
        return Err(crate::remote::cancelled_message("am"));
    }
    Err(format!("{PATCH_FAILED_PREFIX}{}", out.detail()))
}

/// All of it or none: git checks every file before it writes the first.
pub fn apply(path: &str, file: &str, expected: &str) -> Result<(), String> {
    if stamp(file)? != expected {
        return Err("FILE_CHANGED: ".to_string());
    }
    let out = cli::run_in(path, &["apply", "--whitespace=nowarn", "--", file], &[])?;
    if out.success {
        Ok(())
    } else {
        Err(format!("{PATCH_FAILED_PREFIX}{}", out.detail()))
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn applies_whole_or_not_at_all() {
        let w = World::new();
        w.commit("a ñ.txt", "1\n2\n3\n", "base");
        w.commit("a ñ.txt", "1\ndos\n3\n", "change");
        let out = tempfile::tempdir().unwrap();
        let file = out.path().join("x.patch");
        std::fs::write(&file, super::super::history::format_patch(w.path(), &w.head()).unwrap()).unwrap();
        let file = file.to_str().unwrap();
        assert!(preview(w.path(), file).unwrap().refused.is_some());
        w.git(&["reset", "-q", "--hard", "HEAD~1"]);
        let seen = preview(w.path(), file).unwrap();
        assert_eq!((seen.files[0].path.as_str(), seen.files[0].additions, seen.refused), ("a ñ.txt", Some(1), None));
        assert!(apply(w.path(), file, "other").unwrap_err().starts_with("FILE_CHANGED"));
        apply(w.path(), file, &seen.stamp).unwrap();
        assert_eq!(w.git(&["diff", "--numstat", "-z"]), "1\t1\ta ñ.txt\0");
        w.git(&["checkout", "-q", "--", "."]);
        let text = std::fs::read_to_string(file).unwrap();
        let copied = pasted(&format!("\n{}", text.trim_end_matches('\n'))).unwrap();
        let seen = preview(w.path(), &copied).unwrap();
        assert_eq!((seen.files.len(), &seen.refused), (1, &None));
        apply(w.path(), &copied, &seen.stamp).unwrap();
        std::fs::remove_file(copied).unwrap();
        std::fs::write(out.path().join("no.patch"), "hello\n").unwrap();
        assert!(preview(w.path(), out.path().join("no.patch").to_str().unwrap())
            .unwrap_err()
            .starts_with("PATCH_FAILED"));
    }

    #[test]
    fn makes_the_commits_it_carries() {
        let w = World::new();
        w.commit("a.txt", "1\n2\n3\n", "base");
        w.commit("z.txt", "1\r\n2\r\n", "apart");
        let base = w.head();
        w.commit("a.txt", "1\ndos\n3\n", "[web] Cámbialo\n\nPorque sí.\n");
        w.git(&["commit", "-q", "--amend", "--no-edit", "--author", "Zoë Ñ <z@example.invalid>"]);
        w.commit("z.txt", "1\r\ndos\r\n", "Otra vez");
        w.commit("a.txt", "1\nDOS\n3\n", "Y otra");
        let made = w.git(&["rev-parse", "HEAD^{tree}"]);
        let out = tempfile::tempdir().unwrap();
        let file = out.path().join("a ñ.patch");
        let text = w.git(&["format-patch", "-3", "--stdout"]) + "\n";
        std::fs::write(&file, &text).unwrap();
        let file = file.to_str().unwrap();
        w.git(&["reset", "-q", "--hard", &base]);

        let seen = preview(w.path(), file).unwrap();
        let said: Vec<_> = seen.commits.iter().map(|c| (c.subject.as_str(), c.author.as_str())).collect();
        assert_eq!(said, [("[web] Cámbialo", "Zoë Ñ"), ("Otra vez", "t"), ("Y otra", "t")]);
        assert_eq!((&seen.refused, &seen.no_commits), (&None, &None));
        let full = Path::new(w.path());
        // Work of its own in another file stays as it was.
        std::fs::write(full.join("new.txt"), "x\n").unwrap();
        commit(w.path(), file, &seen.stamp).unwrap();
        assert_eq!(
            w.git(&["log", "-3", "--format=%an|%s|%b"]),
            "t|Y otra|\nt|Otra vez|\nZoë Ñ|[web] Cámbialo|Porque sí."
        );
        assert_eq!(w.git(&["rev-parse", "HEAD^{tree}"]), made);
        // They came together, and together they go and come back.
        use super::super::reflog;
        let now = w.head();
        let undo = reflog::undo_plan(w.path()).unwrap().unwrap();
        assert_eq!(
            (undo.op.as_str(), undo.target_oid.as_str(), undo.message.as_str()),
            ("patch", base.as_str(), "[web] Cámbialo · Otra vez · Y otra")
        );
        reflog::undo(w.path(), &now).unwrap();
        assert_eq!((w.head(), w.git(&["status", "--short"])), (base.clone(), "?? new.txt".to_string()));
        reflog::redo(w.path(), &base).unwrap();
        assert_eq!((w.head(), w.git(&["status", "--short"])), (now.clone(), "?? new.txt".to_string()));
        assert_eq!(reflog::undo_plan(w.path()).unwrap().unwrap().target_oid, base);
        // Another one right after is another.
        w.git(&["reset", "-q", "--hard", &base]);
        commit(w.path(), file, &seen.stamp).unwrap();
        let first = w.head();
        std::fs::write(out.path().join("more.patch"), "From: Zoë <z@example.invalid>\nSubject: Más\n\n---\ndiff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+x\n").unwrap();
        let more = out.path().join("more.patch");
        let more = more.to_str().unwrap();
        let seen = preview(w.path(), more).unwrap();
        assert_eq!(seen.commits.len(), 1);
        commit(w.path(), more, &seen.stamp).unwrap();
        assert_eq!(reflog::undo_plan(w.path()).unwrap().unwrap().target_oid, first);

        // One that does not fit leaves none of them.
        w.git(&["reset", "-q", "--hard", &base]);
        std::fs::write(full.join("mine.txt"), "x\n").unwrap();
        let bad = out.path().join("bad.patch");
        std::fs::write(&bad, text.replace("\n-dos\n", "\n-tres\n")).unwrap();
        let bad = bad.to_str().unwrap();
        let seen = preview(w.path(), bad).unwrap();
        assert!(seen.no_commits.is_some());
        assert!(commit(w.path(), bad, &seen.stamp).unwrap_err().starts_with("PATCH_FAILED"));
        assert_eq!(w.head(), base);
        assert!(!full.join(".git/rebase-apply").exists() && full.join("mine.txt").exists());

        let why = || preview(w.path(), file).unwrap().no_commits;
        std::fs::write(full.join("a.txt"), "1\n2\n3\nmine\n").unwrap();
        assert!(why().unwrap().contains("a.txt"));
        w.git(&["add", "a.txt"]);
        assert_eq!(why().as_deref(), Some("staged"));
        let stamp = preview(w.path(), file).unwrap().stamp;
        assert!(commit(w.path(), file, &stamp).unwrap_err().starts_with("PATCH_FAILED"));
        assert!(!full.join(".git/rebase-apply").exists());
        assert_eq!(w.git(&["diff", "--cached", "--name-only"]), "a.txt");
        // Plain changes say nothing of a commit.
        let plain = out.path().join("plain.patch");
        std::fs::write(
            &plain,
            "diff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+x\n",
        )
        .unwrap();
        let seen = preview(w.path(), plain.to_str().unwrap()).unwrap();
        assert!(seen.commits.is_empty() && seen.no_commits.is_none());
    }
}
