//! The commits the graph draws: which, in what order, a page at a time, and searched whole.
//!
//! The order is topological with the newest first, and working it out means walking everything that is
//! reachable. So it is worked out once per state of the refs and kept as a list of ids
//! ([`Sequence`]): a page is a slice of it, and a list on screen can say which sequence it came from.
//! When a ref moves the next page belongs to another sequence, and the window starts over around the
//! commit it was on instead of gluing two histories together.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use git2::{ErrorCode, Oid, Repository, Sort};
use serde::{Deserialize, Serialize};

use super::lanes::{self, Cell, Lanes};
use super::repo::open;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RefKind {
    Branch,
    Remote,
    Tag,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitRef {
    pub name: String,
    pub kind: RefKind,
    /// The full name. A branch and a tag called the same are told apart by it, and by nothing else.
    pub full: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitInfo {
    pub id: String,
    pub short_id: String,
    pub summary: String,
    pub author_name: String,
    pub author_email: String,
    pub timestamp: i64,
    pub parent_ids: Vec<String>,
    pub refs: Vec<CommitRef>,
    /// Its parents exist but were not downloaded: this is the edge of a shallow clone, not a root.
    #[serde(default)]
    pub shallow: bool,
    /// A stash, drawn on the commit it was made from. Git keeps one as a commit, but it is no history.
    #[serde(default)]
    pub stash: bool,
}

fn ref_rank(kind: RefKind) -> u8 {
    match kind {
        RefKind::Branch => 0,
        RefKind::Tag => 1,
        RefKind::Remote => 2,
    }
}

/// Which refs sit on which commit. `refs/notes/`, `refs/gitflow/`, `refs/codeflow/` and the like are
/// nobody's label, and `origin/HEAD` is a pointer to a branch that is already here.
pub(crate) fn build_ref_map(repo: &Repository) -> HashMap<String, Vec<CommitRef>> {
    let mut map: HashMap<String, Vec<CommitRef>> = HashMap::new();
    for (full, kind, commit) in visible_refs(repo) {
        let name = full.splitn(3, '/').nth(2).unwrap_or(&full).to_string();
        map.entry(commit.to_string()).or_default().push(CommitRef { name, kind, full });
    }
    for refs in map.values_mut() {
        refs.sort_by(|a, b| ref_rank(a.kind).cmp(&ref_rank(b.kind)).then_with(|| a.name.cmp(&b.name)));
    }
    map
}

fn visible_refs(repo: &Repository) -> Vec<(String, RefKind, Oid)> {
    let Ok(refs) = repo.references() else { return vec![] };
    refs.flatten()
        .filter_map(|r| {
            let kind = if r.is_remote() {
                RefKind::Remote
            } else if r.is_tag() {
                RefKind::Tag
            } else if r.is_branch() {
                RefKind::Branch
            } else {
                return None;
            };
            if r.kind() == Some(git2::ReferenceType::Symbolic) {
                return None;
            }
            // An annotated tag points at a tag object. One that names something other than a commit has
            // no place in the graph.
            let commit = r.peel_to_commit().ok()?.id();
            Some((r.name().ok()?.to_string(), kind, commit))
        })
        .collect()
}

fn head_is_unborn(repo: &Repository) -> bool {
    match repo.head() {
        Ok(_) => false,
        Err(e) => matches!(e.code(), ErrorCode::UnbornBranch | ErrorCode::NotFound),
    }
}

fn shallow_edge(repo: &Repository) -> HashSet<Oid> {
    std::fs::read_to_string(super::features::common_dir(repo).join("shallow"))
        .map(|text| text.lines().filter_map(|l| Oid::from_str(l.trim()).ok()).collect())
        .unwrap_or_default()
}

pub fn is_shallow(path: &str) -> Result<bool, String> {
    Ok(!shallow_edge(&open(path)?).is_empty())
}

/// What building rows needs, read once per page.
pub(crate) struct Labels {
    refs: HashMap<String, Vec<CommitRef>>,
    shallow: HashSet<Oid>,
}

impl Labels {
    pub(crate) fn read(repo: &Repository) -> Self {
        Labels { refs: build_ref_map(repo), shallow: shallow_edge(repo) }
    }
}

pub(crate) fn commit_info(repo: &Repository, oid: Oid, labels: &Labels) -> Result<CommitInfo, String> {
    let mut info = build_commit_info(repo, oid, &labels.refs)?;
    if labels.shallow.contains(&oid) {
        info.shallow = true;
        info.parent_ids.clear();
    }
    Ok(info)
}

pub(crate) fn build_commit_info(
    repo: &Repository,
    oid: Oid,
    ref_map: &HashMap<String, Vec<CommitRef>>,
) -> Result<CommitInfo, String> {
    let commit = repo.find_commit(oid).map_err(|e| e.message().to_string())?;
    let author = commit.author();
    let id_str = oid.to_string();
    Ok(CommitInfo {
        short_id: id_str[..7.min(id_str.len())].to_string(),
        summary: commit.summary().ok().flatten().unwrap_or("").to_string(),
        author_name: author.name().unwrap_or("").to_string(),
        author_email: author.email().unwrap_or("").to_string(),
        timestamp: commit.time().seconds(),
        parent_ids: commit.parent_ids().map(|p| p.to_string()).collect(),
        refs: ref_map.get(&id_str).cloned().unwrap_or_default(),
        shallow: false,
        stash: false,
        id: id_str,
    })
}

/// What the graph shows, before any search.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(default, rename_all = "camelCase")]
pub struct View {
    /// Only what HEAD reaches.
    pub current_only: bool,
    pub first_parent: bool,
    /// Full names of refs left out, or their beginning when it ends in `/`: a folder of them. What
    /// another ref still reaches stays.
    pub hidden: Vec<String>,
    /// Full names of the only refs shown, when there are any.
    pub solo: Vec<String>,
    /// Leave the stashes out.
    pub no_stashes: bool,
}

/// Every commit of a view, in the order it is drawn, and what it takes to draw any part of it.
pub struct Sequence {
    pub id: String,
    oids: Vec<Oid>,
    /// The rows of each one's parents, one after another; `first[row]..first[row + 1]` are its own.
    parents: Vec<u32>,
    first: Vec<u32>,
    stashes: HashSet<Oid>,
    head: Option<u32>,
    /// The lanes as they are before the rows 0, 256, 512…
    lanes: Vec<Lanes>,
    width: usize,
}

impl Sequence {
    fn build(id: String, rows: Vec<(Oid, Vec<Oid>)>, stashes: HashSet<Oid>, head: Option<Oid>) -> Self {
        let index: HashMap<Oid, u32> = rows.iter().enumerate().map(|(i, (oid, _))| (*oid, i as u32)).collect();
        let head = head.and_then(|oid| index.get(&oid).copied());
        let mut made = Sequence {
            id,
            oids: Vec::with_capacity(rows.len()),
            parents: Vec::with_capacity(rows.len()),
            first: vec![0],
            stashes,
            head,
            lanes: Vec::with_capacity(rows.len() / lanes::EVERY + 1),
            width: 1,
        };
        let mut lanes = Lanes::new(head);
        for (row, (oid, parents)) in rows.into_iter().enumerate() {
            if row % lanes::EVERY == 0 {
                made.lanes.push(lanes.clone());
            }
            made.oids.push(oid);
            made.parents.extend(parents.iter().filter_map(|p| index.get(p)));
            made.first.push(made.parents.len() as u32);
            let cell = lanes.step(row as u32, made.below(row));
            made.width = made.width.max(lanes.width()).max(cell.lane as usize + 1);
        }
        made
    }

    fn below(&self, row: usize) -> impl Iterator<Item = (u32, bool)> + '_ {
        let broken = self.stashes.contains(&self.oids[row]);
        self.parents[self.first[row] as usize..self.first[row + 1] as usize].iter().map(move |p| (*p, broken))
    }

    fn cells(&self, skip: usize, count: usize) -> Vec<Cell> {
        let Some(from) = self.lanes.get(skip / lanes::EVERY) else { return vec![] };
        let mut lanes = from.clone();
        let start = skip / lanes::EVERY * lanes::EVERY;
        let end = (skip + count).min(self.oids.len());
        (start..end).map(|row| lanes.step(row as u32, self.below(row))).skip(skip - start).collect()
    }
}

fn tips(repo: &Repository, view: &View) -> Vec<(String, Oid)> {
    let head = repo.head().ok().and_then(|h| h.peel_to_commit().ok()).map(|c| ("HEAD".to_string(), c.id()));
    if view.current_only {
        return head.into_iter().collect();
    }
    let among =
        |list: &[String], name: &str| list.iter().any(|one| one == name || one.ends_with('/') && name.starts_with(one));
    let shown = |name: &str| if view.solo.is_empty() { !among(&view.hidden, name) } else { among(&view.solo, name) };
    let mut tips: Vec<(String, Oid)> =
        visible_refs(repo).into_iter().filter(|(name, _, _)| shown(name)).map(|(name, _, oid)| (name, oid)).collect();
    // HEAD on no branch is a place of its own; on a branch that is hidden, hiding it is the point.
    if view.solo.is_empty() && repo.head_detached().unwrap_or(false) {
        tips.extend(head);
    }
    // A stash is drawn on the commit it was made from, which nothing else may reach any more.
    tips.extend(stashes(repo, view).into_iter().map(|(oid, base)| (format!("stash {oid}"), base)));
    tips.sort();
    tips
}

/// The stashes a view shows, newest first, and the commit each was made from.
fn stashes(repo: &Repository, view: &View) -> Vec<(Oid, Oid)> {
    if !view.solo.is_empty() || view.no_stashes {
        return vec![];
    }
    let Ok(log) = repo.reflog("refs/stash") else { return vec![] };
    log.iter()
        .filter_map(|entry| Some((entry.id_new(), repo.find_commit(entry.id_new()).ok()?.parent_id(0).ok()?)))
        .collect()
}

/// The parents of a commit and when it was made, from its header alone. In a long history this is read
/// once for each commit, and the rest of it is only wanted for the rows on screen.
fn header(raw: &[u8]) -> (Vec<Oid>, i64) {
    let mut parents = Vec::with_capacity(1);
    for line in raw.split(|b| *b == b'\n') {
        if let Some(hex) = line.strip_prefix(b"parent ") {
            parents.extend(std::str::from_utf8(hex).ok().and_then(|hex| Oid::from_str(hex).ok()));
        } else if line.starts_with(b"committer ") {
            let when = line.rsplit(|b| *b == b' ').nth(1).and_then(|t| std::str::from_utf8(t).ok()?.parse().ok());
            return (parents, when.unwrap_or(0));
        } else if line.is_empty() {
            break;
        }
    }
    (parents, 0)
}

/// What has been read of a repository's commits. One never changes, so moving a branch or hiding it
/// only costs reading what is new: unpacking a long history is most of the time it takes to draw it.
#[derive(Default)]
struct Known {
    at: HashMap<Oid, u32>,
    oids: Vec<Oid>,
    when: Vec<i64>,
    /// By their place here. `None` is not read yet.
    parents: Vec<Option<Box<[u32]>>>,
}

impl Known {
    fn of(repo: &Repository) -> Arc<Mutex<Known>> {
        type Kept = Vec<(std::path::PathBuf, Arc<Mutex<Known>>)>;
        static KEPT: OnceLock<Mutex<Kept>> = OnceLock::new();
        let place = super::features::common_dir(repo);
        let mut kept = KEPT.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner());
        let found = match kept.iter().position(|(one, _)| *one == place) {
            Some(at) => kept.remove(at).1,
            None => Default::default(),
        };
        // Under a hundred bytes a commit, for the last repositories looked at.
        if kept.len() >= 3 {
            kept.remove(0);
        }
        kept.push((place, found.clone()));
        found
    }

    fn place(&mut self, oid: Oid) -> u32 {
        *self.at.entry(oid).or_insert_with(|| {
            self.oids.push(oid);
            self.when.push(0);
            self.parents.push(None);
            self.oids.len() as u32 - 1
        })
    }

    fn read(&mut self, odb: &git2::Odb, one: u32) -> Result<(), String> {
        if self.parents[one as usize].is_none() {
            let found = odb.read(self.oids[one as usize]).map_err(|e| e.message().to_string())?;
            let (parents, when) = header(found.data());
            self.parents[one as usize] = Some(parents.into_iter().map(|oid| self.place(oid)).collect());
            self.when[one as usize] = when;
        }
        Ok(())
    }
}

/// Everything the tips reach with its parents, none before a child of its own and, among those that
/// could come next, the latest first: the order of `git log --date-order`.
fn in_order(
    repo: &Repository,
    tips: impl Iterator<Item = Oid>,
    edge: &HashSet<Oid>,
    first_parent: bool,
) -> Result<Vec<(Oid, Vec<Oid>)>, String> {
    let odb = repo.odb().map_err(|e| e.message().to_string())?;
    let known = Known::of(repo);
    let mut known = known.lock().unwrap_or_else(|p| p.into_inner());
    let followed = |known: &Known, one: u32| match &known.parents[one as usize] {
        Some(parents) if !edge.contains(&known.oids[one as usize]) => {
            parents.len().min(if first_parent { 1 } else { usize::MAX })
        }
        _ => 0,
    };
    // How many children in sight each one has. `None`: nothing reaches it.
    let mut children: Vec<Option<u32>> = vec![None; known.oids.len()];
    let mut met: Vec<u32> = Vec::new();
    for oid in tips {
        let one = known.place(oid) as usize;
        children.resize(known.oids.len(), None);
        if children[one].is_none() {
            children[one] = Some(0);
            met.push(one as u32);
        }
    }
    let mut next = 0;
    while next < met.len() {
        let one = met[next];
        known.read(&odb, one)?;
        children.resize(known.oids.len(), None);
        for i in 0..followed(&known, one) {
            let parent = known.parents[one as usize].as_ref().map_or(0, |all| all[i]);
            match &mut children[parent as usize] {
                Some(count) => *count += 1,
                none => {
                    *none = Some(1);
                    met.push(parent);
                }
            }
        }
        next += 1;
    }
    // Those of the same second come in the order they were met.
    let mut turn = 0u32;
    let mut ready = BinaryHeap::new();
    let mut offer = |ready: &mut BinaryHeap<_>, one: u32| {
        ready.push((known.when[one as usize], Reverse(turn), one));
        turn += 1;
    };
    met.iter().filter(|one| children[**one as usize] == Some(0)).for_each(|one| offer(&mut ready, *one));
    let mut rows = Vec::with_capacity(met.len());
    while let Some((_, _, one)) = ready.pop() {
        let parents = known.parents[one as usize].as_deref().unwrap_or_default();
        let parents = &parents[..followed(&known, one)];
        for parent in parents {
            if let Some(count) = &mut children[*parent as usize] {
                *count -= 1;
                if *count == 0 {
                    offer(&mut ready, *parent);
                }
            }
        }
        rows.push((known.oids[one as usize], parents.iter().map(|one| known.oids[*one as usize]).collect()));
    }
    Ok(rows)
}

/// The sequence of a view as the refs are now, from memory when they have not moved.
pub fn sequence(repo: &Repository, view: &View) -> Result<Arc<Sequence>, String> {
    static KEPT: OnceLock<Mutex<Vec<Arc<Sequence>>>> = OnceLock::new();
    let tips = tips(repo, view);
    let head = repo.head().ok().and_then(|h| h.peel_to_commit().ok()).map(|c| c.id());
    let stashes = stashes(repo, view);
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    // HEAD on another branch of the same commits is another drawing: its line is the first one.
    (repo.path(), view, tips.len(), head.map(|h| h.to_string())).hash(&mut hasher);
    for (oid, _) in &stashes {
        oid.as_bytes().hash(&mut hasher);
    }
    for (name, oid) in &tips {
        (name, oid.as_bytes()).hash(&mut hasher);
    }
    let mut edge: Vec<Oid> = shallow_edge(repo).into_iter().collect();
    edge.sort();
    for oid in &edge {
        oid.as_bytes().hash(&mut hasher);
    }
    let id = format!("{:016x}", hasher.finish());

    let kept = KEPT.get_or_init(Default::default);
    {
        let mut kept = kept.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(at) = kept.iter().position(|s| s.id == id) {
            let found = kept.remove(at);
            kept.push(found.clone());
            return Ok(found);
        }
    }
    let edge: HashSet<Oid> = edge.into_iter().collect();
    let mut hanging: HashMap<Oid, Vec<Oid>> = HashMap::new();
    let mut waiting: HashSet<Oid> = stashes.iter().map(|(oid, _)| *oid).collect();
    for (oid, base) in &stashes {
        hanging.entry(*base).or_default().push(*oid);
    }
    let mut hung = HashSet::new();
    let mut rows = Vec::new();
    for (oid, parents) in in_order(repo, tips.iter().map(|(_, oid)| *oid), &edge, view.first_parent)? {
        // Somebody made a branch out of it: it is in the history by its own right.
        waiting.remove(&oid);
        for stash in hanging.remove(&oid).into_iter().flatten() {
            if waiting.remove(&stash) {
                hung.insert(stash);
                rows.push((stash, vec![oid]));
            }
        }
        rows.push((oid, parents));
    }
    let made = Arc::new(Sequence::build(id, rows, hung, head));
    let mut kept = kept.lock().unwrap_or_else(|p| p.into_inner());
    // Some thirty bytes a commit, for the last few views looked at.
    if kept.len() >= 5 {
        kept.remove(0);
    }
    kept.push(made.clone());
    Ok(made)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitPage {
    pub commits: Vec<CommitInfo>,
    /// The drawing of each one's row.
    #[serde(default)]
    pub cells: Vec<Cell>,
    /// How many lanes the whole view takes.
    #[serde(default)]
    pub width: usize,
    /// The row HEAD is at, when it is in the view.
    #[serde(default)]
    pub head: Option<u32>,
    pub has_more: bool,
    #[serde(default)]
    pub total: usize,
    /// Which sequence this is a slice of.
    #[serde(default)]
    pub sequence: String,
    /// The refs moved since `expected`: these commits are not the continuation of what is on screen,
    /// so none are given.
    #[serde(default)]
    pub stale: bool,
}

/// `limit` commits after the first `skip`. With `expected`, only if the sequence is still that one.
pub fn page(path: &str, view: &View, skip: usize, limit: usize, expected: Option<&str>) -> Result<CommitPage, String> {
    let repo = open(path)?;
    let sequence = sequence(&repo, view)?;
    let total = sequence.oids.len();
    if expected.is_some_and(|id| id != sequence.id) {
        return Ok(CommitPage {
            commits: vec![],
            cells: vec![],
            width: sequence.width,
            head: sequence.head,
            has_more: total > 0,
            total,
            sequence: sequence.id.clone(),
            stale: true,
        });
    }
    let labels = Labels::read(&repo);
    let slice = sequence.oids.iter().skip(skip).take(limit);
    let commits = slice
        .map(|oid| {
            let mut info = commit_info(&repo, *oid, &labels)?;
            if sequence.stashes.contains(oid) {
                info.stash = true;
                info.summary = super::stash::plain(&info.summary).to_string();
                info.parent_ids.truncate(1);
            }
            Ok(info)
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(CommitPage {
        cells: sequence.cells(skip, commits.len()),
        width: sequence.width,
        head: sequence.head,
        has_more: skip + commits.len() < total,
        commits,
        total,
        sequence: sequence.id.clone(),
        stale: false,
    })
}

/// Where a commit is in a view, to go to it without paging blind. `prefix` may be an abbreviated id.
pub fn locate(path: &str, view: &View, prefix: &str) -> Result<Option<(usize, String)>, String> {
    let repo = open(path)?;
    let oid = repo.revparse_single(super::cli::not_an_option(prefix)?).and_then(|o| o.peel_to_commit()).map(|c| c.id());
    let Ok(oid) = oid else { return Ok(None) };
    let sequence = sequence(&repo, view)?;
    Ok(sequence.oids.iter().position(|id| *id == oid).map(|at| (at, oid.to_string())))
}

/// What `tip` reaches and `hidden` does not, newest first.
pub(crate) fn between(repo: &Repository, hidden: Oid, tip: Oid, limit: usize) -> Result<Vec<CommitInfo>, String> {
    let mut walk = repo.revwalk().map_err(|e| e.message().to_string())?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME).map_err(|e| e.message().to_string())?;
    walk.push(tip).map_err(|e| e.message().to_string())?;
    walk.hide(hidden).map_err(|e| e.message().to_string())?;
    let labels = Labels::read(repo);
    walk.take(limit).map(|oid| commit_info(repo, oid.map_err(|e| e.message().to_string())?, &labels)).collect()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LogFilter {
    /// Every word of it, anywhere in the message.
    pub text: Option<String>,
    /// The beginning of an id.
    pub hash: Option<String>,
    pub path: Option<String>,
    pub author: Option<String>,
    pub since: Option<i64>,
    pub until: Option<i64>,
}

fn given(text: &Option<String>) -> Option<&str> {
    text.as_deref().map(str::trim).filter(|t| !t.is_empty())
}

impl LogFilter {
    /// Cheapest first: a date is in the commit, a path is a lookup in two trees.
    fn keeps(&self, commit: &git2::Commit) -> bool {
        let when = commit.time().seconds();
        if self.since.is_some_and(|since| when < since) || self.until.is_some_and(|until| when > until) {
            return false;
        }
        if given(&self.hash).is_some_and(|h| !commit.id().to_string().starts_with(&h.to_lowercase())) {
            return false;
        }
        if let Some(author) = given(&self.author) {
            let wanted = author.to_lowercase();
            let sig = commit.author();
            let has = |t: Result<&str, _>| t.is_ok_and(|t: &str| t.to_lowercase().contains(&wanted));
            if !has(sig.name()) && !has(sig.email()) {
                return false;
            }
        }
        if let Some(text) = given(&self.text) {
            let message = String::from_utf8_lossy(commit.message_bytes()).to_lowercase();
            if !text.to_lowercase().split_whitespace().all(|word| message.contains(word)) {
                return false;
            }
        }
        if let Some(path) = given(&self.path).map(|p| p.trim_matches('/')).filter(|p| !p.is_empty()) {
            if !touches_path(commit, Path::new(path)) {
                return false;
            }
        }
        true
    }
}

/// Whether a commit changed what is at `target`, file or folder. A merge did only if the result is
/// neither parent's: otherwise the change was made by a commit of one of its sides.
fn touches_path(commit: &git2::Commit, target: &Path) -> bool {
    let at = |tree: Result<git2::Tree, git2::Error>| tree.ok().and_then(|t| t.get_path(target).ok().map(|e| e.id()));
    let entry = at(commit.tree());
    if commit.parent_count() == 0 {
        return entry.is_some();
    }
    commit.parents().all(|parent| at(parent.tree()) != entry)
}

/// A line between two commits found. `omitted` when others, not found, lie between them: it is
/// ancestry, not parenthood, and is drawn as such.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Edge {
    pub from: String,
    pub to: String,
    pub omitted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub commits: Vec<CommitInfo>,
    pub cells: Vec<Cell>,
    pub width: usize,
    pub edges: Vec<Edge>,
    pub scanned: usize,
    pub total: usize,
    /// There were more than `limit`; the oldest are left out.
    pub truncated: bool,
    pub cancelled: bool,
}

/// Looks through the whole history of a view.
///
/// The commits found are joined to the nearest ancestors also found. Working back from the oldest,
/// each commit passes on either itself, if it was found, or whatever its parents passed on.
///
/// `within` looks only through that many rows from the top: what the list on screen has loaded.
pub fn search(
    path: &str,
    view: &View,
    filter: &LogFilter,
    limit: usize,
    within: Option<usize>,
    stop: &AtomicBool,
) -> Result<SearchResult, String> {
    let repo = open(path)?;
    let sequence = sequence(&repo, view)?;
    let total = sequence.oids.len();
    let labels = Labels::read(&repo);
    let mut found: Vec<usize> = Vec::new();
    let mut truncated = false;
    let mut cancelled = false;
    let mut scanned = 0;
    for (i, oid) in sequence.oids.iter().enumerate().take(within.unwrap_or(usize::MAX)) {
        if i % 256 == 0 && stop.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        scanned = i + 1;
        if sequence.stashes.contains(oid) {
            continue;
        }
        let commit = repo.find_commit(*oid).map_err(|e| e.message().to_string())?;
        if filter.keeps(&commit) {
            if found.len() == limit {
                truncated = true;
                break;
            }
            found.push(i);
        }
    }
    let is_found: HashSet<usize> = found.iter().copied().collect();
    let row_of: HashMap<u32, u32> = found.iter().enumerate().map(|(row, i)| (*i as u32, row as u32)).collect();
    let mut drawn: Vec<Vec<(u32, bool)>> = vec![Vec::new(); found.len()];
    let mut edges = Vec::new();
    // What each commit passes on to its children: the nearest found at or below it.
    let mut nearest: Vec<Vec<(u32, bool)>> = vec![Vec::new(); scanned];
    for i in (0..scanned).rev() {
        let mut below: Vec<(u32, bool)> = Vec::new();
        for (parent, _) in sequence.below(i) {
            let Some(from_parent) = nearest.get(parent as usize) else { continue };
            for &(target, omitted) in from_parent {
                // Reached both ways: the direct line is the one that is true of the two.
                if let Some(known) = below.iter_mut().find(|(t, _)| *t == target) {
                    known.1 &= omitted;
                } else if below.len() < 12 {
                    below.push((target, omitted));
                }
            }
        }
        if is_found.contains(&i) {
            let from = sequence.oids[i].to_string();
            edges.extend(below.iter().rev().map(|&(target, omitted)| Edge {
                from: from.clone(),
                to: sequence.oids[target as usize].to_string(),
                omitted,
            }));
            drawn[row_of[&(i as u32)] as usize] =
                below.iter().map(|(target, omitted)| (row_of[target], *omitted)).collect();
            nearest[i] = vec![(i as u32, false)];
        } else {
            nearest[i] = below.into_iter().map(|(target, _)| (target, true)).collect();
        }
    }
    edges.reverse();
    let commits =
        found.iter().map(|i| commit_info(&repo, sequence.oids[*i], &labels)).collect::<Result<Vec<_>, _>>()?;
    let (cells, width) = lanes::cells(&drawn);
    Ok(SearchResult { commits, cells, width, edges, scanned, total, truncated, cancelled })
}

/// A commit of a file's history, and what the file was called then.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileCommit {
    #[serde(flatten)]
    pub commit: CommitInfo,
    pub path: String,
}

/// The commits that changed one file, back through its renames.
pub fn file_history(path: &str, rel_path: &str, limit: usize) -> Result<Vec<FileCommit>, String> {
    let repo = open(path)?;
    if head_is_unborn(&repo) {
        return Ok(vec![]);
    }
    let labels = Labels::read(&repo);
    let mut target = rel_path.to_string();
    let mut walk = repo.revwalk().map_err(|e| e.message().to_string())?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME).map_err(|e| e.message().to_string())?;
    walk.push_head().map_err(|e| e.message().to_string())?;
    let mut out = Vec::new();
    for oid in walk {
        if out.len() >= limit {
            break;
        }
        let oid = oid.map_err(|e| e.message().to_string())?;
        let commit = repo.find_commit(oid).map_err(|e| e.message().to_string())?;
        if !touches_path(&commit, Path::new(&target)) {
            continue;
        }
        out.push(FileCommit { commit: commit_info(&repo, oid, &labels)?, path: target.clone() });
        if let Some(before) = renamed_from(&repo, &commit, &target) {
            target = before;
        }
    }
    Ok(out)
}

/// What `target` was called before the commit that gave it this name.
fn renamed_from(repo: &Repository, commit: &git2::Commit, target: &str) -> Option<String> {
    let (tree, parent) = (commit.tree().ok()?, commit.parent(0).ok()?.tree().ok()?);
    if parent.get_path(Path::new(target)).is_ok() || tree.get_path(Path::new(target)).is_err() {
        return None;
    }
    let mut diff = repo.diff_tree_to_tree(Some(&parent), Some(&tree), None).ok()?;
    diff.find_similar(Some(git2::DiffFindOptions::new().renames(true))).ok()?;
    let found =
        diff.deltas().find(|d| d.status() == git2::Delta::Renamed && d.new_file().path() == Some(Path::new(target)))?;
    Some(found.old_file().path()?.to_string_lossy().into_owned())
}

/// Commits reachable from HEAD but not yet on its upstream — i.e. what `git push` would
/// send. Empty if the current branch has no upstream configured (nothing to compare against).
pub fn list_unpushed_commits(path: &str) -> Result<Vec<CommitInfo>, String> {
    let repo = open(path)?;
    // A repository whose first commit hasn't happened yet has no HEAD to resolve — and nothing to
    // push either, so the answer is "none" rather than a failure. `blame`, `branch`, `checkpoint`
    // and `repo` all already read an unborn HEAD as a state; this was the one place on the refresh
    // path that read it as an error, and one error there was enough to strand the sidebar's
    // loading skeleton for the rest of the session. See `setRepoPath` for the other half.
    let Ok(head) = repo.head() else {
        return Ok(vec![]);
    };
    if !head.is_branch() {
        return Ok(vec![]);
    }
    let head_oid = head.target().ok_or("HEAD has no target")?;
    let branch_name = head.shorthand().map_err(|_| "invalid branch name")?;

    let branch = repo.find_branch(branch_name, git2::BranchType::Local).map_err(|e| e.message().to_string())?;
    let Ok(upstream) = branch.upstream() else {
        return Ok(vec![]);
    };
    let Some(upstream_oid) = upstream.get().target() else {
        return Ok(vec![]);
    };

    let labels = Labels::read(&repo);
    let mut walk = repo.revwalk().map_err(|e| e.message().to_string())?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME).map_err(|e| e.message().to_string())?;
    walk.push(head_oid).map_err(|e| e.message().to_string())?;
    walk.hide(upstream_oid).map_err(|e| e.message().to_string())?;

    let mut commits = Vec::new();
    for oid in walk {
        let oid = oid.map_err(|e| e.message().to_string())?;
        commits.push(commit_info(&repo, oid, &labels)?);
    }

    Ok(commits)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A history built commit by commit, with no files unless given.
    struct Made {
        dir: tempfile::TempDir,
        repo: Repository,
        at: i64,
    }

    impl Made {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let mut options = git2::RepositoryInitOptions::new();
            let repo = Repository::init_opts(dir.path(), options.initial_head("main")).unwrap();
            Made { dir, repo, at: 1_000 }
        }

        fn path(&self) -> &str {
            self.dir.path().to_str().unwrap()
        }

        fn commit(
            &mut self,
            reference: &str,
            message: &str,
            who: &str,
            parents: &[Oid],
            file: Option<(&str, &str)>,
        ) -> Oid {
            self.at += 1_000;
            let repo = &self.repo;
            let base = parents.first().map(|p| repo.find_commit(*p).unwrap().tree().unwrap());
            let mut index = git2::Index::new().unwrap();
            if let Some(base) = &base {
                index.read_tree(base).unwrap();
            }
            if let Some((name, body)) = file {
                let blob = repo.blob(body.as_bytes()).unwrap();
                index.add(&super::super::lines::index_entry(name, 0o100644, blob, body.len())).unwrap();
            }
            let tree = repo.find_tree(index.write_tree_to(repo).unwrap()).unwrap();
            let sig = git2::Signature::new(who, "someone@example.invalid", &git2::Time::new(self.at, 0)).unwrap();
            let parents: Vec<git2::Commit> = parents.iter().map(|p| repo.find_commit(*p).unwrap()).collect();
            let oid = repo.commit(None, &sig, &sig, message, &tree, &parents.iter().collect::<Vec<_>>()).unwrap();
            repo.reference(reference, oid, true, "test").unwrap();
            oid
        }

        /// `main`: one ─ two ─ merge ─ last; `side` off one, merged.
        fn diamond() -> (Self, [Oid; 5]) {
            let mut made = Self::new();
            let one = made.commit("refs/heads/main", "one", "Ana", &[], Some(("a.txt", "1")));
            let side = made.commit("refs/heads/side", "side", "Ben", &[one], Some(("b.txt", "1")));
            let two = made.commit("refs/heads/main", "two", "Ana", &[one], Some(("a.txt", "2")));
            let merge = made.commit("refs/heads/main", "merge", "Ana", &[two, side], Some(("b.txt", "1")));
            let last = made.commit("refs/heads/main", "last", "Ana", &[merge], Some(("a.txt", "3")));
            (made, [one, side, two, merge, last])
        }
    }

    fn summaries(commits: &[CommitInfo]) -> Vec<&str> {
        commits.iter().map(|c| c.summary.as_str()).collect()
    }

    #[test]
    fn before_the_first_commit_everything_is_empty_and_nothing_fails() {
        let made = Made::new();
        for view in [View::default(), View { current_only: true, ..Default::default() }] {
            let page = page(made.path(), &view, 0, 100, None).unwrap();
            assert!(page.commits.is_empty() && !page.has_more);
        }
        assert!(list_unpushed_commits(made.path()).unwrap().is_empty());
        assert!(file_history(made.path(), "a.txt", 10).unwrap().is_empty());
    }

    #[test]
    fn pages_join_and_one_from_before_a_ref_moved_does_not() {
        let (mut made, [.., last]) = Made::diamond();
        let view = View::default();
        let first = page(made.path(), &view, 0, 2, None).unwrap();
        let rest = page(made.path(), &view, 2, 10, Some(&first.sequence)).unwrap();
        assert_eq!((summaries(&first.commits), first.has_more, first.total), (vec!["last", "merge"], true, 5));
        assert_eq!((rest.commits.len(), rest.has_more, rest.stale), (3, false, false));
        assert_eq!(rest.commits.last().unwrap().summary, "one");
        made.commit("refs/heads/main", "new", "Ana", &[last], None);
        let after = page(made.path(), &view, 2, 10, Some(&first.sequence)).unwrap();
        assert!(after.stale && after.commits.is_empty());
        assert_eq!(locate(made.path(), &view, &last.to_string()[..8]).unwrap().unwrap().0, 1);
    }

    /// What was read before is used again: the order has to be git's own all the same, whatever moved.
    #[test]
    fn the_order_is_the_one_git_gives_before_and_after_a_branch_moves() {
        let (mut made, [one, side, two, merge, last]) = Made::diamond();
        let ask = |made: &Made, view: &View, refs: &[&str]| {
            let page = page(made.path(), view, 0, 100, None).unwrap();
            let git = super::super::cli::check(made.path(), &[&["rev-list", "--date-order"], refs].concat()).unwrap();
            let own: Vec<_> = page.commits.iter().map(|c| c.id.as_str()).collect();
            assert_eq!(own, git.stdout.lines().collect::<Vec<_>>());
        };
        let all = View::default();
        ask(&made, &all, &["--branches"]);
        // Three of the same second, on two branches.
        for (branch, parent) in [("refs/heads/a", side), ("refs/heads/b", two), ("refs/heads/c", last)] {
            made.at = 9_000;
            made.commit(branch, branch, "Ana", &[parent], None);
        }
        ask(&made, &all, &["--branches"]);
        ask(
            &made,
            &View { hidden: vec!["refs/heads/main".into(), "refs/heads/c".into()], ..View::default() },
            &["a", "b", "side"],
        );
        ask(
            &made,
            &View { first_parent: true, solo: vec!["refs/heads/main".into()], ..View::default() },
            &["--first-parent", "main"],
        );
        made.repo.reference("refs/heads/main", merge, true, "test").unwrap();
        ask(&made, &View { solo: vec!["refs/heads/main".into()], ..View::default() }, &["main"]);
        made.repo.reference("refs/heads/main", one, true, "test").unwrap();
        ask(&made, &View { solo: vec!["refs/heads/main".into()], ..View::default() }, &["main"]);
    }

    #[test]
    fn a_branch_and_a_tag_with_the_same_name_are_two_labels() {
        let (made, [one, ..]) = Made::diamond();
        made.repo.reference("refs/heads/v1", one, true, "").unwrap();
        made.repo.reference("refs/tags/v1", one, true, "").unwrap();
        made.repo.reference("refs/gitflow/backups/x", one, true, "").unwrap();
        let commits = page(made.path(), &View::default(), 0, 10, None).unwrap().commits;
        let refs = &commits.last().unwrap().refs;
        let full: Vec<&str> = refs.iter().map(|r| r.full.as_str()).collect();
        assert_eq!(full, ["refs/heads/v1", "refs/tags/v1"]);
        assert!(refs.iter().all(|r| r.name == "v1"));
    }

    #[test]
    fn hiding_a_branch_leaves_what_another_reaches() {
        let (mut made, [one, ..]) = Made::diamond();
        made.commit("refs/heads/apart", "apart", "Ana", &[one], None);
        let of = |view: View| page(made.path(), &view, 0, 20, None).unwrap().commits.len();
        assert_eq!(of(View::default()), 6);
        assert_eq!(
            of(View { hidden: vec!["refs/heads/apart".into(), "refs/heads/side".into()], ..Default::default() }),
            5
        );
        assert_eq!(of(View { solo: vec!["refs/heads/apart".into()], ..Default::default() }), 2);
        assert_eq!(of(View { solo: vec!["refs/heads/".into()], ..Default::default() }), 6);
        assert_eq!(of(View { solo: vec!["refs/heads/ap".into()], ..Default::default() }), 0);
        assert_eq!(of(View { first_parent: true, current_only: true, ..Default::default() }), 4);
    }

    #[test]
    fn a_search_finds_what_was_never_loaded_and_invents_no_parent() {
        let (made, [one, side, two, _, last]) = Made::diamond();
        let stop = AtomicBool::new(false);
        let find = |filter: LogFilter| search(made.path(), &View::default(), &filter, 100, None, &stop).unwrap();
        let by_path = find(LogFilter { path: Some("a.txt".into()), ..Default::default() });
        assert_eq!(summaries(&by_path.commits), ["last", "two", "one"]);
        let edge = |from: Oid, to: Oid, omitted| Edge { from: from.to_string(), to: to.to_string(), omitted };
        // `last` reaches `one` through `side` as well, past commits that are not here.
        assert_eq!(by_path.edges, [edge(last, two, true), edge(last, one, true), edge(two, one, false)]);
        assert_eq!(summaries(&find(LogFilter { author: Some("BEN".into()), ..Default::default() }).commits), ["side"]);
        assert_eq!(
            summaries(&find(LogFilter { hash: Some(side.to_string()[..9].into()), ..Default::default() }).commits),
            ["side"]
        );
        assert_eq!(find(LogFilter { since: Some(2_500), until: Some(4_500), ..Default::default() }).commits.len(), 2);
        // The merge took b.txt from `side` as it was: the change is `side`'s.
        assert_eq!(summaries(&find(LogFilter { path: Some("b.txt".into()), ..Default::default() }).commits), ["side"]);
        stop.store(true, Ordering::Relaxed);
        assert!(find(LogFilter { text: Some("one".into()), ..Default::default() }).cancelled);
    }

    #[test]
    fn a_stash_hangs_over_the_commit_it_was_made_from() {
        let (made, [_, _, two, _, last]) = Made::diamond();
        made.repo.set_head("refs/heads/main").unwrap();
        let sig = git2::Signature::new("Ana", "someone@example.invalid", &git2::Time::new(9_000, 0)).unwrap();
        let base = made.repo.find_commit(two).unwrap();
        let tree = base.tree().unwrap();
        let index = made.repo.commit(None, &sig, &sig, "index", &tree, &[&base]).unwrap();
        let index = made.repo.find_commit(index).unwrap();
        let stash = made.repo.commit(None, &sig, &sig, "WIP", &tree, &[&base, &index]).unwrap();
        made.repo.reference_ensure_log("refs/stash").unwrap();
        made.repo.reference("refs/stash", stash, true, "WIP").unwrap();

        let shown = page(made.path(), &View::default(), 0, 20, None).unwrap();
        let at = shown.commits.iter().position(|c| c.stash).unwrap();
        assert_eq!((shown.commits[at].id.as_str(), &shown.commits[at + 1].id), (&*stash.to_string(), &two.to_string()));
        assert_eq!(shown.commits[at].parent_ids, [two.to_string()]);
        assert!(shown.cells[at].down.iter().all(|t| t & 1 == 1), "its line is not parenthood");
        assert_eq!((shown.total, shown.head), (6, Some(0)));
        assert_eq!(shown.commits[0].id, last.to_string());
        let without = View { no_stashes: true, ..Default::default() };
        assert_eq!(page(made.path(), &without, 0, 20, None).unwrap().total, 5);
    }

    #[test]
    fn the_edge_of_a_shallow_clone_is_not_a_root() {
        let (made, [_, _, two, ..]) = Made::diamond();
        std::fs::write(made.repo.path().join("shallow"), format!("{two}\n")).unwrap();
        let labels = Labels::read(&made.repo);
        let info = commit_info(&made.repo, two, &labels).unwrap();
        assert!(info.shallow && info.parent_ids.is_empty());
    }
}
