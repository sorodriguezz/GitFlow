import { beforeEach, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ getSnapshot: vi.fn(), listCommitsPage: vi.fn(), locateCommit: vi.fn() }));
vi.mock("../lib/tauri/commands", () => calls);
import { NO_PREFS, refresh, run, settled, useRepoStore, type RepoState } from "./repoStore";

/** Where the branch is, in a repository somebody else is also writing in. */
let tip = "";
beforeEach(() => {
  vi.resetAllMocks();
  tip = "one";
  calls.getSnapshot.mockImplementation(async () => ({ status: { head_oid: tip }, stashes: [], operation: { conflicts: [], kind: null } }));
  calls.listCommitsPage.mockImplementation(async (_path, _view, _skip, _limit, expected) => ({ stale: expected !== null && expected !== tip, sequence: tip, commits: [{ id: tip }], cells: [], total: 1, width: 1, head: 0 }));
  useRepoStore.setState({ repos: { r: { path: "r", snapshot: null, graph: null, prefs: NO_PREFS, selection: { kind: "working" }, centre: { kind: "graph" }, search: null, revision: 0, busy: [] } as unknown as RepoState } });
});

it("never shows a commit that the state on show knows nothing of", async () => {
  await refresh("r");
  const seen: [string | undefined, string | null | undefined][] = [];
  const stop = useRepoStore.subscribe(({ repos: { r } }) => seen.push([r.graph?.pages[0]?.commits[0].id, r.snapshot?.status.head_oid]));
  tip = "two";
  // A commit from a terminal as soon as the first of the two has been read.
  for (const one of [calls.getSnapshot, calls.listCommitsPage]) {
    const read = one.getMockImplementation()!;
    one.mockImplementation(async (...args: unknown[]) => {
      const got = await read(...args);
      if (one === calls.getSnapshot || !got.stale) tip = "three";
      return got;
    });
  }
  await refresh("r");
  const order = ["one", "two", "three"];
  expect(seen.length).toBeGreaterThan(0);
  for (const [row, state] of seen) expect(order.indexOf(state!)).toBeGreaterThanOrEqual(order.indexOf(row!));
  await refresh("r");
  stop();
  expect(seen.at(-1)).toEqual(["three", "three"]);
});

it("waits for what is under way, and for what it leaves to be read", async () => {
  await refresh("r");
  let end = () => {};
  const doing = run("r", "undo", () => new Promise<void>((done) => (end = () => ((tip = "two"), done()))), () => {});
  const after = settled("r", ["undo"]).then(() => useRepoStore.getState().repos.r.snapshot?.status.head_oid);
  // What is not waited for does not hold it.
  await settled("r", ["redo"]);
  end();
  expect(await after).toBe("two");
  await doing;
});
