//! What the inspector shows: a commit, a comparison, the files each touches, and one file's change.
//!
//! Every diff in the app is one of the [`Source`]s, asked for in two steps: the list of files, with no
//! content, and then the one file that is opened. A list with every line in it is megabytes for a
//! panel that shows names.

use std::path::Path;

use git2::{Diff, DiffFindOptions, DiffOptions, FileMode, Oid, Patch, Repository};
use serde::{Deserialize, Serialize};

use super::diff::{collect_working_diff, diff_status_label, FileDiffInfo, FULL_FILE_CONTEXT_LINES};
use super::repo::{commit_of, open};

/// The two sides of a diff.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Source {
    /// Index → files.
    Unstaged,
    /// HEAD → index.
    Staged,
    /// One of its parents → the commit. `parent` counts from 1, as git's `-m` does; a merge without it
    /// is read against its first, the branch it was merged into.
    Commit { oid: String, parent: Option<u32> },
    /// `from` → `to`, tree against tree; with `merge_base`, what `to` did since the two parted.
    Compare { from: String, to: String, merge_base: bool },
    /// The commit it was made from → what was put away, new files included.
    Stash { oid: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    /// `None` where counting makes no sense (a binary) or was not worth it (thousands of files).
    pub additions: Option<usize>,
    pub deletions: Option<usize>,
    pub binary: bool,
    /// `100644 → 100755`, when only that or also that changed.
    pub mode: Option<String>,
    pub submodule: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChanges {
    pub files: Vec<FileChange>,
    /// The two commits compared, once names were resolved; `None` for the index and the files.
    pub from_oid: Option<String>,
    pub to_oid: Option<String>,
    pub additions: usize,
    pub deletions: usize,
}

/// Past this many files, the list comes without its counts.
const COUNTED: usize = 3000;

struct Sides<'r> {
    diff: Diff<'r>,
    from: Option<Oid>,
    to: Option<Oid>,
}

fn text(e: git2::Error) -> String {
    e.message().to_string()
}

fn sides<'r>(repo: &'r Repository, source: &Source, opts: &mut DiffOptions) -> Result<Sides<'r>, String> {
    let of = |diff| Sides { diff, from: None, to: None };
    match source {
        Source::Unstaged => {
            opts.include_untracked(true).show_untracked_content(true).recurse_untracked_dirs(true);
            repo.diff_index_to_workdir(None, Some(opts)).map(of).map_err(text)
        }
        Source::Staged => {
            let head = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
            repo.diff_tree_to_index(head.as_ref(), None, Some(opts)).map(of).map_err(text)
        }
        Source::Commit { oid, parent } => {
            let commit = commit_of(repo, oid)?;
            let nth = parent.unwrap_or(1).max(1) as usize - 1;
            // The edge of a shallow clone has a parent that is not here: it reads as a root.
            let before = commit.parent(nth).ok();
            if before.is_none() && nth > 0 {
                return Err(format!("that commit has no parent {}", nth + 1));
            }
            let tree = before.as_ref().map(|p| p.tree()).transpose().map_err(text)?;
            let diff =
                repo.diff_tree_to_tree(tree.as_ref(), Some(&commit.tree().map_err(text)?), Some(opts)).map_err(text)?;
            Ok(Sides { diff, from: before.map(|p| p.id()), to: Some(commit.id()) })
        }
        Source::Compare { from, to, merge_base } => {
            let (mut a, b) = (commit_of(repo, from)?, commit_of(repo, to)?);
            if *merge_base {
                let base = repo.merge_base(a.id(), b.id()).map_err(|_| "NO_MERGE_BASE: ".to_string())?;
                a = repo.find_commit(base).map_err(text)?;
            }
            let diff = repo
                .diff_tree_to_tree(Some(&a.tree().map_err(text)?), Some(&b.tree().map_err(text)?), Some(opts))
                .map_err(text)?;
            Ok(Sides { diff, from: Some(a.id()), to: Some(b.id()) })
        }
        Source::Stash { oid } => {
            let stash = commit_of(repo, oid)?;
            let base = stash.parent(0).map_err(text)?;
            let mut diff = repo
                .diff_tree_to_tree(Some(&base.tree().map_err(text)?), Some(&stash.tree().map_err(text)?), Some(opts))
                .map_err(text)?;
            // New files live in a commit of their own, the third parent.
            if let Ok(untracked) = stash.parent(2) {
                let new =
                    repo.diff_tree_to_tree(None, Some(&untracked.tree().map_err(text)?), Some(opts)).map_err(text)?;
                diff.merge(&new).map_err(text)?;
            }
            Ok(Sides { diff, from: Some(base.id()), to: Some(stash.id()) })
        }
    }
}

/// Renames are found where both sides are settled. In the working tree a new file and a deleted one
/// stay two rows: each is staged and discarded on its own.
fn find_renames(diff: &mut Diff, source: &Source) -> Result<(), String> {
    if *source == Source::Unstaged {
        return Ok(());
    }
    diff.find_similar(Some(DiffFindOptions::new().renames(true).rename_limit(2000))).map_err(text)
}

pub fn files(path: &str, source: &Source) -> Result<FileChanges, String> {
    let repo = open(path)?;
    let mut sides = sides(&repo, source, &mut DiffOptions::new())?;
    find_renames(&mut sides.diff, source)?;
    let counted = sides.diff.deltas().len() <= COUNTED;
    let mut out = FileChanges {
        files: Vec::with_capacity(sides.diff.deltas().len()),
        from_oid: sides.from.map(|id| id.to_string()),
        to_oid: sides.to.map(|id| id.to_string()),
        additions: 0,
        deletions: 0,
    };
    for (i, delta) in sides.diff.deltas().enumerate() {
        let name = |file: git2::DiffFile| file.path().map(|p| p.to_string_lossy().replace('\\', "/"));
        let (old, new) = (name(delta.old_file()), name(delta.new_file()));
        let (old_mode, new_mode) = (delta.old_file().mode(), delta.new_file().mode());
        let special = [old_mode, new_mode].contains(&FileMode::Commit);
        let mut change = FileChange {
            path: new.clone().or(old.clone()).unwrap_or_default(),
            old_path: old.filter(|old| Some(old) != new.as_ref()),
            status: diff_status_label(delta.status()).to_string(),
            additions: None,
            deletions: None,
            binary: false,
            mode: (old_mode != new_mode && old_mode != FileMode::Unreadable && new_mode != FileMode::Unreadable)
                .then(|| format!("{:o} → {:o}", u32::from(old_mode), u32::from(new_mode))),
            submodule: special,
        };
        if counted && !special {
            // A junction to a folder cannot be read as a file; it is listed all the same.
            match Patch::from_diff(&sides.diff, i) {
                Ok(Some(patch)) => {
                    change.binary = patch.delta().flags().is_binary();
                    if !change.binary {
                        if let Ok((_, added, removed)) = patch.line_stats() {
                            (change.additions, change.deletions) = (Some(added), Some(removed));
                            out.additions += added;
                            out.deletions += removed;
                        }
                    }
                }
                Ok(None) => change.binary = delta.flags().is_binary(),
                Err(_) => {}
            }
        }
        out.files.push(change);
    }
    Ok(out)
}

/// The lines a file gains in the index, numbered; `None` when it was not read.
pub struct Added {
    pub path: String,
    pub lines: Option<Vec<(u32, String)>>,
}

/// What the next commit adds, file by file. Binary files, and those over 5 MB, are not read.
pub fn added_lines(repo: &Repository) -> Result<Vec<Added>, String> {
    let sides = sides(repo, &Source::Staged, DiffOptions::new().context_lines(0).max_size(5 << 20))?;
    let mut out = Vec::new();
    for (i, delta) in sides.diff.deltas().enumerate() {
        if delta.status() == git2::Delta::Deleted || delta.new_file().mode() == FileMode::Commit {
            continue;
        }
        let path = delta.new_file().path().map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
        let patch = Patch::from_diff(&sides.diff, i).map_err(text)?.filter(|p| !p.delta().flags().is_binary());
        let Some(patch) = patch else {
            out.push(Added { path, lines: None });
            continue;
        };
        let mut lines = Vec::new();
        for hunk in 0..patch.num_hunks() {
            for at in 0..patch.num_lines_in_hunk(hunk).map_err(text)? {
                let line = patch.line_in_hunk(hunk, at).map_err(text)?;
                if line.origin() == '+' {
                    let content = String::from_utf8_lossy(line.content()).trim_end_matches(['\n', '\r']).to_string();
                    lines.push((line.new_lineno().unwrap_or(0), content));
                }
            }
        }
        out.push(Added { path, lines: Some(lines) });
    }
    Ok(out)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FileDiffOptions {
    /// Lines around each change; `None` is the whole file.
    pub context: Option<u32>,
    /// For reading only: lines of such a diff are not the change on disk, and staging them is refused.
    pub ignore_whitespace: bool,
    /// Past this many lines the diff is not sent, only how big it is.
    pub max_lines: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub diff: Option<FileDiffInfo>,
    /// Too long to show without being asked twice.
    pub too_long: Option<usize>,
    /// Stored through Git LFS: the index holds a pointer, not this content.
    pub lfs: bool,
}

/// One file's change. `diff` is `None` when there is none any more: staged, discarded or committed
/// since the list was read.
pub fn file(
    path: &str,
    source: &Source,
    file: &str,
    old_file: Option<&str>,
    options: &FileDiffOptions,
) -> Result<FileDiff, String> {
    let repo = open(path)?;
    let mut opts = DiffOptions::new();
    opts.context_lines(options.context.unwrap_or(FULL_FILE_CONTEXT_LINES))
        .disable_pathspec_match(true)
        .ignore_whitespace(options.ignore_whitespace)
        .pathspec(file);
    if let Some(old) = old_file {
        opts.pathspec(old);
    }
    let mut sides = sides(&repo, source, &mut opts)?;
    if old_file.is_some() {
        find_renames(&mut sides.diff, source)?;
    }
    let lfs = super::lines::is_lfs_path(&repo, file);
    if let Some(max) = options.max_lines {
        let stats = sides.diff.stats().map_err(text)?;
        let lines = stats.insertions() + stats.deletions();
        if lines > max {
            return Ok(FileDiff { diff: None, too_long: Some(lines), lfs });
        }
    }
    let found = collect_working_diff(&sides.diff)?;
    let named = |f: &FileDiffInfo| f.new_path.as_deref() == Some(file) || f.old_path.as_deref() == Some(file);
    Ok(FileDiff { diff: found.into_iter().find(named), too_long: None, lfs })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub name: String,
    pub email: String,
    pub time: i64,
    /// Minutes east of UTC, where it was written.
    pub offset: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParentInfo {
    pub oid: String,
    pub short_id: String,
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    #[serde(flatten)]
    pub commit: super::graph::CommitInfo,
    pub message: String,
    pub author: Person,
    pub committer: Person,
    pub parents: Vec<ParentInfo>,
    /// It carries a signature. Whether it is good is [`verify`]'s to say.
    pub signed: bool,
    /// On the upstream of the current branch, or on any remote branch.
    pub published: bool,
}

pub fn commit(path: &str, oid: &str) -> Result<CommitDetail, String> {
    let repo = open(path)?;
    let commit = commit_of(&repo, oid)?;
    let person = |sig: git2::Signature| Person {
        name: String::from_utf8_lossy(sig.name_bytes()).into_owned(),
        email: String::from_utf8_lossy(sig.email_bytes()).into_owned(),
        time: sig.when().seconds(),
        offset: sig.when().offset_minutes(),
    };
    let info = super::graph::commit_info(&repo, commit.id(), &super::graph::Labels::read(&repo))?;
    let parents = info
        .parent_ids
        .iter()
        .map(|id| ParentInfo {
            short_id: id[..7].to_string(),
            summary: Oid::from_str(id)
                .and_then(|id| repo.find_commit(id))
                .ok()
                .and_then(|c| c.summary().ok().flatten().map(str::to_string)),
            oid: id.clone(),
        })
        .collect();
    Ok(CommitDetail {
        message: String::from_utf8_lossy(commit.message_bytes()).trim_end().to_string(),
        author: person(commit.author()),
        committer: person(commit.committer()),
        parents,
        signed: repo.extract_signature(&commit.id(), None).is_ok(),
        published: is_published(&repo, commit.id()),
        commit: info,
    })
}

fn is_published(repo: &Repository, oid: Oid) -> bool {
    let Ok(branches) = repo.branches(Some(git2::BranchType::Remote)) else { return false };
    // Walked from the commit with everything the remotes have hidden: it comes out only if none has it.
    let Ok(mut walk) = repo.revwalk() else { return false };
    let mut any = false;
    for tip in branches.flatten().filter_map(|(b, _)| b.get().target()) {
        any |= walk.hide(tip).is_ok();
    }
    any && walk.push(oid).is_ok() && walk.next().is_none()
}

/// What git says of a commit's signature.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Signature {
    /// `good`, `bad`, `untrusted` (good, by a key nobody vouched for), `expired`, `revoked`,
    /// `unknown` (the key is not here), `none`.
    pub status: String,
    pub signer: Option<String>,
    pub key: Option<String>,
}

/// Runs gpg or ssh-keygen through git, so only in a repository that is trusted.
pub fn verify(path: &str, oid: &str) -> Result<Signature, String> {
    Oid::from_str(oid).map_err(text)?;
    let out = super::cli::check(path, &["log", "-1", "--format=%G?%x00%GS%x00%GK", oid, "--"])?;
    let mut parts = out.stdout.trim_end().split('\0');
    let status = match parts.next().unwrap_or("N") {
        "G" => "good",
        "B" => "bad",
        "U" => "untrusted",
        "X" | "Y" => "expired",
        "R" => "revoked",
        "E" => "unknown",
        _ => "none",
    };
    let mut some = || parts.next().map(str::trim).filter(|t| !t.is_empty()).map(str::to_string);
    Ok(Signature { status: status.to_string(), signer: some(), key: some() })
}

/// How two refs stand to each other.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Relation {
    pub from_oid: String,
    pub to_oid: String,
    pub merge_base: Option<String>,
    /// Commits only `to` has, newest first, and only `from` has.
    pub only_to: Vec<super::graph::CommitInfo>,
    pub only_from: Vec<super::graph::CommitInfo>,
    /// How many there are of each: the lists stop at three hundred.
    pub to_count: usize,
    pub from_count: usize,
}

pub fn relation(path: &str, from: &str, to: &str) -> Result<Relation, String> {
    let repo = open(path)?;
    let (a, b) = (commit_of(&repo, from)?.id(), commit_of(&repo, to)?.id());
    let (from_count, to_count) = repo.graph_ahead_behind(a, b).map_err(text)?;
    Ok(Relation {
        to_count,
        from_count,
        merge_base: repo.merge_base(a, b).ok().map(|id| id.to_string()),
        only_to: super::graph::between(&repo, a, b, 300)?,
        only_from: super::graph::between(&repo, b, a, 300)?,
        from_oid: a.to_string(),
        to_oid: b.to_string(),
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Site {
    Github,
    Gitlab,
    Bitbucket,
    Azure,
}

/// Which known site a remote is on, its host and the path of the repository there. Built from the parts
/// of the URL that name the repository: never its user, password or port.
fn site_of(remote: &str) -> Option<(Site, String, String)> {
    let (host, repo) = match url::Url::parse(remote) {
        Ok(url) if matches!(url.scheme(), "http" | "https" | "ssh" | "git") => {
            (url.host_str()?.to_string(), url.path().to_string())
        }
        Ok(_) => return None,
        // `git@host:owner/name.git`
        Err(_) => {
            let (left, path) = remote.split_once(':')?;
            let host = left.rsplit('@').next()?;
            if host.len() < 3 || host.contains(['/', '\\']) {
                return None;
            }
            (host.to_string(), format!("/{path}"))
        }
    };
    let host = host.to_lowercase();
    let repo = repo.trim_matches('/').trim_end_matches(".git").to_string();
    if repo.is_empty() || repo.contains("..") || repo.contains(['?', '#', ' ']) {
        return None;
    }
    let is = |name: &str| {
        host == format!("{name}.com") || host == format!("{name}.org") || host.starts_with(&format!("{name}."))
    };
    if is("github") {
        Some((Site::Github, host, repo))
    } else if is("gitlab") {
        Some((Site::Gitlab, host, repo))
    } else if is("bitbucket") {
        Some((Site::Bitbucket, host, repo))
    } else if host == "ssh.dev.azure.com" {
        // `v3/<org>/<project>/<repo>`
        let mut parts = repo.strip_prefix("v3/")?.splitn(3, '/');
        let repo = format!("{}/{}/_git/{}", parts.next()?, parts.next()?, parts.next()?);
        Some((Site::Azure, "dev.azure.com".into(), repo))
    } else if host == "dev.azure.com" || (host.ends_with(".visualstudio.com") && !host.starts_with("ssh.")) {
        Some((Site::Azure, host, repo))
    } else {
        None
    }
}

/// The page of a commit or a branch on the remote's site, for the sites whose addresses are known, and
/// only ever `https`.
pub fn web_url(remote: &str, oid: Option<&str>, branch: Option<&str>) -> Option<String> {
    let (site, host, repo) = site_of(remote)?;
    let slashed = branch.map(|b| b.split('/').map(encode).collect::<Vec<_>>().join("/"));
    let tail = match (site, oid, slashed) {
        (Site::Github, Some(o), _) => format!("/commit/{o}"),
        (Site::Github, _, Some(b)) => format!("/tree/{b}"),
        (Site::Gitlab, Some(o), _) => format!("/-/commit/{o}"),
        (Site::Gitlab, _, Some(b)) => format!("/-/tree/{b}"),
        (Site::Bitbucket, Some(o), _) => format!("/commits/{o}"),
        (Site::Bitbucket, _, Some(b)) => format!("/branch/{b}"),
        (Site::Azure, Some(o), _) => format!("/commit/{o}"),
        (Site::Azure, _, Some(_)) => format!("?version=GB{}", encode(branch?)),
        _ => return None,
    };
    https(&host, &repo, &tail)
}

/// The page where the site asks for the title and the reviewers of a pull request from `branch`.
pub fn pull_request_url(remote: &str, branch: &str) -> Option<String> {
    let (site, host, repo) = site_of(remote)?;
    let one = encode(branch);
    let tail = match site {
        Site::Github => format!("/compare/{}?expand=1", branch.split('/').map(encode).collect::<Vec<_>>().join("/")),
        Site::Gitlab => format!("/-/merge_requests/new?merge_request%5Bsource_branch%5D={one}"),
        Site::Bitbucket => format!("/pull-requests/new?source={one}"),
        Site::Azure => format!("/pullrequestcreate?sourceRef={one}"),
    };
    https(&host, &repo, &tail)
}

fn https(host: &str, repo: &str, tail: &str) -> Option<String> {
    url::Url::parse(&format!("https://{host}/{repo}{tail}")).ok().map(|u| u.to_string())
}

fn encode(part: &str) -> String {
    url::form_urlencoded::byte_serialize(part.as_bytes()).collect::<String>().replace('+', "%20")
}

/// What a rule would do before it is written.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IgnorePreview {
    /// The file that would change, and what it would say.
    pub file: String,
    pub before: String,
    pub after: String,
    /// New files that would leave the list.
    pub hides: Vec<String>,
    /// Files the pattern matches that git already follows: a rule does nothing to those.
    pub tracked: Vec<String>,
}

fn ignore_file(repo: &Repository, shared: bool) -> Result<std::path::PathBuf, String> {
    if shared {
        repo.workdir().map(|w| w.join(".gitignore")).ok_or_else(|| "bare repository".to_string())
    } else {
        Ok(super::features::common_dir(repo).join("info").join("exclude"))
    }
}

/// `shared` is the repository's `.gitignore`, which everyone gets; otherwise `.git/info/exclude`,
/// which stays on this machine.
pub fn ignore_preview(path: &str, pattern: &str, shared: bool) -> Result<IgnorePreview, String> {
    let pattern = pattern.trim();
    if pattern.is_empty() || pattern.contains(['\n', '\r', '\0']) {
        return Err("INVALID_NAME: ".to_string());
    }
    let repo = open(path)?;
    let file = ignore_file(&repo, shared)?;
    let before = std::fs::read_to_string(&file).unwrap_or_default();
    let eol = if before.contains("\r\n") { "\r\n" } else { "\n" };
    let gap = if before.is_empty() || before.ends_with('\n') { "" } else { eol };
    let after = if before.lines().any(|l| l.trim() == pattern) {
        before.clone()
    } else {
        format!("{before}{gap}{pattern}{eol}")
    };
    let status = super::repo::get_status(path)?;
    // Asked of the rules in memory: nothing is written to find out.
    repo.add_ignore_rule(pattern).map_err(text)?;
    let hides = status
        .untracked
        .into_iter()
        .map(|f| f.path)
        .filter(|f| repo.is_path_ignored(Path::new(f)).unwrap_or(false))
        .collect();
    let tracked = repo
        .index()
        .map_err(text)?
        .iter()
        .map(|e| String::from_utf8_lossy(&e.path).into_owned())
        .filter(|f| repo.is_path_ignored(Path::new(f)).unwrap_or(false))
        .take(200)
        .collect();
    let _ = repo.clear_ignore_rules();
    Ok(IgnorePreview { file: file.to_string_lossy().into_owned(), before, after, hides, tracked })
}

/// Writes a rule, if the file is still the one that was shown.
pub fn ignore_add(path: &str, pattern: &str, shared: bool, before: &str) -> Result<(), String> {
    let preview = ignore_preview(path, pattern, shared)?;
    if preview.before != before {
        return Err("FILE_CHANGED: ".to_string());
    }
    if let Some(dir) = Path::new(&preview.file).parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&preview.file, preview.after).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_sites_get_a_page_and_nothing_else_does() {
        let oid = "959bda659170bedcd5218ee61c762da804d0f646";
        let of = |remote: &str| web_url(remote, Some(oid), None);
        assert_eq!(of("git@github.com:a/b.git").unwrap(), format!("https://github.com/a/b/commit/{oid}"));
        assert_eq!(of("https://ana:token@github.com/a/b.git").unwrap(), format!("https://github.com/a/b/commit/{oid}"));
        assert_eq!(
            of("https://gitlab.example.org/g/s/b.git").unwrap(),
            format!("https://gitlab.example.org/g/s/b/-/commit/{oid}")
        );
        assert_eq!(
            of("https://dev.azure.com/org/P%20x/_git/r").unwrap(),
            format!("https://dev.azure.com/org/P%20x/_git/r/commit/{oid}")
        );
        assert_eq!(
            of("git@ssh.dev.azure.com:v3/org/P/r").unwrap(),
            format!("https://dev.azure.com/org/P/_git/r/commit/{oid}")
        );
        assert_eq!(
            web_url("https://github.com/a/b", None, Some("feature/a b#1")).unwrap(),
            "https://github.com/a/b/tree/feature/a%20b%231"
        );
        for bad in [
            "/srv/repo.git",
            "file:///srv/repo.git",
            "C:\\repos\\a",
            "https://unknown.example/a/b",
            "https://github.com/",
            "ext::sh",
        ] {
            assert_eq!(of(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_pull_request_is_asked_for_where_each_site_does() {
        let of = |remote: &str| pull_request_url(remote, "feature/a b").unwrap();
        assert_eq!(of("git@github.com:a/b.git"), "https://github.com/a/b/compare/feature/a%20b?expand=1");
        assert_eq!(
            of("https://gitlab.example.org/g/s/b.git"),
            "https://gitlab.example.org/g/s/b/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2Fa%20b"
        );
        assert_eq!(
            of("https://bitbucket.org/a/b"),
            "https://bitbucket.org/a/b/pull-requests/new?source=feature%2Fa%20b"
        );
        assert_eq!(
            of("https://ana:token@dev.azure.com/org/P%20x/_git/r"),
            "https://dev.azure.com/org/P%20x/_git/r/pullrequestcreate?sourceRef=feature%2Fa%20b"
        );
        assert_eq!(pull_request_url("https://unknown.example/a/b", "x"), None);
    }

    fn repo() -> (tempfile::TempDir, String) {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "t").unwrap();
        config.set_str("user.email", "t@example.invalid").unwrap();
        config.set_bool("core.autocrlf", false).unwrap();
        let path = dir.path().to_str().unwrap().to_string();
        (dir, path)
    }

    #[test]
    fn a_rename_is_one_file_in_a_commit() {
        let (dir, path) = repo();
        std::fs::write(dir.path().join("old name.txt"), "a\nb\nc\nd\n").unwrap();
        crate::git::diff::stage_all(&path).unwrap();
        crate::git::diff::commit(&path, "one", None, None).unwrap();
        std::fs::rename(dir.path().join("old name.txt"), dir.path().join("ñandú.txt")).unwrap();
        crate::git::diff::stage_all(&path).unwrap();
        let staged = files(&path, &Source::Staged).unwrap();
        assert_eq!(staged.files.len(), 1);
        let oid = crate::git::diff::commit(&path, "two", None, None).unwrap();
        let source = Source::Commit { oid, parent: None };
        let list = files(&path, &source).unwrap();
        assert_eq!(
            (list.files[0].status.as_str(), list.files[0].old_path.as_deref()),
            ("renamed", Some("old name.txt"))
        );
        let one = file(&path, &source, "ñandú.txt", Some("old name.txt"), &FileDiffOptions::default()).unwrap();
        assert_eq!(one.diff.unwrap().status, "renamed");
        let history = crate::git::graph::file_history(&path, "ñandú.txt", 10).unwrap();
        let names: Vec<&str> = history.iter().map(|h| h.path.as_str()).collect();
        assert_eq!(names, ["ñandú.txt", "old name.txt"]);
    }

    #[test]
    fn a_rule_is_shown_before_it_is_written() {
        let (dir, path) = repo();
        std::fs::write(dir.path().join("a.log"), "x").unwrap();
        std::fs::write(dir.path().join("b.log"), "x").unwrap();
        crate::git::diff::stage_file(&path, "b.log").unwrap();
        let preview = ignore_preview(&path, "*.log", true).unwrap();
        assert_eq!(
            (preview.hides.as_slice(), preview.tracked.as_slice()),
            (&["a.log".to_string()][..], &["b.log".to_string()][..])
        );
        assert!(!dir.path().join(".gitignore").exists());
        std::fs::write(dir.path().join(".gitignore"), "other\n").unwrap();
        assert!(ignore_add(&path, "*.log", true, &preview.before).unwrap_err().starts_with("FILE_CHANGED"));
        let preview = ignore_preview(&path, "*.log", true).unwrap();
        ignore_add(&path, "*.log", true, &preview.before).unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join(".gitignore")).unwrap(), "other\n*.log\n");
    }
}
