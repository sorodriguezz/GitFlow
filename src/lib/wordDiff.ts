/** A stretch of a line, and whether the other one does not have it. */
export interface Span {
  text: string;
  changed: boolean;
}

const LONGEST = 160;
const split = (line: string): string[] => line.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

const join = (words: string[], same: boolean[]): Span[] => {
  const spans: Span[] = [];
  words.forEach((text, i) => {
    const last = spans[spans.length - 1];
    if (last && last.changed === !same[i]) last.text += text;
    else spans.push({ text, changed: !same[i] });
  });
  return spans;
};

/**
 * What is different between a line and the one that takes its place, word by word. When they have
 * little in common there is nothing to point at, and both come whole.
 */
export function wordDiff(before: string, after: string): [Span[], Span[]] | null {
  if (before === after) return null;
  const [a, b] = [split(before), split(after)];
  if (a.length > LONGEST || b.length > LONGEST) return null;
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const [sameA, sameB] = [a.map(() => false), b.map(() => false)];
  let kept = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      sameA[i] = sameB[j] = true;
      kept += a[i].trim().length;
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  if (kept * 3 < Math.min(before.trim().length, after.trim().length)) return null;
  return [join(a, sameA), join(b, sameB)];
}
