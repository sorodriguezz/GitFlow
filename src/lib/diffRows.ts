import type { DiffHunkInfo, DiffLine } from "../types/domain";
import { wordDiff, type Span } from "./wordDiff";

export interface Line {
  /** Its place among the lines of the diff: the same in both ways of showing it. */
  n: number;
  hunk: number;
  line: DiffLine;
  spans: Span[] | null;
}

export type DiffRow =
  | { kind: "hunk"; hunk: number; header: string }
  | { kind: "line"; line: Line }
  | { kind: "pair"; left: Line | null; right: Line | null };

export const isChange = (line: DiffLine) => line.origin === "+" || line.origin === "-";

/** The text of a line as it is drawn: without its end, which is said apart when it is unusual. */
export const lineText = (line: DiffLine) => line.content.replace(/\r?\n$/, "");

/** The hunks as rows. A removed line and the added one that takes its place are read together. */
export function diffRows(hunks: DiffHunkInfo[], split: boolean, headers = true): { rows: DiffRow[]; lines: Line[]; longest: number } {
  const rows: DiffRow[] = [];
  const lines: Line[] = [];
  let longest = 0;
  hunks.forEach((hunk, h) => {
    if (headers) rows.push({ kind: "hunk", hunk: h, header: hunk.header.trim() });
    const all = hunk.lines.map((line): Line => {
      const made = { n: lines.length, hunk: h, line, spans: null };
      lines.push(made);
      longest = Math.max(longest, line.content.length);
      return made;
    });
    for (let i = 0; i < all.length; ) {
      if (!isChange(all[i].line)) {
        const one = all[i++];
        rows.push(split && one.line.origin === " " ? { kind: "pair", left: one, right: one } : { kind: "line", line: one });
        continue;
      }
      const removed: Line[] = [];
      const added: Line[] = [];
      const rest: Line[] = [];
      while (i < all.length && all[i].line.origin !== " ") {
        const one = all[i++];
        (one.line.origin === "-" ? removed : one.line.origin === "+" ? added : rest).push(one);
      }
      for (let k = 0; k < Math.min(removed.length, added.length); k++) {
        const spans = wordDiff(lineText(removed[k].line), lineText(added[k].line));
        if (spans) [removed[k].spans, added[k].spans] = spans;
      }
      if (split) for (let k = 0; k < Math.max(removed.length, added.length); k++) rows.push({ kind: "pair", left: removed[k] ?? null, right: added[k] ?? null });
      else rows.push(...[...removed, ...added].map((line): DiffRow => ({ kind: "line", line })));
      rows.push(...rest.map((line): DiffRow => ({ kind: "line", line })));
    }
  });
  return { rows, lines, longest };
}
