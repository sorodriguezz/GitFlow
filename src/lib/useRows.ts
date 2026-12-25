import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

/** How many rows of text each row of a list needs, given how wide the list is. */
export type Folded = (width: number) => (row: number) => number;

/** How many columns a line takes, with its tabs where they fall. */
export function columns(text: string): number {
  if (!text.includes("\t")) return text.length;
  let at = 0;
  for (const char of text) at += char === "\t" ? 8 - (at % 8) : 1;
  return at;
}

/** Where each row begins; the last one is where they end. */
export function starts(count: number, height: (row: number) => number): Float64Array {
  const all = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) all[i + 1] = all[i] + height(i);
  return all;
}

/** The row that `y` falls in. */
export function rowAt(tops: Float64Array, y: number): number {
  let [low, high] = [0, Math.max(0, tops.length - 2)];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (tops[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Which rows of a list are in sight when some may be taller than others: only those are drawn. A row that
 * folds has a guessed height until it is drawn, and the one it has from then on.
 * `drawn` goes on what holds the rows, one child each.
 */
export function useRows(list: RefObject<HTMLElement | null>, count: number, height: number, folded: Folded | null, spare = 30) {
  const drawn = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600, width: 0 });
  const [, again] = useState(0);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const read = () => setView((now) => {
      const next = { top: element.scrollTop, height: element.clientHeight, width: element.clientWidth };
      return now.top === next.top && now.height === next.height && now.width === next.width ? now : next;
    });
    read();
    element.addEventListener("scroll", read, { passive: true });
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", read);
      observer.disconnect();
    };
  }, [list]);

  const width = folded ? view.width : 0;
  const known = useMemo(() => {
    const lines = folded && width > 0 ? folded(width) : null;
    const heights = lines && Float64Array.from({ length: count }, (_, i) => lines(i) * height);
    return { heights, tops: heights && starts(count, (i) => heights[i]) };
  }, [count, height, folded, width]);
  const { tops } = known;
  const top = (row: number) => (known.tops ? known.tops[Math.min(row, count)] : row * height);
  const first = tops ? rowAt(tops, view.top) : Math.floor(view.top / height);
  const last = tops ? rowAt(tops, view.top + view.height) + 1 : Math.ceil((view.top + view.height) / height);
  const from = Math.max(0, Math.min(count, first) - spare);
  const to = Math.min(count, last + spare);

  useLayoutEffect(() => {
    const { heights } = known;
    const element = list.current;
    if (!heights || !element || !drawn.current) return;
    let changed = false;
    let above = 0;
    [...drawn.current.children].forEach((child, i) => {
      const row = from + i;
      const real = (child as HTMLElement).offsetHeight;
      if (row >= count || !real || real === heights[row]) return;
      if (row < first) above += real - heights[row];
      heights[row] = real;
      changed = true;
    });
    if (!changed) return;
    known.tops = starts(count, (i) => heights[i]);
    // What is being read stays where it is.
    if (above) element.scrollTop += above;
    again((n) => n + 1);
  });

  return { from, to, top, total: top(count), drawn, heightOf: (row: number) => top(row + 1) - top(row) };
}
