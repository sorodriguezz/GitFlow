/** What crosses to the Rust side and back. Written from the structs in `src-tauri/src` (serde names included). */

export interface ActivityEntry {
  id: number;
  time: number;
  repoPath: string;
  op: string;
  detail: string | null;
  status: string;
  error: string | null;
  ms: number;
  automatic: boolean;
}

export type Part = "stage" | "unstage" | "discard";

export interface CommitRequest {
  message: string;
  target: CommitTarget;
  amend: boolean;
  accepted: string | null;
}

export type Resolution =
  | { kind: "side"; side: string }
  | { kind: "text"; text: string }
  | { kind: "asIs" }
  | { kind: "deleted" };

export type StashAction = "apply" | "pop";

export type BisectStep =
  | { kind: "start"; verdict: string; rev: string }
  | { kind: "mark"; verdict: string; rev: string | null }
  | { kind: "reset" };

export interface Profile {
  settings: Record<string, string>;
  workspaces: Workspace[];
  repos: Repo[];
  lockRules: string[];
}

export interface Opened {
  path: string;
  trusted: boolean;
  worktree: boolean;
  mainPath: string | null;
}

export interface FolderScan {
  isRepo: boolean;
  repos: FoundRepo[];
  truncated: boolean;
}

export interface FoundRepo {
  name: string;
  path: string;
  duplicate: DuplicateReason | null;
}

export interface AppInfo {
  version: string;
  os: string;
  arch: string;
  dataDir: string;
  git: GitInfo;
  /** This build can replace itself with a newer one. */
  updates: boolean;
}

export interface Snapshot {
  status: RepoStatusInfo;
  branches: BranchInfo[];
  tags: TagInfo[];
  stashes: StashInfo[];
  remotes: RemoteInfo[];
  worktrees: WorktreeInfo[];
  submodules: SubmoduleInfo[];
  operation: OperationState;
  bisect: BisectState;
  undo: UndoPlan | null;
  redo: UndoPlan | null;
  /** The branches of git-flow, when it is set up here. */
  flow: Flow | null;
  /** Only the last commits of each branch are here. */
  shallow: boolean;
  /** This git can take the branches inside a rebase along with it. */
  carries: boolean;
}

/** A branch that was over what another one was before it was written again. */
export interface Follower {
  name: string;
  oid: string;
  /** The last commit of the old version that it has, and what takes its place in the new one. */
  base: string;
  onto: string;
  ontoSummary: string;
  /** Its own, oldest first. */
  commits: CommitInfo[];
  /** Of the old version, those that are nowhere in the new one. */
  left: CommitInfo[];
  published: boolean;
  kept: "locked" | "worktree" | "merges" | "far" | null;
}

export interface BranchMove {
  name: string;
  from: string;
  to: string;
}

export interface Flow {
  main: string;
  develop: string;
  feature: string;
  release: string;
  hotfix: string;
  versionTag: string;
}

export type Joining = "merge" | "pick" | "revert";

export interface Forecast {
  state: "clean" | "conflicts" | "unknown";
  files: string[];
  at: string | null;
}

export interface TidyBranch {
  name: string;
  oid: string;
  summary: string;
  tipTime: number;
  joined: "merged" | "contained" | "none";
  ahead: number;
  upstream: string | null;
  upstreamGone: boolean;
  kept: "head" | "base" | "locked" | "worktree" | null;
  /** The other folder that is on it, which would go too. */
  worktree: string | null;
}

export interface Tidy {
  base: string | null;
  branches: TidyBranch[];
}

export interface TreeFiles {
  paths: string[];
  cut: boolean;
}

export interface PatchPreview {
  file: string;
  stamp: string;
  files: { path: string; additions: number | null; deletions: number | null }[];
  refused: string | null;
  commits: { subject: string; author: string }[];
  noCommits: string | null;
}

export type StashPart = "staged" | "snapshot";

export interface Tool {
  id: string;
  name: string;
  kind: "terminal" | "editor";
}

export interface Workspace {
  id: string;
  name: string;
  color: string | null;
  identityName: string | null;
  identityEmail: string | null;
}

export interface Repo {
  id: string;
  workspaceId: string;
  name: string;
  path: string;
  remote: string | null;
  color: string | null;
  grouping: string | null;
  openedAt: number;
}

export type OrderTable = "workspaces" | "repos";

export interface BisectState {
  active: boolean;
  bad: string | null;
  good: string[];
  skipped: string[];
  candidate: string | null;
  remaining: number;
  steps: number;
  first_bad: string | null;
}

export interface BlameHunkInfo {
  start_line: number;
  line_count: number;
  commit_id: string;
  short_id: string;
  author_name: string;
  author_email: string;
  timestamp: number;
  summary: string;
  uncommitted: boolean;
  is_me: boolean;
}

export type BlameState = "ok" | "untracked" | "binary" | "nohead";

export interface FileBlame {
  state: BlameState;
  hunks: BlameHunkInfo[];
  head_oid: string;
}

export interface LfsPointer {
  oid: string;
  size: number;
  downloaded: boolean;
}

export interface FileSide {
  exists: boolean;
  size: number;
  data: string | null;
  lfs: LfsPointer | null;
}

export type LockSource = "own" | "rule" | "codeflow";

export interface BranchInfo {
  name: string;
  is_head: boolean;
  is_remote: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  target: string | null;
  tip_time: number | null;
  is_locked: boolean;
  lock_source: LockSource | null;
  full_ref: string;
  upstream_gone: boolean;
  worktree: string | null;
}

export interface ConflictDetail {
  path: string;
  kind: string;
  base: string | null;
  ours: string | null;
  theirs: string | null;
  base_present: boolean;
  ours_present: boolean;
  theirs_present: boolean;
  working: string | null;
}

export interface DiffLine {
  origin: string;
  content: string;
  old_lineno: number | null;
  new_lineno: number | null;
}

export interface DiffHunkInfo {
  header: string;
  lines: DiffLine[];
}

export interface FileDiffInfo {
  old_path: string | null;
  new_path: string | null;
  status: string;
  binary: boolean;
  hunks: DiffHunkInfo[];
}

export interface CommitTarget {
  branch: string | null;
  headOid: string | null;
  indexVersion: string;
}

export interface RepoFeatures {
  hooks: string[];
  hooks_path: string | null;
  signing: string | null;
  lfs: boolean;
  lfs_available: boolean;
}

export type RefKind = "branch" | "remote" | "tag";

export interface CommitRef {
  name: string;
  kind: RefKind;
  full: string;
}

export interface CommitInfo {
  id: string;
  short_id: string;
  summary: string;
  author_name: string;
  author_email: string;
  timestamp: number;
  parent_ids: string[];
  refs: CommitRef[];
  shallow: boolean;
  stash: boolean;
}

export interface GraphView {
  currentOnly: boolean;
  firstParent: boolean;
  hidden: string[];
  solo: string[];
  noStashes: boolean;
}

/** A row's share of the drawing: lanes doubled, plus one when the line is not parenthood (`git/lanes.rs`). */
export interface Cell {
  lane: number;
  up: number[];
  down: number[];
  pass: number[];
}

export interface CommitPage {
  commits: CommitInfo[];
  cells: Cell[];
  width: number;
  head: number | null;
  has_more: boolean;
  total: number;
  sequence: string;
  stale: boolean;
}

export interface LogFilter {
  text: string | null;
  hash: string | null;
  path: string | null;
  author: string | null;
  since: number | null;
  until: number | null;
}

export interface SearchEdge {
  from: string;
  to: string;
  omitted: boolean;
}

export interface SearchResult {
  commits: CommitInfo[];
  cells: Cell[];
  width: number;
  edges: SearchEdge[];
  scanned: number;
  total: number;
  truncated: boolean;
  cancelled: boolean;
}

export interface FileCommit extends CommitInfo {
  path: string;
}

/** A commit that changed some lines, with only what it did to them. */
export interface LinesCommit extends FileCommit {
  hunks: DiffHunkInfo[];
}

export interface CommitTemplate {
  text: string;
  hint: string;
}

export interface ApplyOptions {
  noCommit: boolean;
  mainline: number | null;
}

export interface TagInfo {
  name: string;
  target_oid: string;
  message: string;
  annotated: boolean;
}

export interface HunkRef {
  file_path: string;
  header: string;
  lines: DiffLine[];
}

export interface GitIdentity {
  name: string | null;
  email: string | null;
}

export interface EffectiveIdentity {
  name: string | null;
  email: string | null;
  source: string;
}

export type DiffSource =
  | { kind: "unstaged" }
  | { kind: "staged" }
  | { kind: "commit"; oid: string; parent: number | null }
  | { kind: "compare"; from: string; to: string; mergeBase: boolean }
  | { kind: "stash"; oid: string };

export interface FileChange {
  path: string;
  oldPath: string | null;
  status: string;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
  mode: string | null;
  submodule: boolean;
}

export interface FileChanges {
  files: FileChange[];
  fromOid: string | null;
  toOid: string | null;
  additions: number;
  deletions: number;
}

export interface FileDiffOptions {
  context: number | null;
  ignoreWhitespace: boolean;
  maxLines: number | null;
}

export interface FileDiff {
  diff: FileDiffInfo | null;
  tooLong: number | null;
  lfs: boolean;
}

export interface CommitPerson {
  name: string;
  email: string;
  time: number;
  offset: number;
}

export interface ParentInfo {
  oid: string;
  shortId: string;
  summary: string | null;
}

export interface CommitDetail extends CommitInfo {
  message: string;
  author: CommitPerson;
  committer: CommitPerson;
  parents: ParentInfo[];
  signed: boolean;
  published: boolean;
}

export interface Signature {
  status: string;
  signer: string | null;
  key: string | null;
}

export interface RefRelation {
  fromOid: string;
  toOid: string;
  mergeBase: string | null;
  onlyTo: CommitInfo[];
  onlyFrom: CommitInfo[];
  toCount: number;
  fromCount: number;
}

export interface IgnorePreview {
  file: string;
  before: string;
  after: string;
  hides: string[];
  tracked: string[];
}

export interface LineSelection {
  file_path: string;
  lines: DiffLine[];
}

export interface MergeOutcome {
  status: string;
  conflicts: string[];
}

export type OperationKind = "merge" | "revert" | "cherry_pick" | "rebase";

export interface OperationState {
  kind: OperationKind | null;
  sequenced: boolean;
  conflicts: string[];
  message: string | null;
  sides: ConflictSides | null;
  step: OperationStep | null;
  can_skip: boolean;
}

export type SideRole = "current" | "incoming" | "rebuilt" | "replayed" | "parent";

export interface ConflictSide {
  role: SideRole;
  branch: string | null;
  oid: string | null;
  summary: string | null;
}

export interface ConflictSides {
  ours: ConflictSide;
  theirs: ConflictSide;
}

export interface OperationStep {
  current: number;
  total: number;
}

export type MergeMode = "auto" | "no_ff" | "ff_only" | "squash";

export interface RebaseStep {
  action: string;
  oid: string;
  message: string | null;
}

export interface PlanCommit extends CommitInfo {
  message: string;
}

export interface RebasePreview {
  branch: string | null;
  headOid: string;
  ontoOid: string;
  mergeBase: string | null;
  commits: CommitInfo[];
  published: number;
  gained: number;
  blocked: string | null;
}

export interface RebaseScope {
  commits: CommitInfo[];
  count: number;
  single: boolean;
  published: number;
  like: { count: number; shortId: string; summary: string; missing: { path: string; lines: number }[] } | null;
}

export interface KeptFile {
  path: string;
  kind: string;
  size: number;
  missing: string | null;
  executable: boolean;
}

export interface RecoveryCopy {
  id: string;
  repoPath: string;
  branch: string | null;
  headOid: string | null;
  reason: string;
  time: number;
  expires: number;
  files: KeptFile[];
}

export interface RestoredFiles {
  written: string[];
  beside: string[];
}

export interface ReflogEntry {
  index: number;
  old_oid: string;
  new_oid: string;
  message: string;
  op: string;
  time: number;
  summary: string | null;
}

export type UndoStrategy = "soft" | "mixed" | "keep" | "checkout";

export interface UndoPlan {
  op: string;
  strategy: UndoStrategy;
  target_oid: string;
  target_summary: string | null;
  checkout_to: string | null;
  branch: string | null;
  message: string;
  head_oid: string;
  head_summary: string | null;
  blocked: string | null;
  /** The branches a rebase took along, which go with it again. */
  also: BranchMove[];
}

export interface BackupRef {
  name: string;
  oid: string;
  reason: string;
  time: number;
  summary: string | null;
}

export interface RemoteInfo {
  name: string;
  url: string;
  push_url: string | null;
}

export interface FileStatusEntry {
  path: string;
  status: string;
  old_path: string | null;
  submodule: boolean;
}

export interface RepoStatusInfo {
  staged: FileStatusEntry[];
  unstaged: FileStatusEntry[];
  untracked: FileStatusEntry[];
  conflicted: FileStatusEntry[];
  current_branch: string | null;
  is_detached: boolean;
  head_oid: string | null;
  index_version: string;
}

export interface StashInfo {
  index: number;
  message: string;
  oid: string;
  base_id: string | null;
  timestamp: number;
}

export interface StashOutcome {
  status: string;
  kept: boolean;
  index_restored: boolean;
}

export interface SubmoduleInfo {
  name: string;
  path: string;
  abs_path: string;
  url: string | null;
  recorded_oid: string | null;
  checked_out_oid: string | null;
  initialized: boolean;
  out_of_sync: boolean;
  dirty: boolean;
}

export interface RepoSummary {
  path: string;
  branch: string | null;
  detached: boolean;
  changed: number;
  conflicted: number;
  ahead: number | null;
  behind: number | null;
  error: string | null;
}

export interface WorktreeInfo {
  name: string | null;
  path: string;
  branch: string | null;
  head_oid: string | null;
  is_main: boolean;
  is_current: boolean;
  locked: boolean;
  prunable: boolean;
}

export interface GitInfo {
  path: string | null;
  version: string | null;
  chosen: boolean;
  libgit2: string;
  lfs: boolean;
  ssh: boolean;
  gpg: boolean;
  force_if_includes: boolean;
  old: boolean;
}

export interface RemoteProgressEvent {
  repoPath: string;
  operation: string;
  line: string;
  phase: string | null;
  percent: number | null;
}

export interface FetchOptions {
  remote: string | null;
  all: boolean;
  prune: boolean;
  automatic: boolean;
  /** In a copy cut short: how many commits more, or `0` for all there are. */
  deepen?: number;
}

export type PullMode = "merge" | "rebase" | "ff_only";

export interface PushTarget {
  branch: string;
  remote: string;
  url: string;
  remoteRef: string;
  hasUpstream: boolean;
  localOid: string;
  knownOid: string | null;
  ahead: number;
  behind: number;
}

export interface ForcePlan {
  target: PushTarget;
  remoteOid: string;
  replaced: CommitInfo[];
  published: CommitInfo[];
}

export interface PushCheck {
  published: boolean;
  remoteOid: string | null;
}

export type SequencerAction = "continue" | "abort" | "skip";

export type DuplicateReason = "path" | "remote";

export interface SecretHit {
  file: string;
  line: number;
  rule: string;
  rule_name: string;
  severity: string;
  preview: string;
}

export interface SecretScan {
  hits: SecretHit[];
  skipped: string[];
  indexVersion: string;
}

export interface RepoChange {
  repoPath: string;
  git: boolean;
}

export interface ImportRepo {
  name: string;
  path: string;
  /** `here`: that workspace has it already. `gone`: no such folder. */
  state: "new" | "here" | "gone" | "not_git";
}

export interface ImportFound {
  workspace: string;
  color: string | null;
  repos: ImportRepo[];
}

/** `git:progress`: what the running command last said. */
export interface GitProgress {
  id: string;
  repoPath: string;
  op: string;
  line: string;
  phase: string | null;
  percent: number | null;
}
