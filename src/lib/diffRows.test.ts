import { describe, expect, it } from "vitest";
import { diffRows } from "./diffRows";
import { wordDiff } from "./wordDiff";

const line = (origin: string, content: string) => ({ origin, content: `${content}\n`, old_lineno: null, new_lineno: null });
const hunk = { header: "@@ -1,3 +1,3 @@\n", lines: [line(" ", "a"), line("-", "total = 1"), line("-", "gone"), line("+", "total = 2"), line(" ", "z")] };

describe("diffRows", () => {
  it("keeps every line once, in both ways of showing it", () => {
    const one = diffRows([hunk], false);
    expect(one.rows.map((row) => (row.kind === "line" ? row.line.line.origin : row.kind))).toEqual(["hunk", " ", "-", "-", "+", " "]);
    const two = diffRows([hunk], true);
    expect(two.rows.map((row) => (row.kind === "pair" ? [row.left?.line.content, row.right?.line.content] : row.kind))).toEqual([
      "hunk", ["a\n", "a\n"], ["total = 1\n", "total = 2\n"], ["gone\n", undefined], ["z\n", "z\n"],
    ]);
    expect(two.lines.map((one) => one.n)).toEqual([0, 1, 2, 3, 4]);
  });
  it("points at the words that are others, and at none when the line is another", () => {
    expect(wordDiff("total = 1", "total = 2")?.[1]).toEqual([{ text: "total = ", changed: false }, { text: "2", changed: true }]);
    expect(wordDiff("return x", "import { y } from 'z'")).toBeNull();
    expect(wordDiff("same", "same")).toBeNull();
  });
});
