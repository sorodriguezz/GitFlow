import { create } from "zustand";
import { errorCode, explain } from "../lib/errors";
import * as git from "../lib/tauri/commands";
import type {
  Cell, CommitInfo, DiffSource, GitProgress, GraphView, LogFilter, Opened, RepoFeatures, SearchResult, Snapshot,
} from "../types/domain";

export const PAGE = 200;
/** Pages of the graph kept in memory: six thousand commits, whatever the history's length. */
const KEPT_PAGES = 30;

export type Selection =
  | { kind: "working" }
  | { kind: "commit"; oid: string }
  | { kind: "stash"; oid: string }
  | { kind: "compare"; from: string; to: string; mergeBase: boolean };

/** What takes the middle of the window instead of the graph, which stays as it was underneath. */
export type Centre =
  | { kind: "graph" }
  | { kind: "diff"; source: DiffSource; path: string; oldPath: string | null }
  | { kind: "rebase"; base: string; onto: string | null }
  | { kind: "conflict"; path: string }
  | { kind: "file"; path: string; tab: "history" | "blame" }
  | { kind: "then"; path: string; rev: string }
  /** Some lines of a file, as they were numbered in `rev`. */
  | { kind: "lines"; path: string; rev: string; from: number; to: number }
  | { kind: "tidy" }
  | { kind: "recovery"; tab: "moves" | "copies" };

export interface RepoPrefs {
  currentOnly: boolean;
  firstParent: boolean;
  noStashes: boolean;
  /** Full names of refs. Only what is seen changes: nothing is deleted and no refspec is touched. */
  hidden: string[];
  solo: string[];
  favorites: string[];
  /** The folders and sections of the refs panel that are shut. */
  folded: string[];
  /** Minutes between fetches, `0` for never and `null` for what the settings say. */
  autofetch: number | null;
  /** The stash made before an operation that needed a clean tree, to give it back afterwards. */
  parked: string | null;
}

export const NO_PREFS: RepoPrefs = {
  currentOnly: false, firstParent: false, noStashes: false, hidden: [], solo: [], favorites: [], folded: [], autofetch: null, parked: null,
};

export interface Page {
  commits: CommitInfo[];
  cells: Cell[];
}

export interface GraphState {
  sequence: string;
  total: number;
  width: number;
  head: number | null;
  pages: Record<number, Page>;
  /** How far down it has been looked at: what «filter what is loaded» filters. */
  reach: number;
}

export interface SearchState {
  mode: "loaded" | "all";
  filter: LogFilter;
  running: boolean;
  result: SearchResult | null;
}

/** Tells the list on screen where to go. Each has a number of its own, so the same place twice counts. */
export interface Jump {
  n: number;
  row: number;
  /** Pixels from the top of the window to the row; `null` leaves it in the middle if it was not in sight. */
  offset: number | null;
}

export interface RepoState {
  path: string;
  state: "opening" | "ready" | "failed";
  error: string | null;
  opened: Opened | null;
  snapshot: Snapshot | null;
  features: RepoFeatures | null;
  prefs: RepoPrefs;
  graph: GraphState | null;
  graphError: string | null;
  search: SearchState | null;
  selection: Selection;
  /** The commits chosen together, in the order they were picked. */
  picked: string[];
  centre: Centre;
  jump: Jump | null;
  /** Grows every time the files or the index may be others: what was read from them is asked again. */
  revision: number;
  /** What is being done from this window, by name. */
  busy: string[];
  progress: GitProgress | null;
  /** When the remotes were last asked, in milliseconds. */
  fetched: number | null;
  /** Something changed while it was not on screen. */
  behind: boolean;
}

const blank = (path: string): RepoState => ({
  path, state: "opening", error: null, opened: null, snapshot: null, features: null, prefs: NO_PREFS, graph: null, graphError: null,
  search: null, selection: { kind: "working" }, picked: [], centre: { kind: "graph" }, jump: null, revision: 0, busy: [], progress: null,
  fetched: null, behind: false,
});

interface Store {
  repos: Record<string, RepoState>;
}

export const useRepoStore = create<Store>(() => ({ repos: {} }));

export const repoState = (path: string): RepoState | undefined => useRepoStore.getState().repos[path];

/** Changes a repository that is still open; one that was closed meanwhile stays closed. */
export function patch(path: string, change: Partial<RepoState> | ((now: RepoState) => Partial<RepoState>)): void {
  useRepoStore.setState((s) => {
    const now = s.repos[path];
    if (!now) return s;
    return { repos: { ...s.repos, [path]: { ...now, ...(typeof change === "function" ? change(now) : change) } } };
  });
}

export const viewOf = (prefs: RepoPrefs): GraphView => ({
  currentOnly: prefs.currentOnly, firstParent: prefs.firstParent, hidden: prefs.hidden, solo: prefs.solo, noStashes: prefs.noStashes,
});

// ---- opening and closing

export async function open(path: string): Promise<void> {
  const known = repoState(path);
  if (known && known.state !== "failed") return;
  useRepoStore.setState((s) => ({ repos: { ...s.repos, [path]: blank(path) } }));
  try {
    const opened = await git.openRepo(path);
    const [saved, activity] = await Promise.all([git.getRepoPrefs(path), git.listActivity(path)]);
    const fetched = activity.filter((one) => /^(fetch|pull)$/.test(one.op) && one.status === "done").map((one) => one.time);
    patch(path, { opened, prefs: { ...NO_PREFS, ...(saved as Partial<RepoPrefs>) }, fetched: fetched.length ? Math.max(...fetched) : null });
    void git.startWatching(path).catch(() => {});
    await refresh(path);
    patch(path, { state: "ready" });
    void git.getRepoFeatures(path).then((features) => patch(path, { features }), () => {});
  } catch (error) {
    patch(path, { state: "failed", error: String(error) });
  }
}

export function close(path: string): void {
  if (!repoState(path)) return;
  useRepoStore.setState((s) => {
    const { [path]: _gone, ...repos } = s.repos;
    return { repos };
  });
  tops.delete(path);
  void git.stopWatching(path).catch(() => {});
  void git.closeRepo(path).catch(() => {});
}

export async function setPrefs(path: string, change: Partial<RepoPrefs>): Promise<void> {
  const before = repoState(path)?.prefs;
  if (!before) return;
  patch(path, { prefs: { ...before, ...change } });
  await Promise.all(Object.entries(change).map(([key, value]) => git.setRepoPref(path, key, value)));
  if (["currentOnly", "firstParent", "noStashes", "hidden", "solo"].some((key) => key in change)) await loadGraph(path);
}

// ---- reading it again

const reading = new Map<string, { again: boolean; full: boolean; done: Promise<void> }>();

/** Reads the state again. Asked while it is being read, it reads once more at the end and no more. */
export function refresh(path: string, full = true): Promise<void> {
  const running = reading.get(path);
  if (running) {
    running.again = true;
    running.full ||= full;
    return running.done;
  }
  const entry = { again: false, full, done: Promise.resolve() };
  entry.done = (async () => {
    try {
      let whole = full;
      do {
        entry.again = false;
        entry.full = false;
        await readOnce(path, whole);
        whole = entry.full;
      } while (entry.again && repoState(path));
    } finally {
      reading.delete(path);
    }
  })();
  reading.set(path, entry);
  return entry.done;
}

/** Waits for any of `ops` to end, and for what is being read: what is on show is then what they left. */
export async function settled(path: string, ops: string[]): Promise<void> {
  for (;;) {
    const now = reading.get(path)?.done;
    if (now) await now.catch(() => {});
    else if (repoState(path)?.busy.some((op) => ops.includes(op))) await new Promise((done) => setTimeout(done, 30));
    else return;
  }
}

async function readOnce(path: string, full: boolean): Promise<void> {
  if (!full && repoState(path)?.snapshot) {
    const status = await git.getRepoStatus(path);
    patch(path, (now) => ({ snapshot: now.snapshot && { ...now.snapshot, status }, revision: now.revision + 1, behind: false }));
    return;
  }
  // The first time, what is known is shown at once.
  const first = !repoState(path)?.snapshot;
  // After that the graph is read before, and both are shown together: with a commit made between one and
  // the other, a row in sight would be of a state that says nothing of it, and so would its plans.
  const graph = first ? null : await readGraph(path, true);
  const snapshot = await git.getSnapshot(path);
  patch(path, (now) => ({ snapshot, revision: now.revision + 1, behind: false, ...settle(now, snapshot), ...graph?.(now) }));
  if (first) await loadGraph(path, true);
  else if (graph && repoState(path)?.search) void search(path);
}

/** What was on screen and is no longer there is let go; what is there is left as it was. */
function settle(now: RepoState, snapshot: Snapshot): Partial<RepoState> {
  const { selection, centre } = now;
  const change: Partial<RepoState> = {};
  if (selection.kind === "stash" && !snapshot.stashes.some((one) => one.oid === selection.oid)) {
    change.selection = { kind: "working" };
    if (centre.kind === "diff" && centre.source.kind === "stash") change.centre = { kind: "graph" };
  }
  if (centre.kind === "conflict" && !snapshot.operation.conflicts.includes(centre.path)) {
    // That one is done: the next, while there are more.
    const [next] = snapshot.operation.conflicts;
    change.centre = next ? { kind: "conflict", path: next } : { kind: "graph" };
  }
  if (centre.kind === "rebase" && snapshot.operation.kind) change.centre = { kind: "graph" };
  return change;
}

// ---- the graph

/** The first row in sight of each graph, told by the list itself. Not state: nothing is drawn from it. */
export const tops = new Map<string, { row: number; oid: string | null; offset: number }>();

let jumps = 0;
const loads = new Map<string, number>();
const asked = new Set<string>();

/** Loads the graph around what was in sight. With `unlessSame`, only when the refs have moved. */
export async function loadGraph(path: string, unlessSame = false): Promise<void> {
  const change = await readGraph(path, unlessSame);
  if (!change) return;
  patch(path, change);
  if (repoState(path)?.search) void search(path);
}

/**
 * What the graph becomes, or nothing when it stays as it is or another reading has begun. The rows are
 * others, and the commit that was at the top is put back where it was.
 */
async function readGraph(path: string, unlessSame: boolean): Promise<((state: RepoState) => Partial<RepoState>) | null> {
  const now = repoState(path);
  if (!now) return null;
  const n = (loads.get(path) ?? 0) + 1;
  loads.set(path, n);
  const view = viewOf(now.prefs);
  const top = tops.get(path);
  try {
    if (unlessSame && now.graph) {
      const probe = await git.listCommitsPage(path, view, 0, 0, now.graph.sequence);
      if (!probe.stale || loads.get(path) !== n) return null;
    }
    let row = 0;
    if (top?.oid) row = (await git.locateCommit(path, view, top.oid))?.[0] ?? Math.max(0, top.row - 1);
    const at = Math.floor(row / PAGE);
    const wanted = at > 0 && row % PAGE < 40 ? [at - 1, at] : [at, at + 1];
    const first = await git.listCommitsPage(path, view, wanted[0] * PAGE, PAGE * 2, null);
    if (loads.get(path) !== n) return null;
    const pages: Record<number, Page> = {};
    wanted.forEach((page, i) => {
      const commits = first.commits.slice(i * PAGE, (i + 1) * PAGE);
      if (commits.length) pages[page] = { commits, cells: first.cells.slice(i * PAGE, (i + 1) * PAGE) };
    });
    return (state) => (loads.get(path) !== n ? {} : {
      graph: {
        sequence: first.sequence, total: first.total, width: first.width, head: first.head, pages,
        reach: Math.min(first.total, Math.max(state.graph?.reach ?? 0, wanted[0] * PAGE + first.commits.length)),
      },
      graphError: null,
      // Row 0 is the uncommitted work; the commits begin under it.
      jump: top?.oid ? { n: ++jumps, row: row + 1, offset: top.offset } : state.jump,
    });
  } catch (error) {
    return () => (loads.get(path) === n ? { graphError: String(error) } : {});
  }
}

/** Brings the pages of the rows in sight that are not here. */
export function need(path: string, from: number, to: number): void {
  const graph = repoState(path)?.graph;
  if (!graph) return;
  for (let page = Math.floor(Math.max(0, from) / PAGE); page <= Math.floor(Math.max(0, to) / PAGE); page++) {
    if (page * PAGE >= graph.total || graph.pages[page]) continue;
    const key = `${path}\n${graph.sequence}\n${page}`;
    if (asked.has(key)) continue;
    asked.add(key);
    void git
      .listCommitsPage(path, viewOf(repoState(path)!.prefs), page * PAGE, PAGE, graph.sequence)
      .then((got) => {
        if (got.stale) return void loadGraph(path);
        patch(path, (now) => {
          // It came for a graph that is not on screen any more.
          if (now.graph?.sequence !== got.sequence) return {};
          const pages = { ...now.graph.pages, [page]: { commits: got.commits, cells: got.cells } };
          const here = Object.keys(pages).map(Number);
          if (here.length > KEPT_PAGES) {
            here.sort((a, b) => Math.abs(b - page) - Math.abs(a - page));
            for (const far of here.slice(0, here.length - KEPT_PAGES)) delete pages[far];
          }
          return { graph: { ...now.graph, pages, reach: Math.max(now.graph.reach, page * PAGE + got.commits.length) } };
        });
      })
      .catch((error: unknown) => patch(path, { graphError: String(error) }))
      .finally(() => asked.delete(key));
  }
}

/** The commit at a row of the history, when its page is loaded. */
export function commitAt(graph: GraphState | null, row: number): CommitInfo | null {
  return graph?.pages[Math.floor(row / PAGE)]?.commits[row % PAGE] ?? null;
}

export function loadedCommit(state: RepoState, oid: string): CommitInfo | null {
  for (const page of Object.values(state.graph?.pages ?? {})) {
    const found = page.commits.find((one) => one.id === oid);
    if (found) return found;
  }
  return state.search?.result?.commits.find((one) => one.id === oid) ?? null;
}

export const jumpTo = (path: string, row: number) => patch(path, { jump: { n: ++jumps, row, offset: null } });

/** Goes to a commit and selects it, wherever it is. `false` when the view does not have it. */
export async function reveal(path: string, rev: string): Promise<boolean> {
  const now = repoState(path);
  if (!now) return false;
  const found = await git.locateCommit(path, viewOf(now.prefs), rev);
  if (!found) return false;
  const [row, oid] = found;
  if (now.search) endSearch(path);
  need(path, row - 20, row + 40);
  patch(path, (s) => ({
    selection: s.snapshot?.stashes.some((one) => one.oid === oid) ? { kind: "stash", oid } : { kind: "commit", oid },
    picked: [oid],
    centre: { kind: "graph" },
  }));
  jumpTo(path, row + 1);
  return true;
}

// ---- searching

const EMPTY: LogFilter = { text: null, hash: null, path: null, author: null, since: null, until: null };
export const NO_FILTER = EMPTY;
export const isEmpty = (filter: LogFilter) => Object.values(filter).every((value) => value === null || value === "");
let searches = 0;
const searching = new Map<string, string>();

export async function search(path: string, change: Partial<Pick<SearchState, "mode" | "filter">> = {}): Promise<void> {
  const now = repoState(path);
  if (!now) return;
  const mode = change.mode ?? now.search?.mode ?? "all";
  const filter = change.filter ?? now.search?.filter ?? EMPTY;
  const before = searching.get(path);
  if (before) void git.cancelSearch(before).catch(() => {});
  if (isEmpty(filter)) {
    searching.delete(path);
    return patch(path, { search: { mode, filter, running: false, result: null } });
  }
  const id = `search-${++searches}`;
  searching.set(path, id);
  patch(path, { search: { mode, filter, running: true, result: now.search?.result ?? null } });
  try {
    const result = await git.searchCommits(id, path, viewOf(now.prefs), filter, 2000, mode === "loaded" ? (now.graph?.reach ?? 0) : null);
    if (searching.get(path) === id) patch(path, (s) => ({ search: s.search && { ...s.search, running: false, result } }));
  } catch (error) {
    if (searching.get(path) === id) patch(path, (s) => ({ graphError: explain(error).message, search: s.search && { ...s.search, running: false } }));
  }
}

export function endSearch(path: string): void {
  const running = searching.get(path);
  if (running) void git.cancelSearch(running).catch(() => {});
  searching.delete(path);
  patch(path, { search: null });
}

// ---- doing things

/**
 * Runs a change and reads everything again, whatever came of it: a rebase that stops half way has
 * changed plenty. Tells whether it was done; the failure goes to `failed`, which may take it.
 */
export async function run(
  path: string,
  op: string,
  change: () => Promise<unknown>,
  failed: (error: unknown, code: string | null) => void,
): Promise<boolean> {
  patch(path, (now) => ({ busy: [...now.busy, op] }));
  try {
    await change();
    return true;
  } catch (error) {
    failed(error, errorCode(error).code);
    return false;
  } finally {
    patch(path, (now) => {
      const at = now.busy.indexOf(op);
      return { busy: now.busy.filter((_, i) => i !== at), progress: null };
    });
    await refresh(path).catch(() => {});
  }
}
