//! What of a branch the one it would go onto already has, although not as the same commits: what is left
//! when the branch it was over was joined by squash. Git compares commit by commit, and does not see it.

use std::collections::hash_map::{DefaultHasher, Entry};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{Hash, Hasher};

use git2::{Commit, Diff, DiffOptions, Error, MergeFileInput, Oid, Repository, Sort, Tree};
use serde::Serialize;

use super::cli;
use super::graph::CommitInfo;
use super::repo::{commit_of, open};

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RebaseScope {
    /// The commits of the branch that the other side does not have as such, oldest first.
    pub commits: Vec<CommitInfo>,
    /// How many of them, from the first, are there in another way.
    pub count: usize,
    /// Each of those is there by itself, and not all in one: git leaves them out alone.
    pub single: bool,
    /// Those of the branch on its upstream.
    pub published: usize,
    /// More of them seem to be there, but not as they were. Whoever is asking decides.
    pub like: Option<Like>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Like {
    /// How many, from the first.
    pub count: usize,
    pub short_id: String,
    pub summary: String,
    /// Lines changed in the branch, by file, that are not changed there.
    pub missing: Vec<Missing>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Missing {
    pub path: String,
    pub lines: usize,
}

/// More than any branch has: past it nothing is looked for.
const MOST: usize = 5000;
/// How far back a squash is looked for in the other side, since the branch left it.
const BACK: usize = 2000;
/// How many commits, from the first, are compared line by line with what they may have become.
const RESEMBLING: usize = 400;
/// How much of both has to be the same lines.
const ALIKE: f64 = 0.6;
/// And when the message says that it is them.
const NAMED: f64 = 0.2;

type File = Option<(Oid, i32)>;
type Files = BTreeMap<Vec<u8>, File>;

pub fn rebase_scope(path: &str, onto: &str, branch: &str) -> Result<RebaseScope, String> {
    let text = |e: Error| e.message().to_string();
    let repo = open(path)?;
    let onto = commit_of(&repo, onto)?;
    let tip = commit_of(&repo, branch)?;
    let mut commits = super::graph::between(&repo, onto.id(), tip.id(), MOST + 1)?;
    commits.reverse();
    let upstream = repo
        .resolve_reference_from_short_name(branch)
        .ok()
        .filter(|r| r.is_branch())
        .and_then(|r| git2::Branch::wrap(r).upstream().ok()?.get().target());
    let on_upstream = |c: &CommitInfo, up: Oid| {
        Oid::from_str(&c.id).is_ok_and(|id| id == up || repo.graph_descendant_of(up, id).unwrap_or(false))
    };
    // Up to one that is there, all before it are.
    let published = upstream.and_then(|up| commits.iter().rposition(|c| on_upstream(c, up))).map_or(0, |last| last + 1);
    let mut scope = RebaseScope { published, ..Default::default() };
    let fork = repo.merge_base(onto.id(), tip.id()).ok();
    let straight = commits.len() <= MOST && commits.iter().all(|c| c.parent_ids.len() == 1);
    if let Some(fork) = fork.filter(|fork| straight && *fork != onto.id()) {
        let mine: Vec<Commit> = commits
            .iter()
            .map(|c| repo.find_commit(Oid::from_str(&c.id)?))
            .collect::<Result<_, Error>>()
            .map_err(text)?;
        let look = Look::new(&repo, &repo.find_commit(fork).map_err(text)?, &onto, &mine).map_err(text)?;
        scope.count = look.same().map_err(text)?;
        if scope.count > 0 {
            let there = &commits[scope.count - 1].id;
            let same = cli::run_in(path, &["cherry", &onto.id().to_string(), there], &[])?;
            scope.single = same.success && same.stdout.lines().all(|line| line.starts_with('-'));
        }
        scope.like = look.alike(scope.count).map_err(text)?;
    }
    scope.commits = commits;
    Ok(scope)
}

struct Look<'r> {
    repo: &'r Repository,
    fork: Tree<'r>,
    onto: Tree<'r>,
    mine: &'r [Commit<'r>],
    /// Each file of the branch's first commits as it was after each one, where it is not what it was at
    /// the fork.
    after: Vec<Files>,
    /// The commits of the other side since the fork that change the same files, newest first.
    theirs: Vec<(Commit<'r>, HashSet<Vec<u8>>)>,
}

fn file(tree: &Tree, path: &[u8]) -> File {
    let path = std::str::from_utf8(path).ok()?;
    tree.get_path(std::path::Path::new(path)).ok().map(|e| (e.id(), e.filemode()))
}

fn paths(diff: &Diff) -> HashSet<Vec<u8>> {
    diff.deltas().filter_map(|d| d.new_file().path_bytes().map(<[u8]>::to_vec)).collect()
}

fn lines_of(bag: &HashMap<u64, usize>) -> usize {
    bag.values().sum()
}

impl<'r> Look<'r> {
    fn new(repo: &'r Repository, fork: &Commit<'r>, onto: &Commit<'r>, mine: &'r [Commit<'r>]) -> Result<Self, Error> {
        let (fork_tree, onto_tree) = (fork.tree()?, onto.tree()?);
        let mut after: Vec<Files> = Vec::new();
        let mut now = Files::new();
        let mut before = fork.tree()?;
        for commit in mine {
            let tree = commit.tree()?;
            for path in paths(&repo.diff_tree_to_tree(Some(&before), Some(&tree), None)?) {
                let is = file(&tree, &path);
                if is == file(&fork_tree, &path) {
                    now.remove(&path);
                } else {
                    now.insert(path, is);
                }
            }
            after.push(now.clone());
            before = tree;
        }
        let ever: HashSet<&Vec<u8>> = after.iter().flat_map(|files| files.keys()).collect();
        let mut walk = repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL)?;
        walk.push(onto.id())?;
        walk.hide(fork.id())?;
        let mut theirs = Vec::new();
        for oid in walk.take(BACK) {
            let commit = repo.find_commit(oid?)?;
            if commit.parent_count() != 1 {
                continue;
            }
            let diff = repo.diff_tree_to_tree(Some(&commit.parent(0)?.tree()?), Some(&commit.tree()?), None)?;
            let changed = paths(&diff);
            if changed.iter().any(|path| ever.contains(path)) {
                theirs.push((commit, changed));
            }
        }
        Ok(Look { repo, fork: fork_tree, onto: onto_tree, mine, after, theirs })
    }

    /// Joining `is` to what the other side has of that file would change nothing.
    fn there(&self, path: &[u8], is: File) -> Result<bool, Error> {
        let has = file(&self.onto, path);
        if has == is {
            return Ok(true);
        }
        let (Some(was), Some(is), Some(has)) = (file(&self.fork, path), is, has) else { return Ok(false) };
        if is.1 != has.1 && is.1 != was.1 {
            return Ok(false);
        }
        if is.0 == has.0 || is.0 == was.0 {
            return Ok(true);
        }
        let [Ok(was), Ok(ours), Ok(theirs)] = [was.0, has.0, is.0].map(|id| self.repo.find_blob(id)) else {
            return Ok(false);
        };
        if was.is_binary() || ours.is_binary() || theirs.is_binary() {
            return Ok(false);
        }
        let mut sides = [MergeFileInput::new(), MergeFileInput::new(), MergeFileInput::new()];
        for (side, blob) in sides.iter_mut().zip([&was, &ours, &theirs]) {
            side.content(blob.content());
        }
        let joined = git2::merge_file(&sides[0], &sides[1], &sides[2], None)?;
        Ok(joined.is_automergeable() && joined.content() == ours.content())
    }

    fn untouched(&self, path: &[u8]) -> bool {
        file(&self.onto, path) == file(&self.fork, path)
    }

    /// Up to which commit the other side has it all: joining it again would change nothing, or one commit
    /// there is all of it, which still holds when those lines changed again later.
    fn same(&self) -> Result<usize, Error> {
        let mut known: HashMap<(&[u8], File), bool> = HashMap::new();
        let mut best = 0;
        for (at, files) in self.after.iter().enumerate() {
            let mut all = !files.is_empty();
            for (path, is) in files {
                let there = match known.entry((path, *is)) {
                    Entry::Occupied(told) => *told.get(),
                    Entry::Vacant(slot) => *slot.insert(self.there(path, *is)?),
                };
                if !there {
                    all = false;
                    break;
                }
            }
            if all {
                best = at + 1;
            }
        }
        let mut by_paths: HashMap<Vec<&Vec<u8>>, Vec<usize>> = HashMap::new();
        for (at, files) in self.after.iter().enumerate().skip(best) {
            // What was taken back there is not there.
            if !files.is_empty() && !files.keys().any(|path| self.untouched(path)) {
                by_paths.entry(files.keys().collect()).or_default().push(at);
            }
        }
        let mut ids: HashMap<usize, Oid> = HashMap::new();
        for (commit, changed) in &self.theirs {
            let mut changed: Vec<&Vec<u8>> = changed.iter().collect();
            changed.sort();
            let Some(places) = by_paths.get(&changed) else { continue };
            let one = self.repo.diff_tree_to_tree(Some(&commit.parent(0)?.tree()?), Some(&commit.tree()?), None)?;
            let one = one.patchid(None)?;
            for at in places.iter().rev().take_while(|at| **at >= best) {
                let id = match ids.entry(*at) {
                    Entry::Occupied(told) => *told.get(),
                    Entry::Vacant(slot) => {
                        let tree = self.mine[*at].tree()?;
                        *slot.insert(self.repo.diff_tree_to_tree(Some(&self.fork), Some(&tree), None)?.patchid(None)?)
                    }
                };
                if id == one {
                    best = at + 1;
                    break;
                }
            }
        }
        Ok(best)
    }

    /// The lines changed between two trees, by what they say: where they are and how they are indented
    /// does not count, nor the ones with nothing in them.
    fn lines(
        &self,
        from: &Tree,
        to: &Tree,
        only: Option<&Files>,
    ) -> Result<BTreeMap<Vec<u8>, HashMap<u64, usize>>, Error> {
        let mut options = DiffOptions::new();
        options.context_lines(0);
        if let Some(files) = only {
            options.disable_pathspec_match(true);
            files.keys().for_each(|path| {
                options.pathspec(path.as_slice());
            });
        }
        let mut out: BTreeMap<Vec<u8>, HashMap<u64, usize>> = BTreeMap::new();
        self.repo.diff_tree_to_tree(Some(from), Some(to), Some(&mut options))?.foreach(
            &mut |_, _| true,
            None,
            None,
            Some(&mut |delta, _, line| {
                let said = line.content().trim_ascii();
                if let (Some(path), '+' | '-', 3..) = (delta.new_file().path_bytes(), line.origin(), said.len()) {
                    let mut hash = DefaultHasher::new();
                    (path, line.origin(), said).hash(&mut hash);
                    *out.entry(path.to_vec()).or_default().entry(hash.finish()).or_default() += 1;
                }
                true
            }),
        )?;
        Ok(out)
    }

    /// The commits, more than `sure`, that one of the other side says to be, or looks like, without being
    /// the same.
    fn alike(&self, sure: usize) -> Result<Option<Like>, Error> {
        let flat = |by: BTreeMap<Vec<u8>, HashMap<u64, usize>>| -> HashMap<u64, usize> {
            by.into_values().flatten().collect()
        };
        let mut bags: Vec<HashMap<u64, usize>> = Vec::new();
        for (commit, files) in self.mine.iter().zip(&self.after).take(RESEMBLING) {
            bags.push(flat(self.lines(&self.fork, &commit.tree()?, Some(files))?));
        }
        let mut best: Option<(f64, usize, &Commit)> = None;
        for (commit, changed) in &self.theirs {
            let named = named(commit, self.mine);
            let theirs = flat(self.lines(&commit.parent(0)?.tree()?, &commit.tree()?, None)?);
            let size = lines_of(&theirs);
            let mut own: Option<(f64, usize)> = None;
            for (at, bag) in bags.iter().enumerate() {
                let most = lines_of(bag).max(size);
                let told = named == at + 1;
                let enough = if told { NAMED } else { ALIKE };
                if most == 0 || (lines_of(bag).min(size) as f64) < enough * most as f64 {
                    continue;
                }
                let both: usize = bag.iter().map(|(line, n)| theirs.get(line).map_or(0, |m| *n.min(m))).sum();
                let score = both as f64 / (lines_of(bag) + size - both) as f64;
                // A couple of lines in common are nobody's.
                if score < enough || (both < 3 && !told) {
                    continue;
                }
                let score = score + if told { 1.0 } else { 0.0 };
                if own.is_none_or(|(top, last)| score > top || (score == top && last >= sure)) {
                    own = Some((score, at));
                }
            }
            // One that is best explained by what is surely there says nothing of the rest.
            let Some((score, at)) = own.filter(|(_, at)| *at >= sure) else { continue };
            // Taken back there, it is not there.
            let gone = self.after[at].keys().filter(|path| changed.contains(*path)).all(|path| self.untouched(path));
            if !gone && best.is_none_or(|(top, last, _)| score > top || (score == top && at > last)) {
                best = Some((score, at, commit));
            }
        }
        let Some((_, at, commit)) = best else { return Ok(None) };
        let theirs = self.lines(&commit.parent(0)?.tree()?, &commit.tree()?, None)?;
        let missing = self
            .lines(&self.fork, &self.mine[at].tree()?, Some(&self.after[at]))?
            .into_iter()
            .map(|(path, bag)| {
                let there = theirs.get(&path);
                let lines = bag
                    .iter()
                    .map(|(line, n)| n.saturating_sub(there.and_then(|t| t.get(line)).copied().unwrap_or(0)))
                    .sum();
                Missing { path: String::from_utf8_lossy(&path).into_owned(), lines }
            })
            .filter(|one| one.lines > 0)
            .collect();
        let id = commit.as_object().short_id()?;
        Ok(Some(Like {
            count: at + 1,
            short_id: String::from_utf8_lossy(&id).into_owned(),
            summary: commit.summary()?.unwrap_or("").to_string(),
            missing,
        }))
    }
}

/// How many of the first commits a message says it joins: git lists their ids, the sites their subjects;
/// one alone keeps its own, with the number of the pull request.
fn named(commit: &Commit, mine: &[Commit]) -> usize {
    let whole = String::from_utf8_lossy(commit.message_bytes()).into_owned();
    let (title, body) = whole.split_once('\n').unwrap_or((&whole, ""));
    let by_id = mine.iter().take_while(|c| body.contains(&c.id().to_string())).count();
    let subject = |c: &Commit| c.summary().ok().flatten().unwrap_or("").to_string();
    let lines: HashSet<&str> = body.lines().map(|line| line.trim_start_matches(['*', '-', ' ']).trim_end()).collect();
    let by_subject = mine.iter().take_while(|c| lines.contains(subject(c).as_str())).count();
    let title = title.rsplit_once(" (#").map_or(title, |(name, _)| name).trim();
    let alone = mine.first().is_some_and(|c| subject(c) == title);
    by_id.max(by_subject).max(usize::from(alone))
}

#[cfg(test)]
mod tests {
    use super::super::testing::World;
    use super::*;

    const LINES: &str = "alpha\nbravo\ncharlie\ndelta\necho\nfoxtrot\ngolf\nhotel\n";

    fn scope(w: &World) -> RebaseScope {
        rebase_scope(w.path(), "main", "top").unwrap()
    }

    fn start() -> World {
        let w = World::new();
        w.commit("a.txt", LINES, "base");
        w.git(&["branch", "-M", "main"]);
        w.git(&["switch", "-q", "-c", "top"]);
        w
    }

    #[test]
    fn however_many_there_are() {
        let w = start();
        for n in 0..90 {
            w.commit("a.txt", &format!("{LINES}{n}\n"), &format!("low {n}"));
        }
        w.commit("b.txt", "1\n", "mine");
        w.git(&["switch", "-q", "main"]);
        w.commit("other.txt", "1\n", "apart");
        w.git(&["merge", "-q", "--squash", "top~1"]);
        w.git(&["commit", "-q", "-m", "low"]);
        w.commit("a.txt", &format!("{LINES}later\n"), "later");
        let found = scope(&w);
        assert_eq!((found.count, found.single, found.like.is_some(), found.commits.len()), (90, false, false, 91));
    }

    #[test]
    fn what_comes_after_is_not_taken_for_it() {
        let w = start();
        w.commit("a.txt", &LINES.replace("bravo", "BRAVO one").replace("echo", "ECHO two"), "low");
        w.commit("a.txt", &LINES.replace("bravo", "BRAVO one").replace("echo", "ECHO mine"), "mine");
        w.commit("b.txt", "one more\n", "mine too");
        w.git(&["switch", "-q", "main"]);
        w.git(&["merge", "-q", "--squash", "top~2"]);
        w.git(&["commit", "-q", "-m", "in one"]);
        let found = scope(&w);
        assert_eq!((found.count, found.like.is_none()), (1, true));
    }

    #[test]
    fn one_that_was_touched_up_is_told_as_such() {
        let w = start();
        w.commit("a.txt", &LINES.replace("bravo", "BRAVO one"), "low one");
        w.commit("b.txt", "first line\nsecond line\nthird line\nfourth line\n", "low two");
        w.commit("a.txt", &LINES.replace("bravo", "BRAVO one").replace("golf", "GOLF mine"), "mine");
        w.git(&["switch", "-q", "main"]);
        w.commit("other.txt", "one thing\nand another\nand the last\n", "apart");
        assert!(scope(&w).like.is_none());
        w.git(&["merge", "-q", "--squash", "top~1"]);
        std::fs::write(format!("{}/b.txt", w.path()), "first line\nsecond line\nthird line, better\nfourth line\n")
            .unwrap();
        w.git(&["add", "-A"]);
        w.git(&["commit", "-q", "-m", "Low, in one (#4)"]);
        let found = scope(&w);
        let like = found.like.unwrap();
        assert_eq!((found.count, like.count, like.summary.as_str()), (1, 2, "Low, in one (#4)"));
        assert_eq!(like.missing.iter().map(|m| (m.path.as_str(), m.lines)).collect::<Vec<_>>(), [("b.txt", 1)]);
        // Taken back whole, it is not there.
        w.git(&["revert", "--no-edit", "HEAD"]);
        let found = scope(&w);
        assert!(found.like.is_none() && found.count == 0);
    }

    #[test]
    fn a_message_that_lists_them_is_enough_with_less() {
        let w = start();
        w.commit("a.txt", &LINES.replace("bravo", "BRAVO one"), "low one");
        w.commit("a.txt", &LINES.replace("bravo", "BRAVO one").replace("delta", "DELTA two"), "low two");
        w.commit("b.txt", "1\n", "mine");
        let changed = LINES.replace("bravo", "BRAVO one").replace("delta", "something else");
        let ids = [w.git(&["rev-parse", "top~2"]), w.git(&["rev-parse", "top~1"])];
        w.git(&["switch", "-q", "main"]);
        for body in ["* low one\n\n* low two".to_string(), format!("commit {}\ncommit {}", ids[1], ids[0])] {
            w.commit("a.txt", &changed, &format!("Low\n\n{body}"));
            let found = scope(&w);
            let like = found.like.unwrap();
            assert_eq!((found.count, like.count, like.missing[0].lines), (1, 2, 1), "{body}");
            w.git(&["reset", "-q", "--hard", "HEAD~1"]);
        }
        // The same change to a line that nobody says is it, and little else in common.
        w.commit(
            "a.txt",
            &LINES.replace("bravo", "BRAVO one").replace("hotel", "INDIA").replace("echo", "x y z"),
            "Other",
        );
        assert!(scope(&w).like.is_none());
    }

    #[test]
    fn renames_and_deletions_count() {
        let w = start();
        w.git(&["mv", "a.txt", "moved ñ.txt"]);
        w.git(&["commit", "-q", "-m", "move"]);
        w.commit("b.txt", "1\n", "mine");
        w.git(&["switch", "-q", "main"]);
        w.git(&["merge", "-q", "--squash", "top~1"]);
        w.git(&["commit", "-q", "-m", "moved, in one"]);
        w.commit("moved ñ.txt", &format!("{LINES}later\n"), "later");
        assert_eq!(scope(&w).count, 1);
    }
}
