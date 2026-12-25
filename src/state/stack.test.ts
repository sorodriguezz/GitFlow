import { describe, expect, it } from "vitest";
import type { BranchInfo, Snapshot } from "../types/domain";
import { inside } from "./stack";

const branch = (name: string, target: string, more: Partial<BranchInfo> = {}) => ({ name, target, is_head: false, is_remote: false, is_locked: false, worktree: null, ...more }) as BranchInfo;
const snapshot = (branches: BranchInfo[], carries = true) => ({ branches, carries }) as Snapshot;
const names = (found: ReturnType<typeof inside>) => ({ go: found.go.map((one) => one.name), stay: found.stay.map((one) => one.name) });

describe("the branches inside what is written again", () => {
  const all = [
    branch("top", "c", { is_head: true }), branch("under", "b"), branch("before", "c"), branch("apart", "x"), branch("origin/under", "b", { is_remote: true }),
    branch("locked", "a", { is_locked: true }), branch("elsewhere", "a", { worktree: "/other" }),
  ];
  const commits = ["a", "b", "c"].map((id) => ({ id }));
  it("go along unless they cannot, and the one kept at the tip is left alone", () => {
    expect(names(inside(snapshot(all), commits, "top"))).toEqual({ go: ["under"], stay: ["locked", "elsewhere"] });
  });
  it("stay with a Git that cannot take them", () => {
    expect(names(inside(snapshot(all, false), commits, "top"))).toEqual({ go: [], stay: ["under", "locked", "elsewhere"] });
  });
});
