import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { columns, useRows, type Folded } from "../../lib/useRows";
import { diffRows, isChange, lineText, type DiffRow, type Line } from "../../lib/diffRows";
import { useShortcutHandlers } from "../../lib/shortcutHandlers";
import { tokenizeAll, type Token } from "../../lib/syntax";
import { buttonClass } from "../common/Button";
import { code } from "./Code";
import { useT } from "../../state/languageStore";
import { useLook } from "../../state/look";
import type { DiffHunkInfo, DiffLine } from "../../types/domain";

const HEIGHT = 20;
const CHAR = 7.23;

/** Each side is read as the text it was: what one opens does not go on in the other. */
function colorsOf(file: string, lines: Line[]): (Token[] | null)[] | null {
  const out: (Token[] | null)[] = [];
  for (let at = 0; at < lines.length; ) {
    let end = at;
    while (end < lines.length && lines[end].hunk === lines[at].hunk) end++;
    const hunk = lines.slice(at, end);
    for (const side of ["-", "+"]) {
      const own = hunk.filter((one) => one.line.origin === side || one.line.origin === " ");
      const tokens = tokenizeAll(file, own.map((one) => lineText(one.line)));
      if (!tokens) return null;
      own.forEach((one, i) => (out[one.n] = tokens[i]));
    }
    at = end;
  }
  return out;
}

export interface DiffActions {
  /** What a block or some lines can go through, in words, with what does it. */
  verbs: { id: string; block: string; lines: (n: number) => string; danger?: boolean; run: (what: { hunk: DiffHunkInfo } | { lines: DiffLine[] }) => void }[];
}

/**
 * The lines of a change. Only those in sight are in the document. The mark beside a changed line picks
 * it: with a click, by sliding over several, or with Shift; and from the keyboard with the arrows and Space.
 */
export function DiffLines({ hunks, split, headers, actions, label, file, onEdge }: {
  hunks: DiffHunkInfo[];
  split: boolean;
  headers: boolean;
  actions: DiffActions | null;
  label: string;
  /** Its name says in what language it is. */
  file: string;
  /** There is no other change this way: the next file, if there is one. */
  onEdge?: (by: 1 | -1) => void;
}) {
  const t = useT();
  const [look] = useLook();
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(0);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [active, setActive] = useState(0);
  const anchor = useRef(0);
  const { rows, lines, longest } = useMemo(() => diffRows(hunks, split, headers), [hunks, split, headers]);
  const { wrap } = look;
  // What a line has for itself: the pane, or half of it, without the numbers and the mark.
  const folded = useMemo((): Folded | null => {
    if (!wrap) return null;
    return (width) => {
      const room = Math.max(10, Math.floor(((split ? width / 2 - 57 : width - 97) - 20) / CHAR));
      const needs = (one: Line | null) => (one ? Math.max(1, Math.ceil(columns(lineText(one.line)) / room)) : 1);
      return (i) => {
        const row = rows[i];
        return row.kind === "hunk" ? 1 : row.kind === "line" ? needs(row.line) : Math.max(needs(row.left), needs(row.right));
      };
    };
  }, [wrap, split, rows]);
  const { from, to, top, total, drawn, heightOf } = useRows(scroller, rows.length, HEIGHT, folded);
  const colors = useMemo(() => (look.plain ? null : colorsOf(file, lines)), [file, lines, look.plain]);

  /** The first row of each run of changes. */
  const runs = useMemo(() => {
    const changes = rows.map((row) => (row.kind === "line" ? isChange(row.line.line) : row.kind === "pair" && row.left !== row.right));
    return changes.flatMap((yes, i) => (yes && !changes[i - 1] ? [i] : []));
  }, [rows]);
  const jump = (by: 1 | -1) => {
    const next = by > 0 ? runs.find((row) => row > active) : runs.findLast((row) => row < active);
    if (next === undefined) return onEdge?.(by);
    setActive(next);
    const box = scroller.current!;
    box.scrollTop = Math.max(0, top(next) - box.clientHeight / 3);
  };
  useShortcutHandlers({ "diff.next": () => jump(1), "diff.previous": () => jump(-1) }, { root: scroller });

  // Others came: what was picked was of the ones before.
  useEffect(() => setPicked(new Set()), [hunks]);
  useEffect(() => setActive((now) => Math.min(now, Math.max(0, rows.length - 1))), [rows]);
  // The whole file is on show: it begins at the first thing that changed.
  useEffect(() => {
    if (headers) return;
    const first = rows.findIndex((row) => (row.kind === "line" ? isChange(row.line.line) : row.kind === "pair" && row.left !== row.right));
    if (first > 8) scroller.current!.scrollTop = top(first - 6);
  }, [headers]);

  const range = (a: number, b: number) => {
    const set = new Set<number>();
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) if (lines[n] && isChange(lines[n].line)) set.add(n);
    return set;
  };
  const press = (event: PointerEvent, n: number) => {
    if (event.button !== 0 || !actions) return;
    event.preventDefault();
    scroller.current?.focus({ preventScroll: true });
    if (event.shiftKey) return setPicked(range(anchor.current, n));
    const base = new Set(picked);
    const adding = !base.has(n);
    anchor.current = n;
    const paint = (end: number) => {
      const next = new Set(base);
      for (const one of range(n, end)) {
        if (adding) next.add(one);
        else next.delete(one);
      }
      setPicked(next);
    };
    paint(n);
    const move = (e: globalThis.PointerEvent) => {
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-n]");
      if (over) paint(Number(over.dataset.n));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const linesOf = (row: DiffRow | undefined): Line[] =>
    !row || row.kind === "hunk" ? [] : (row.kind === "line" ? [row.line] : [row.left, row.right].filter((one): one is Line => !!one)).filter((one) => isChange(one.line));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const page = Math.floor((scroller.current?.clientHeight ?? 400) / HEIGHT) - 1;
    const steps: Record<string, number> = { ArrowDown: active + 1, ArrowUp: active - 1, PageDown: active + page, PageUp: active - page, Home: 0, End: rows.length - 1 };
    if (event.key in steps) {
      event.preventDefault();
      const next = Math.max(0, Math.min(rows.length - 1, steps[event.key]));
      setActive(next);
      if (event.shiftKey && actions) {
        const set = new Set(picked);
        for (let row = Math.min(active, next); row <= Math.max(active, next); row++) linesOf(rows[row]).forEach((one) => set.add(one.n));
        setPicked(set);
      }
      const box = scroller.current!;
      const [y, tall] = [top(next), heightOf(next)];
      if (y < box.scrollTop) box.scrollTop = y;
      else if (y + tall > box.scrollTop + box.clientHeight) box.scrollTop = y + tall - box.clientHeight;
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      if (bar.current) bar.current.scrollLeft += event.key === "ArrowRight" ? 60 : -60;
    } else if (event.key === " " && actions) {
      event.preventDefault();
      const row = rows[active];
      const all = row?.kind === "hunk" ? lines.filter((one) => one.hunk === row.hunk && isChange(one.line)) : linesOf(row);
      const every = all.length > 0 && all.every((one) => picked.has(one.n));
      setPicked((now) => new Set(every ? [...now].filter((n) => !all.some((one) => one.n === n)) : [...now, ...all.map((one) => one.n)]));
    } else if (event.key === "Enter" && actions && picked.size) {
      event.preventDefault();
      actions.verbs[0].run({ lines: chosen() });
    } else if (event.key === "Escape" && picked.size) {
      event.stopPropagation();
      setPicked(new Set());
    }
  };
  const chosen = () => lines.filter((one) => picked.has(one.n)).map((one) => one.line);

  const written = (one: Line): ReactNode => {
    const word = one.line.origin === "-" ? "var(--cf-removed-word)" : "var(--cf-added-word)";
    return (
      <span className={wrap ? "block select-text whitespace-pre-wrap pr-4 [overflow-wrap:anywhere]" : "inline-block min-w-full select-text whitespace-pre pr-4"} style={wrap ? undefined : { transform: `translateX(${-x}px)` }}>
        {code(lineText(one.line), colors?.[one.n], one.spans, word)}
        {isChange(one.line) && one.line.content.endsWith("\r") && <span className="text-[var(--cf-text-faint)]">␍</span>}
      </span>
    );
  };
  const number = (value: number | null) => <span className="w-10 shrink-0 select-none pr-2 text-right text-[11px] text-[var(--cf-text-faint)]">{value ?? ""}</span>;
  const half = (one: Line | null, side: "old" | "new" | "both") => {
    if (!one) return <span className="min-w-0 flex-1 bg-[repeating-linear-gradient(-45deg,transparent_0_4px,var(--cf-hover)_4px_5px)]" />;
    const changed = isChange(one.line);
    const on = picked.has(one.n);
    const tint = one.line.origin === "+" ? "var(--cf-added)" : one.line.origin === "-" ? "var(--cf-removed)" : undefined;
    return (
      <span className={`flex min-w-0 flex-1 ${wrap ? "items-stretch" : "items-center"}`} style={{ background: tint }}>
        <span
          data-n={changed ? one.n : undefined}
          role={changed && actions ? "checkbox" : undefined}
          aria-checked={changed && actions ? on : undefined}
          aria-label={changed && actions ? t("diff.pick", { n: one.line.new_lineno ?? one.line.old_lineno ?? 0 }) : undefined}
          onPointerDown={changed ? (event) => press(event, one.n) : undefined}
          className={`group/mark flex shrink-0 select-none ${wrap ? "items-start" : "h-full items-center"} ${changed && actions ? "cursor-pointer hover:bg-[var(--cf-press)]" : ""} ${on ? "!bg-[var(--cf-accent-fill)] [&_*]:!text-[var(--cf-on-accent)]" : ""}`}
        >
          {side !== "new" && number(one.line.old_lineno)}
          {side !== "old" && number(one.line.new_lineno)}
          <span className="w-4 text-center font-semibold text-[var(--cf-text-muted)]">{on ? "✓" : changed ? (one.line.origin === "-" ? "−" : "+") : ""}</span>
        </span>
        <span className="min-w-0 flex-1 overflow-hidden pl-1">{written(one)}</span>
      </span>
    );
  };

  const n = picked.size;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scroller}
        role="listbox"
        aria-label={label}
        aria-multiselectable={actions ? true : undefined}
        aria-activedescendant={`line-${active}`}
        tabIndex={0}
        data-diff
        onKeyDown={onKeyDown}
        onWheel={(event) => {
          if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && bar.current) bar.current.scrollLeft += event.deltaX;
        }}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden font-mono text-[12px] leading-[20px]"
      >
        <div style={{ height: total }}>
          <div ref={drawn} style={{ transform: `translateY(${top(from)}px)` }}>
            {rows.slice(from, to).map((row, i) => {
              const at = from + i;
              const own = { id: `line-${at}`, role: "option", "aria-selected": linesOf(row).some((one) => picked.has(one.n)), "data-active": active === at, onPointerDownCapture: () => setActive(at), style: wrap ? { minHeight: HEIGHT } : { height: HEIGHT } } as const;
              if (row.kind === "hunk") {
                return (
                  <div key={at} {...own} className="group/hunk sticky flex items-center gap-1 bg-[var(--cf-sunken)] pl-3 pr-1 text-[11px] text-[var(--cf-text-muted)]">
                    <span className="min-w-0 flex-1 truncate">{row.header}</span>
                    {actions?.verbs.map((verb) => (
                      <button key={verb.id} type="button" tabIndex={-1} onClick={() => verb.run({ hunk: hunks[row.hunk] })} className={`h-[18px] shrink-0 rounded px-1.5 font-sans text-[11px] font-medium hover:bg-[var(--cf-press)] ${verb.danger ? "text-[var(--cf-danger)]" : "text-[var(--cf-text)]"}`}>
                        {verb.block}
                      </button>
                    ))}
                  </div>
                );
              }
              return (
                <div key={at} {...own} className="flex">
                  {row.kind === "line" ? (
                    " +-".includes(row.line.line.origin) ? half(row.line, "both") : <span className="pl-24 text-[11px] italic text-[var(--cf-text-faint)]">{t("diff.noNewline")}</span>
                  ) : (
                    <>
                      {half(row.left, "old")}
                      <span className="w-px shrink-0 bg-[var(--cf-border)]" />
                      {half(row.right, "new")}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div ref={bar} hidden={wrap} onScroll={(event) => setX(event.currentTarget.scrollLeft)} className="h-2.5 shrink-0 overflow-x-auto overflow-y-hidden">
        <div style={{ width: split ? `calc(50% + ${Math.ceil(longest * CHAR) + 70}px)` : Math.ceil(longest * CHAR) + 120 }} className="h-px" />
      </div>
      {actions && n > 0 && (
        <div role="status" className="flex h-10 shrink-0 items-center gap-2 border-t border-[var(--cf-border)] px-3 text-[12.5px]">
          <span className="flex-1">{t("diff.picked", { n })}</span>
          <button type="button" className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => setPicked(new Set())}>{t("diff.unpick")}</button>
          {[...actions.verbs].reverse().map((verb) => (
            <button key={verb.id} type="button" className={buttonClass({ variant: verb.danger ? "danger-ghost" : "primary", size: "sm" })} onClick={() => verb.run({ lines: chosen() })}>
              {verb.lines(n)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
