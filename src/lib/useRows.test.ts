import { describe, expect, it } from "vitest";
import { columns, rowAt, starts } from "./useRows";

describe("rows of several heights", () => {
  it("counts the columns of a line, with its tabs", () => {
    expect(["", "abc", "\ta", "ab\tc", "12345678\t"].map(columns)).toEqual([0, 3, 9, 9, 16]);
  });
  it("finds the row at a height", () => {
    const tops = starts(4, (i) => [20, 60, 20, 40][i]);
    expect([...tops]).toEqual([0, 20, 80, 100, 140]);
    expect([0, 19, 20, 79, 80, 139, 900].map((y) => rowAt(tops, y))).toEqual([0, 0, 1, 1, 2, 3, 3]);
    expect(rowAt(starts(0, () => 0), 50)).toBe(0);
  });
});
