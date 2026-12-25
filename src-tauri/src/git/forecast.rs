//! Whether joining histories would stop at a conflict, worked out in memory: no file, index, ref or
//! object of the repository changes. Git's own merge may still find a way this one does not, so what
//! it says is a warning and never a refusal.

use git2::{Commit, MergeOptions, Oid, Repository, Tree};
use serde::{Deserialize, Serialize};

use super::repo::{commit_of, open};

/// More than these are not walked: the answer has to be there before the dialog opens.
const MOST: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Joining {
    /// All of `with` into `onto`, once.
    Merge,
    /// The commits one by one, in the order they come.
    Pick,
    /// Taken away one by one, in the order they come.
    Revert,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Forecast {
    /// `clean`, `conflicts`, or `unknown` when it could not be worked out.
    pub state: String,
    pub files: Vec<String>,
    /// The commit it would stop at.
    pub at: Option<String>,
}

fn text(e: git2::Error) -> String {
    e.message().to_string()
}

fn unknown() -> Forecast {
    Forecast { state: "unknown".into(), files: vec![], at: None }
}

pub fn forecast(path: &str, onto: &str, with: &[String], joining: Joining) -> Result<Forecast, String> {
    let repo = open(path)?;
    if with.is_empty() || with.len() > MOST {
        return Ok(unknown());
    }
    // The trees in between are written somewhere that goes away with this handle.
    let odb = repo.odb().map_err(text)?;
    odb.add_new_mempack_backend(1000).map_err(text)?;
    let onto = commit_of(&repo, onto)?;
    let mut now = onto.tree().map_err(text)?;
    for rev in with {
        let commit = commit_of(&repo, rev)?;
        let (base, theirs) = match joining {
            Joining::Merge => {
                let Ok(base) = repo.merge_base(onto.id(), commit.id()) else { return Ok(unknown()) };
                (tree_of(&repo, base)?, commit.tree().map_err(text)?)
            }
            // Which side of a merge is the one that counts is still to be asked.
            _ if commit.parent_count() > 1 => return Ok(unknown()),
            Joining::Pick => (before(&repo, &commit)?, commit.tree().map_err(text)?),
            Joining::Revert => (commit.tree().map_err(text)?, before(&repo, &commit)?),
        };
        let mut options = MergeOptions::new();
        options.find_renames(true);
        let mut index = repo.merge_trees(&base, &now, &theirs, Some(&options)).map_err(text)?;
        if index.has_conflicts() {
            let mut files: Vec<String> = index
                .conflicts()
                .map_err(text)?
                .flatten()
                .filter_map(|c| c.our.or(c.their).or(c.ancestor))
                .map(|e| String::from_utf8_lossy(&e.path).into_owned())
                .collect();
            files.sort();
            files.dedup();
            let at = (joining != Joining::Merge).then(|| commit.id().to_string());
            return Ok(Forecast { state: "conflicts".into(), files, at });
        }
        now = repo.find_tree(index.write_tree_to(&repo).map_err(text)?).map_err(text)?;
    }
    Ok(Forecast { state: "clean".into(), files: vec![], at: None })
}

fn tree_of(repo: &Repository, oid: Oid) -> Result<Tree<'_>, String> {
    repo.find_commit(oid).and_then(|c| c.tree()).map_err(text)
}

/// What there was before a commit: nothing, for the first one.
fn before<'r>(repo: &'r Repository, commit: &Commit) -> Result<Tree<'r>, String> {
    match commit.parent_id(0) {
        Ok(parent) => tree_of(repo, parent),
        Err(_) => {
            let empty = repo.treebuilder(None).and_then(|b| b.write()).map_err(text)?;
            repo.find_tree(empty).map_err(text)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn says_where_it_would_stop_and_writes_nothing() {
        let w = World::new();
        w.commit("a.txt", "1\n2\n3\n", "base");
        w.git(&["branch", "other"]);
        w.commit("a.txt", "1\nmine\n3\n", "mine");
        let mine = w.head();
        w.git(&["switch", "-q", "other"]);
        w.commit("b.txt", "b\n", "apart");
        let apart = w.head();
        w.commit("a.txt", "1\ntheirs\n3\n", "theirs");
        let theirs = w.head();
        let before = w.git(&["count-objects"]);
        let path = w.path();
        let merge = forecast(path, &mine, std::slice::from_ref(&theirs), Joining::Merge).unwrap();
        assert_eq!(
            (merge.state.as_str(), merge.files.as_slice(), merge.at),
            ("conflicts", &["a.txt".to_string()][..], None)
        );
        let picks = forecast(path, &mine, &[apart.clone(), theirs.clone()], Joining::Pick).unwrap();
        assert_eq!((picks.state.as_str(), picks.at.as_deref()), ("conflicts", Some(theirs.as_str())));
        assert_eq!(forecast(path, &mine, &[apart], Joining::Pick).unwrap().state, "clean");
        assert_eq!(forecast(path, &theirs, std::slice::from_ref(&theirs), Joining::Revert).unwrap().state, "clean");
        assert_eq!(w.git(&["count-objects"]), before);
        assert_eq!(w.git(&["status", "--porcelain"]), "");
    }
}
