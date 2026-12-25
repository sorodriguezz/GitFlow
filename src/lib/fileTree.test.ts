import { expect, it } from "vitest";
import { treeRows } from "./fileTree";

const file = (path: string) => ({ path, oldPath: null, status: "modified", submodule: false });
const files = [file("src/app/deep/a.ts"), file("src/app/deep/b.ts"), file("src/top.ts"), file("README.md")];

it("puts files in their folders, and a chain of folders in one row", () => {
  expect(treeRows(files, new Set()).map((one) => [one.key, one.name, one.depth])).toEqual([
    ["src/", "src", 0], ["src/app/deep/", "app/deep", 1], ["src/app/deep/a.ts", "a.ts", 2], ["src/app/deep/b.ts", "b.ts", 2], ["src/top.ts", "top.ts", 1], ["README.md", "README.md", 0],
  ]);
});
it("a folder that is shut still says which files it has", () => {
  const rows = treeRows(files, new Set(["src/"]));
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ open: false, files: ["src/app/deep/a.ts", "src/app/deep/b.ts", "src/top.ts"] });
});
