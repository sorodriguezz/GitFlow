import { describe, expect, it } from "vitest";
import { foldersOf } from "../lib/fileTree";
import { toRows, type PlanRow } from "../lib/rebasePlan";
import type { PlanCommit } from "../types/domain";
import { joined, landed } from "./editHistory";

const rows = (...ids: string[]) => toRows(ids.map((id) => ({ id, message: `says ${id}` }) as PlanCommit));
const says = (list: PlanRow[]) => list.map((one) => `${one.action} ${one.commit.id}: ${one.message}`);

describe("the plans that are made without asking", () => {
  it("puts together those chosen where the oldest is, with one message", () => {
    expect(says(joined(rows("a", "b", "c", "d", "e"), new Set(["b", "d", "e"]), "all"))).toEqual([
      "pick a: says a", "pick b: says b", "squash d: says d", "squash e: all", "pick c: says c",
    ]);
  });

  it("follows a commit to what it has become", () => {
    const plan = joined(rows("a", "b", "c", "d"), new Set(["b", "d"]), "both");
    const after = ["a2", "b2", "c2"];
    expect(["a", "b", "d", "c"].map((id) => landed(plan, id, after))).toEqual(["a2", "b2", "b2", "c2"]);
    const without = rows("a", "b", "c").map((one): PlanRow => (one.commit.id === "b" ? { ...one, action: "drop" } : one));
    expect(["a", "b", "c", "z"].map((id) => landed(without, id, ["a2", "c2"]))).toEqual(["a2", null, "c2", null]);
  });
});

describe("the folders of a tree", () => {
  it("are all of those over its files, once", () => {
    const names = [...foldersOf(["a/b/c.txt", "a/d.txt", "e.txt"].map((path) => ({ path })) as never)];
    expect(names.sort()).toEqual(["a/", "a/b/"]);
  });
});
