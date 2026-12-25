import { describe, expect, it } from "vitest";
import type { BranchInfo, Snapshot } from "../types/domain";
import { refRows } from "./refTree";

const branch = (name: string, remote = false): BranchInfo => ({
  name, is_head: name === "main", is_remote: remote, upstream: null, ahead: 0, behind: 0, target: "a".repeat(40), tip_time: 0, is_locked: false, lock_source: null,
  full_ref: `refs/${remote ? "remotes" : "heads"}/${name}`, upstream_gone: false, worktree: null,
});
const snapshot = {
  branches: [branch("main"), branch("feature/pagos"), branch("feature/ui/menu"), branch("origin/main", true), branch("origin/feature/pagos", true)],
  tags: [{ name: "v1/a", target_oid: "", message: "", annotated: false }],
  stashes: [], worktrees: [], submodules: [], remotes: [{ name: "origin", url: "", push_url: null }, { name: "copy", url: "", push_url: null }],
} as unknown as Snapshot;
const keys = (folded: string[] = [], query = "", stars: string[] = []) => refRows(snapshot, folded, stars, query).map((one) => one.key);

describe("refRows", () => {
  it("groups names by their slashes", () => {
    expect(keys()).toEqual([
      "local", "local/feature/", "local/feature/ui/", "local:refs/heads/feature/ui/menu", "local:refs/heads/feature/pagos", "local:refs/heads/main",
      "remote", "remote/origin/", "remote/origin/feature/", "remote:refs/remotes/origin/feature/pagos", "remote:refs/remotes/origin/main", "remote/copy/",
      "tags", "tags/v1/", "tags:refs/tags/v1/a",
    ]);
  });
  it("keeps what is shut out, and opens it to show what is looked for", () => {
    expect(keys(["local/feature/", "remote", "tags"])).toEqual(["local", "local/feature/", "local:refs/heads/main", "remote", "tags"]);
    expect(keys(["local", "local/feature/", "remote"], "pagos")).toEqual([
      "local", "local/feature/", "local:refs/heads/feature/pagos", "remote", "remote/origin/", "remote/origin/feature/", "remote:refs/remotes/origin/feature/pagos",
    ]);
  });
  it("puts the favourites first, without their folders", () => {
    expect(keys(["local", "remote", "tags"], "", ["refs/heads/feature/pagos", "refs/heads/gone"])[1]).toBe("star:refs/heads/feature/pagos");
  });
});
