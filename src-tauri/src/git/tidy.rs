//! Branches that may have done their work: joined, joined as a single commit, or left without the
//! remote one they followed. Told, with the reason; whoever is asking decides.

use git2::{BranchType, Commit, DiffOptions, Oid, Repository};
use serde::Serialize;

use super::repo::{commit_of, open};

/// How far back a squash is looked for among the commits of the base.
const BACK: usize = 400;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TidyBranch {
    pub name: String,
    pub oid: String,
    pub summary: String,
    pub tip_time: i64,
    /// `merged`: the base has every commit. `contained`: it has the changes, as other commits — a squash
    /// or a rebase. `none`: it has something the base does not.
    pub joined: String,
    /// Commits the base does not have.
    pub ahead: usize,
    pub upstream: Option<String>,
    pub upstream_gone: bool,
    /// Why it cannot be deleted: `head`, `base`, `locked`, or `worktree` when that is not a folder that
    /// can go with it.
    pub kept: Option<String>,
    /// The other folder that is on it, which would go too.
    pub worktree: Option<String>,
}

fn text(e: git2::Error) -> String {
    e.message().to_string()
}

pub fn list(path: &str, base: &str) -> Result<Vec<TidyBranch>, String> {
    let repo = open(path)?;
    let base_commit = commit_of(&repo, base)?;
    let mut patches: Option<Vec<(Oid, Oid)>> = None;
    let worktrees = super::worktree::list(path)?;
    let mut out = Vec::new();
    for info in super::branch::list_branches(path)?.into_iter().filter(|b| !b.is_remote) {
        let Some(tip) = info.target.as_deref().and_then(|id| Oid::from_str(id).ok()) else { continue };
        let Ok(commit) = repo.find_commit(tip) else { continue };
        let (ahead, _) = repo.graph_ahead_behind(tip, base_commit.id()).map_err(text)?;
        let is_base = info.full_ref == base || info.name == base;
        let joined = if ahead == 0 {
            "merged"
        } else if contained(&repo, &base_commit, &commit, &mut patches).unwrap_or(false) {
            "contained"
        } else {
            "none"
        };
        let kept = if info.is_head {
            Some("head")
        } else if is_base {
            Some("base")
        } else if info.is_locked {
            Some("locked")
        } else if info.worktree.is_some()
            && !worktrees.iter().any(|w| w.branch.as_ref() == Some(&info.name) && w.free())
        {
            Some("worktree")
        } else {
            None
        };
        out.push(TidyBranch {
            summary: commit.summary().ok().flatten().unwrap_or("").to_string(),
            name: info.name,
            oid: tip.to_string(),
            tip_time: commit.time().seconds(),
            joined: joined.into(),
            ahead,
            upstream: info.upstream,
            upstream_gone: info.upstream_gone,
            kept: kept.map(str::to_string),
            worktree: info.worktree,
        });
    }
    out.sort_by_key(|b| b.tip_time);
    Ok(out)
}

/// The base already has what the branch changed. Either joining it again would change nothing, or one
/// commit of the base is the whole branch — which still holds when those lines changed again later.
fn contained(
    repo: &Repository,
    base: &Commit,
    tip: &Commit,
    patches: &mut Option<Vec<(Oid, Oid)>>,
) -> Result<bool, git2::Error> {
    let fork = repo.find_commit(repo.merge_base(base.id(), tip.id())?)?;
    // Commits that cancel each other out, or empty ones: nothing says that they are anywhere else.
    if fork.tree_id() == tip.tree_id() {
        return Ok(false);
    }
    let index = repo.merge_trees(&fork.tree()?, &base.tree()?, &tip.tree()?, None)?;
    if !index.has_conflicts() {
        let diff = repo.diff_tree_to_index(Some(&base.tree()?), Some(&index), None)?;
        if diff.deltas().len() == 0 {
            return Ok(true);
        }
    }
    let id = |from: &Commit, to: &Commit| -> Result<Oid, git2::Error> {
        let mut options = DiffOptions::new();
        repo.diff_tree_to_tree(Some(&from.tree()?), Some(&to.tree()?), Some(&mut options))?.patchid(None)
    };
    let whole = id(&fork, tip)?;
    if patches.is_none() {
        let mut walk = repo.revwalk()?;
        walk.push(base.id())?;
        let mut all = Vec::new();
        for oid in walk.take(BACK) {
            let commit = repo.find_commit(oid?)?;
            if commit.parent_count() == 1 {
                all.push((commit.id(), id(&commit.parent(0)?, &commit)?));
            }
        }
        *patches = Some(all);
    }
    for (oid, patch) in patches.iter().flatten() {
        if *patch == whole && repo.graph_descendant_of(*oid, fork.id())? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// The branch the others are joined to: the remote's own choice, or the usual names.
pub fn default_base(path: &str) -> Result<Option<String>, String> {
    let repo = open(path)?;
    let head = repo.find_reference("refs/remotes/origin/HEAD").ok();
    let told = head
        .and_then(|r| r.symbolic_target().ok().flatten().map(str::to_string))
        .and_then(|full| full.strip_prefix("refs/remotes/origin/").map(str::to_string));
    Ok(told
        .into_iter()
        .chain(["main", "master", "trunk", "develop"].map(String::from))
        .find(|name| repo.find_branch(name, BranchType::Local).is_ok())
        .map(|name| format!("refs/heads/{name}")))
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn a_squash_counts_as_joined_and_new_work_does_not() {
        let w = World::new();
        w.commit("a.txt", "1\n", "base");
        w.git(&["branch", "-M", "main"]);
        for name in ["merged", "squashed", "changed-after", "pending", "nothing"] {
            w.git(&["branch", name]);
        }
        w.git(&["switch", "-q", "squashed"]);
        w.commit("s.txt", "1\n", "one");
        w.commit("s.txt", "1\n2\n", "two");
        w.git(&["switch", "-q", "changed-after"]);
        w.commit("c.txt", "1\n", "one");
        w.commit("c.txt", "1\n2\n", "two");
        w.git(&["switch", "-q", "pending"]);
        w.commit("p.txt", "1\n", "one");
        w.git(&["switch", "-q", "nothing"]);
        w.git(&["commit", "-q", "--allow-empty", "-m", "empty"]);
        w.git(&["switch", "-q", "main"]);
        w.commit("m.txt", "m\n", "apart");
        for name in ["squashed", "changed-after"] {
            w.git(&["merge", "-q", "--squash", name]);
            w.git(&["commit", "-q", "-m", name]);
        }
        w.commit("c.txt", "1\nother\n", "later");
        assert_eq!(default_base(w.path()).unwrap().as_deref(), Some("refs/heads/main"));
        let all = list(w.path(), "refs/heads/main").unwrap();
        let of = |name: &str| all.iter().find(|b| b.name == name).unwrap();
        assert_eq!(of("merged").joined, "merged");
        assert_eq!(of("squashed").joined, "contained");
        assert_eq!(of("changed-after").joined, "contained");
        assert_eq!(of("pending").joined, "none");
        assert_eq!(of("nothing").joined, "none");
        assert_eq!(of("main").kept.as_deref(), Some("head"));
        assert_eq!(w.git(&["status", "--porcelain"]), "");
    }
}
