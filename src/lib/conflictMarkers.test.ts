import { describe, expect, it } from "vitest";
import { linesOf, parseConflicts, settle } from "./conflictMarkers";

const text = "a\r\n<<<<<<< ours\r\nmine\r\n||||||| base\r\nold\r\n=======\r\nyours\r\n>>>>>>> theirs\r\nz\nTitle\n=======\nend";

describe("conflict markers", () => {
  it("finds the block and not the heading", () => {
    const [block, ...rest] = parseConflicts(text);
    expect(rest).toEqual([]);
    expect(linesOf(text, block.ours)).toEqual(["mine\r"]);
    expect(linesOf(text, block.base!)).toEqual(["old\r"]);
    expect(linesOf(text, block.theirs)).toEqual(["yours\r"]);
  });
  it("settles one side, the other or both, and touches nothing else", () => {
    const [block] = parseConflicts(text);
    expect(settle(text, block, "ours")).toBe("a\r\nmine\r\nz\nTitle\n=======\nend");
    expect(settle(text, block, "theirs-ours")).toBe("a\r\nyours\r\nmine\r\nz\nTitle\n=======\nend");
  });
  it("does not take one that is not whole", () => {
    expect(parseConflicts("<<<<<<< a\nx\n<<<<<<< b\n1\n=======\n2\n>>>>>>> c\n<<<<<<< d\n=======\n")).toHaveLength(1);
    expect(parseConflicts("<<<<<<<< eight\n=======\n>>>>>>> c")).toEqual([]);
  });
  it("a side with nothing leaves nothing", () => {
    const empty = "<<<<<<< a\n=======\nnew\n>>>>>>> b\nz";
    expect(settle(empty, parseConflicts(empty)[0], "ours")).toBe("z");
  });
});
