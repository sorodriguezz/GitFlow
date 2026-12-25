import { afterAll, beforeAll } from "vitest";
import { World } from "../fixtures/git.mjs";
import type * as D from "../../src/types/domain";
import { closeAll, launch, newProfile, type App } from "./driver";

/**
 * One application and one world for a file of tests. What the app says and does goes through its own
 * commands, with their permissions, and is held against what git says of the same repository.
 */
export interface Bench {
  app: App;
  world: World;
  call: <T = void>(command: string, args?: object) => Promise<T>;
  /** git, in a repository of this world. */
  git: (at: string, args: string | string[], options?: object) => string;
  /** Opens it in the app and trusts it. */
  open: (at: string) => Promise<string>;
  snapshot: (path: string) => Promise<D.Snapshot>;
  /** Commits what is staged the way the window does. */
  commit: (path: string, message: string, more?: Partial<D.CommitRequest>) => Promise<string>;
  /** The changed lines of a file, and the blocks they are in. */
  hunks: (path: string, file: string, kind?: "staged" | "unstaged") => Promise<D.DiffHunkInfo[]>;
}

export const ALL: D.GraphView = { currentOnly: false, firstParent: false, hidden: [], solo: [], noStashes: false };
export const DIFF: D.FileDiffOptions = { context: 3, ignoreWhitespace: false, maxLines: null };
export const changed = (hunks: D.DiffHunkInfo[]) => hunks.flatMap((one) => one.lines).filter((one) => one.origin === "+" || one.origin === "-");
/** Fails with what it was refused for. */
export const refusal = (promise: Promise<unknown>): Promise<string> => promise.then((value) => `it was done: ${JSON.stringify(value)}`, (error: Error) => error.message);

export function bench(): Bench {
  const it = {} as Bench;
  beforeAll(async () => {
    it.world = new World();
    it.app = await launch(newProfile(), it.world.env);
    it.call = (command, args = {}) => it.app.invoke(command, args);
    it.git = (at, args, options) => it.world.git(at, args, options) as string;
    it.open = async (at) => {
      const { path } = await it.call<D.Opened>("open_repo", { path: it.world.path(at) });
      await it.call("trust_repo", { path });
      return path;
    };
    it.snapshot = (repoPath) => it.call("get_snapshot", { repoPath });
    it.commit = async (repoPath, message, more = {}) => {
      const { status } = await it.snapshot(repoPath);
      return it.call("commit", { repoPath, request: { message, amend: false, accepted: null, target: { branch: status.current_branch, headOid: status.head_oid, indexVersion: status.index_version }, ...more } });
    };
    it.hunks = async (repoPath, path, kind = "unstaged") => (await it.call<D.FileDiff>("get_file_diff", { repoPath, source: { kind }, path, oldPath: null, options: DIFF })).diff?.hunks ?? [];
  }, 40_000);
  afterAll(async () => {
    await closeAll();
    it.world.remove();
  });
  return it;
}
