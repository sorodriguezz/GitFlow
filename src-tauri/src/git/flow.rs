//! The branches of git-flow, under the same keys of the repository's configuration that the `git flow`
//! command and other clients use: what is set up in one is set up in the others. The command itself is
//! neither needed nor installed.

use git2::{BranchType, ConfigLevel, Repository};
use serde::{Deserialize, Serialize};

use super::repo::open;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Flow {
    /// What is published. Its key says `master` whatever the branch is called.
    pub main: String,
    pub develop: String,
    pub feature: String,
    pub release: String,
    pub hotfix: String,
    /// Before the version, in the name of a tag.
    pub version_tag: String,
}

const KEYS: [&str; 6] = [
    "gitflow.branch.master",
    "gitflow.branch.develop",
    "gitflow.prefix.feature",
    "gitflow.prefix.release",
    "gitflow.prefix.hotfix",
    "gitflow.prefix.versiontag",
];

fn text(e: git2::Error) -> String {
    e.message().to_string()
}

pub fn read(repo: &Repository) -> Option<Flow> {
    let config = repo.config().ok()?.snapshot().ok()?;
    let get = |key: &str| config.get_string(key).ok();
    Some(Flow {
        main: get(KEYS[0]).filter(|v| !v.is_empty())?,
        develop: get(KEYS[1]).filter(|v| !v.is_empty())?,
        feature: get(KEYS[2]).unwrap_or_else(|| "feature/".into()),
        release: get(KEYS[3]).unwrap_or_else(|| "release/".into()),
        hotfix: get(KEYS[4]).unwrap_or_else(|| "hotfix/".into()),
        version_tag: get(KEYS[5]).unwrap_or_default(),
    })
}

pub fn get(path: &str) -> Result<Option<Flow>, String> {
    Ok(read(&open(path)?))
}

/// Writes it down in this repository, and makes the branch for the work under way if there is none.
pub fn set_up(path: &str, flow: &Flow) -> Result<(), String> {
    let repo = open(path)?;
    let values = [&flow.main, &flow.develop, &flow.feature, &flow.release, &flow.hotfix, &flow.version_tag]
        .map(|v| v.trim().to_string());
    super::branch::check_name(&values[0])?;
    super::branch::check_name(&values[1])?;
    if values[0] == values[1] {
        return Err(format!("INVALID_NAME: {}", values[1]));
    }
    for prefix in &values[2..5] {
        super::branch::check_name(&format!("{prefix}x"))?;
    }
    if !values[5].is_empty() {
        super::branch::check_name(&format!("{}1", values[5]))?;
    }
    repo.find_branch(&values[0], BranchType::Local).map_err(|_| format!("NO_BRANCH: {}", values[0]))?;
    if repo.find_branch(&values[1], BranchType::Local).is_err() {
        super::branch::create_branch(path, &values[1], Some(format!("refs/heads/{}", values[0])))?;
    }
    let mut config = repo.config().and_then(|c| c.open_level(ConfigLevel::Local)).map_err(text)?;
    for (key, value) in KEYS.iter().zip(&values) {
        config.set_str(key, value).map_err(text)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    #[test]
    fn is_kept_where_the_command_keeps_it() {
        let w = World::new();
        w.commit("a.txt", "1\n", "base");
        w.git(&["branch", "-M", "main"]);
        assert_eq!(get(w.path()).unwrap(), None);
        let flow = Flow {
            main: "main".into(),
            develop: "develop".into(),
            feature: "feature/".into(),
            release: "release/".into(),
            hotfix: "hotfix/".into(),
            version_tag: "v".into(),
        };
        assert!(set_up(w.path(), &Flow { main: "gone".into(), ..flow.clone() }).unwrap_err().starts_with("NO_BRANCH"));
        assert!(set_up(w.path(), &Flow { feature: "a b/".into(), ..flow.clone() }).is_err());
        assert_eq!(w.git(&["branch", "--list", "develop"]), "");
        set_up(w.path(), &flow).unwrap();
        assert_eq!(get(w.path()).unwrap(), Some(flow));
        assert_eq!(w.git(&["config", "--local", "gitflow.branch.master"]), "main");
        assert_eq!(w.git(&["rev-parse", "develop"]), w.head());
    }
}
