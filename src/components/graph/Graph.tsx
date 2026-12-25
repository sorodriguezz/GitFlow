import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { GitCommitVertical, SearchX } from "lucide-react";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { EmptyState } from "../common/EmptyState";
import { Lanes, ROW, STEP, type Mark } from "./Lanes";
import { labelsOf, type Label } from "./RefLabels";
import { CommitRow, type RowActions, type Widths } from "./Row";
import { SearchBar } from "./SearchBar";
import { startDrag, wasDrag } from "../../lib/drag";
import { errorText } from "../../state/toastStore";
import { branchMenu, commitMenu, placeOf, stashMenu, tagMenu } from "../../lib/menus";
import { useShortcutHandlers } from "../../lib/shortcutHandlers";
import { checkout, checkoutRemote } from "../../state/actions";
import { useLanguageStore, useT } from "../../state/languageStore";
import { useLayoutStore, type Column } from "../../state/layoutStore";
import { PAGE, commitAt, need, patch, repoState, reveal, tops } from "../../state/repoStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import { NARROW } from "../../state/layoutStore";
import { useUiStore } from "../../state/uiStore";
import type { Cell, CommitInfo } from "../../types/domain";

const COLUMNS: Column[] = ["graph", "refs", "author", "date", "hash"];
/** What goes first when there is no room, and the least the message is left with. */
const DROPS: Column[] = ["hash", "author", "date", "refs"];
const MESSAGE = 180;
const SPARE = 12;

interface Open {
  x: number;
  y: number;
  items: MenuItem[];
  heading?: string;
}

/**
 * The history, one row for each commit, over the uncommitted work, which is always the first. Only the
 * rows in sight are in the document; each draws its own piece of the lines, so nothing has to agree
 * with anything while it slides.
 */
export function Graph() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const snapshot = useSnapshot();
  const graph = useRepo((repo) => repo.graph);
  const failed = useRepo((repo) => repo.graphError);
  const found = useRepo((repo) => repo.search?.result ?? null);
  const selection = useRepo((repo) => repo.selection);
  const picked = useRepo((repo) => repo.picked);
  const jump = useRepo((repo) => repo.jump);
  const columns = useLayoutStore((s) => s.columns);
  const hiddenColumns = useLayoutStore((s) => s.hiddenColumns);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600, width: 900 });
  const [pan, setPan] = useState(0);
  const [menu, setMenu] = useState<Open | null>(null);
  const anchorRow = useRef(0);

  // A search brings its own rows; the uncommitted work is not one of them.
  const lead = found ? 0 : 1;
  const count = found ? found.commits.length : (graph?.total ?? 0) + 1;
  const from = Math.max(0, Math.floor(view.top / ROW) - SPARE);
  const to = Math.min(count, Math.ceil((view.top + view.height) / ROW) + SPARE);
  const at = useCallback((row: number): CommitInfo | null => (found ? (found.commits[row] ?? null) : commitAt(graph, row - 1)), [found, graph]);
  const cellAt = (row: number): Cell | null => (found ? (found.cells[row] ?? null) : (graph?.pages[Math.floor((row - 1) / PAGE)]?.cells[(row - 1) % PAGE] ?? null));

  const widths = useMemo((): Widths => {
    const shown = new Set(COLUMNS.filter((one) => !hiddenColumns.includes(one)));
    const used = () => [...shown].reduce((sum, one) => sum + columns[one], 0);
    for (const one of DROPS) if (view.width - used() < MESSAGE) shown.delete(one);
    const width = (one: Column) => (shown.has(one) ? columns[one] : null);
    return { graph: columns.graph, refs: width("refs"), author: width("author"), date: width("date"), hash: width("hash") };
  }, [columns, hiddenColumns, view.width]);
  const lanes = (found?.width ?? graph?.width ?? 1) * STEP + 12;
  const farthest = Math.max(0, lanes - widths.graph);
  const shift = Math.min(pan, farthest);

  useEffect(() => {
    if (!found) need(path, from - 1, to);
  }, [path, found, graph, from, to]);

  // Where it is, for whoever has to load it again and leave it as it was.
  const remember = useCallback(() => {
    const top = scroller.current?.scrollTop ?? 0;
    const row = Math.floor(top / ROW);
    if (!repoState(path)?.search?.result) tops.set(path, { row, oid: row > 0 ? (commitAt(repoState(path)?.graph ?? null, row - 1)?.id ?? null) : null, offset: row * ROW - top });
  }, [path]);
  const onScroll = () => {
    const element = scroller.current!;
    setView((now) => ({ ...now, top: element.scrollTop }));
    remember();
  };
  useEffect(remember, [remember, graph]);

  useLayoutEffect(() => {
    const element = scroller.current!;
    // Left as it was when it was last on screen.
    const before = tops.get(path);
    if (before) element.scrollTop = before.row * ROW - before.offset;
    let y = element.getBoundingClientRect().top;
    const measure = () => {
      const box = element.getBoundingClientRect();
      // Something opened over it: the rows stay under the eyes that were on them.
      if (element.scrollTop > 0 && box.top !== y) element.scrollTop += box.top - y;
      y = box.top;
      setView({ top: element.scrollTop, height: element.clientHeight, width: element.clientWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [path]);

  const seen = useRef(jump?.n ?? 0);
  const first = useRef(true);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !jump || (jump.n === seen.current && !first.current)) return;
    first.current = false;
    seen.current = jump.n;
    const y = jump.row * ROW;
    if (jump.offset !== null) element.scrollTop = y - jump.offset;
    else if (y < element.scrollTop || y + ROW > element.scrollTop + element.clientHeight) element.scrollTop = y - element.clientHeight / 2 + ROW;
  }, [jump]);

  // ---- choosing

  const chosen = useMemo(() => new Set(selection.kind === "compare" ? [selection.from, selection.to] : selection.kind === "working" ? [] : picked.length > 1 ? picked : [selection.oid]), [selection, picked]);
  const rowOf = useCallback((oid: string): number => {
    if (found) return found.commits.findIndex((one) => one.id === oid);
    for (const [page, { commits }] of Object.entries(repoState(path)?.graph?.pages ?? {})) {
      const n = commits.findIndex((one) => one.id === oid);
      if (n >= 0) return Number(page) * PAGE + n + 1;
    }
    return -1;
  }, [found, path]);
  const current = selection.kind === "working" ? 0 : selection.kind === "compare" ? rowOf(selection.to) : rowOf(selection.oid);

  const select = useCallback((row: number, how: "one" | "add" | "range") => {
    if (row === 0 && !repoState(path)?.search?.result) {
      anchorRow.current = 0;
      return patch(path, { selection: { kind: "working" }, picked: [] });
    }
    const commit = at(row);
    if (!commit) return;
    if (commit.stash) {
      anchorRow.current = row;
      return patch(path, { selection: { kind: "stash", oid: commit.id }, picked: [] });
    }
    patch(path, (now) => {
      let list = [commit.id];
      if (how === "add") {
        const before = now.picked.length ? now.picked : now.selection.kind === "commit" ? [now.selection.oid] : [];
        list = before.includes(commit.id) && before.length > 1 ? before.filter((one) => one !== commit.id) : [...before.filter((one) => one !== commit.id), commit.id];
      } else if (how === "range") {
        const [low, high] = [Math.min(anchorRow.current, row), Math.max(anchorRow.current, row)];
        list = [];
        for (let one = Math.max(low, lead); one <= high; one++) {
          const here = at(one);
          if (here && !here.stash) list.push(here.id);
        }
        // The one it began with is «A».
        if (anchorRow.current > row) list.reverse();
      } else {
        anchorRow.current = row;
      }
      if (how === "add") anchorRow.current = row;
      if (list.length === 2) return { picked: list, selection: { kind: "compare", from: list[0], to: list[1], mergeBase: false } };
      return { picked: list, selection: { kind: "commit", oid: list.includes(commit.id) ? commit.id : list[list.length - 1] } };
    });
  }, [path, at, lead]);

  const go = (row: number, extend = false) => {
    const next = Math.max(0, Math.min(count - 1, row));
    select(next, extend ? "range" : "one");
    const element = scroller.current!;
    const y = next * ROW;
    if (y < element.scrollTop) element.scrollTop = y;
    else if (y + ROW > element.scrollTop + element.clientHeight) element.scrollTop = y + ROW - element.clientHeight;
  };

  /** To a parent or a child of the commit chosen: a child is a row above it that has it as a parent. */
  const kin = (up: boolean) => () => {
    const commit = current >= 0 ? at(current) : null;
    if (!commit) return false;
    if (!up) return void (commit.parent_ids[0] && reveal(path, commit.parent_ids[0]));
    for (let row = current - 1; row >= lead; row--) {
      const child = at(row);
      if (!child) break;
      if (child.parent_ids[0] === commit.id || child.parent_ids.includes(commit.id)) return void reveal(path, child.id);
    }
    return undefined;
  };
  useShortcutHandlers({ "graph.parent": kin(false), "graph.child": kin(true) }, { root: scroller });

  const chosenCommits = useCallback((commit: CommitInfo): CommitInfo[] => {
    const now = repoState(path);
    const ids = now?.picked ?? [];
    if (ids.length < 2 || !ids.includes(commit.id)) return [commit];
    return ids.map((id) => ({ id, row: rowOf(id) })).filter((one) => one.row >= 0).sort((a, b) => a.row - b.row).map((one) => at(one.row)!).filter(Boolean);
  }, [path, rowOf, at]);

  const asked = useCallback((event: MouseEvent) => {
    const [x, y] = [event.clientX, event.clientY];
    return { path, snapshot: repoState(path)!.snapshot!, anchor: { x, y }, t };
  }, [path, t]);

  const actions = useMemo((): RowActions => {
    const labelItems = (event: MouseEvent, label: Label) => {
      const with_ = asked(event);
      if (label.ref.kind === "tag") {
        const tag = with_.snapshot.tags.find((one) => one.name === label.ref.name);
        return tag ? tagMenu(with_, tag) : [];
      }
      const branch = with_.snapshot.branches.find((one) => one.full_ref === label.ref.full);
      return branch ? branchMenu(with_, branch) : [];
    };
    return {
      press: (event, _row, commit) => {
        if (event.button !== 0) return;
        const list = chosenCommits(commit);
        const stash = commit.stash ? repoState(path)?.snapshot?.stashes.find((one) => one.oid === commit.id) : undefined;
        startDrag(event, path, stash ? placeOf.stash(stash) : list.length > 1 ? { kind: "commits", name: t("commit.many", { n: list.length }), oids: [...list].reverse().map((one) => one.id) } : placeOf.commit(commit), [...list].reverse());

      },
      click: (event, row) => {
        if (wasDrag()) return;
        const how = event.shiftKey ? "range" : event.metaKey || event.ctrlKey ? "add" : "one";
        select(row, how);
        // Where there is no room for both, the inspector comes over the graph.
        if (how === "one" && window.innerWidth < NARROW) useUiStore.getState().showInspector(true);
      },
      open: () => useUiStore.getState().showInspector(true),
      menu: (event, row, commit) => {
        event.preventDefault();
        const list = chosenCommits(commit);
        if (list.length === 1) select(row, "one");
        const with_ = asked(event);
        const stash = commit.stash ? with_.snapshot.stashes.find((one) => one.oid === commit.id) : undefined;
        setMenu({ x: event.clientX, y: event.clientY, heading: list.length > 1 ? t("commit.many", { n: list.length }) : commit.summary, items: stash ? stashMenu(with_, stash) : commitMenu(with_, list) });
      },
      labelMenu: (event, label) => {
        event.preventDefault();
        event.stopPropagation();
        setMenu({ x: event.clientX, y: event.clientY, heading: label.ref.name, items: labelItems(event, label) });
      },
      moreLabels: (event, labels) => {
        event.stopPropagation();
        setMenu({ x: event.clientX, y: event.clientY, items: labels.map((one) => ({ label: one.ref.name, onClick: () => {}, children: labelItems(event, one).map(({ children: _, ...item }) => item) })) });
      },
      openLabel: (label) => {
        if (label.ref.kind === "branch") void checkout(path, label.ref.name);
        else if (label.ref.kind === "remote") void checkoutRemote(path, label.ref.name);
      },
    };
  }, [path, t, select, chosenCommits, asked]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const page = Math.max(1, Math.floor(view.height / ROW) - 1);
    const base = current < 0 ? from + SPARE : current;
    const moves: Record<string, number> = { ArrowDown: base + 1, ArrowUp: base - 1, PageDown: base + page, PageUp: base - page, Home: 0, End: count - 1 };
    if (event.key in moves) {
      event.preventDefault();
      go(moves[event.key], event.shiftKey);
    } else if (event.key === "Enter") {
      event.preventDefault();
      useUiStore.getState().showInspector(true);
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-inspector] [data-files]")?.focus());
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      const row = scroller.current?.querySelector(`[data-row="${current}"]`);
      const box = row?.getBoundingClientRect();
      if (box) row!.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + 180, clientY: box.bottom }));
    }
  };

  const bisect = snapshot?.bisect;
  const verdict = (oid: string): string | null =>
    !bisect?.active ? null
      : bisect.first_bad === oid ? t("bisect.is.first")
      : bisect.candidate === oid ? t("bisect.is.candidate")
      : bisect.bad === oid ? t("bisect.is.bad")
      : bisect.good.includes(oid) ? t("bisect.is.good")
      : bisect.skipped.includes(oid) ? t("bisect.is.skip") : null;

  if (!snapshot) return null;
  const { status } = snapshot;
  const changed = new Set([...status.staged, ...status.unstaged, ...status.untracked, ...status.conflicted].map((one) => one.path)).size;

  const rows = [];
  for (let row = from; row < to; row++) {
    if (!found && row === 0) {
      const headShown = graph?.head != null;
      rows.push(
        <div
          key="working"
          role="option"
          id="row-0"
          data-row={0}
          aria-selected={selection.kind === "working"}
          onClick={() => {
            select(0, "one");
            if (window.innerWidth < NARROW) useUiStore.getState().showInspector(true);
          }}
          onDoubleClick={() => useUiStore.getState().showInspector(true)}
          style={{ height: ROW }}
          className={`flex w-full items-center text-[12.5px] ${selection.kind === "working" ? "bg-[var(--cf-accent-soft)]" : "hover:bg-[var(--cf-hover)]"}`}
        >
          <Lanes cell={{ lane: 0, up: [], down: headShown ? [1] : [], pass: [] }} mark="working" width={widths.graph} pan={shift} />
          {widths.refs !== null && <span style={{ width: widths.refs }} className="shrink-0" />}
          <span className="truncate pr-3">
            <span className={changed ? "font-medium" : "text-[var(--cf-text-muted)]"}>{changed ? t("work.changes", { n: changed }) : t("work.clean")}</span>
            {status.conflicted.length > 0 && <span className="ml-2 font-medium text-[var(--cf-danger)]">{t("tab.conflicts", { n: status.conflicted.length })}</span>}
          </span>
        </div>,
      );
      continue;
    }
    const commit = at(row);
    const cell = cellAt(row);
    if (!commit || !cell) {
      rows.push(<div key={`gap-${row}`} style={{ height: ROW }} className="flex items-center px-3"><span className="cf-skeleton h-2 w-1/3" /></div>);
      continue;
    }
    const mark: Mark = commit.stash ? "stash" : commit.id === status.head_oid ? "head" : commit.shallow ? "shallow" : commit.parent_ids.length > 1 ? "merge" : "commit";
    rows.push(
      <CommitRow
        key={commit.id}
        path={path}
        row={row}
        commit={commit}
        cell={cell}
        labels={commit.refs.length ? labelsOf(snapshot, commit) : NONE}
        mark={mark}
        widths={widths}
        pan={shift}
        selected={chosen.has(commit.id)}
        side={selection.kind === "compare" ? (selection.from === commit.id ? "A" : selection.to === commit.id ? "B" : null) : null}
        verdict={verdict(commit.id)}
        language={language}
        place={commit.stash ? { kind: "stash", name: commit.summary, oid: commit.id } : { kind: "commit", name: commit.short_id, oid: commit.id }}
        actions={actions}
      />,
    );
  }

  return (
    <div data-graph className="flex h-full min-w-0 flex-col">
      <SearchBar onDown={() => {
        scroller.current?.focus({ preventScroll: true });
        if (repoState(path)?.search?.result?.commits.length) go(0);
      }} />
      <Header widths={widths} onMenu={setMenu} />
      {failed && <p role="alert" className="border-b border-[var(--cf-border)] px-3 py-1.5 text-[12px] text-[var(--cf-danger)]">{errorText(failed)}</p>}
      <div
        ref={scroller}
        role="listbox"
        aria-label={t("graph.title")}
        aria-multiselectable
        aria-activedescendant={current >= 0 ? `row-${current}` : undefined}
        tabIndex={0}
        data-graph-scroll
        data-drag-scroll
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onWheel={(event) => {
          if (farthest > 0 && Math.abs(event.deltaX) > Math.abs(event.deltaY)) setPan(Math.max(0, Math.min(farthest, shift + event.deltaX)));
        }}
        className="group/graph relative min-h-0 flex-1 overflow-y-scroll overflow-x-hidden"
      >
        {found && found.commits.length === 0 ? (
          <EmptyState icon={SearchX} title={t("search.none")} subtitle={t("search.noneHint")} />
        ) : (
          <div style={{ height: count * ROW }}>
            <div style={{ transform: `translateY(${from * ROW}px)` }}>{rows}</div>
          </div>
        )}
        {!found && graph?.total === 0 && !status.head_oid && (
          <div className="absolute inset-x-0 top-10">
            <EmptyState icon={GitCommitVertical} title={t("empty.title")} subtitle={t("empty.hint", { branch: status.current_branch ?? "main" })} />
          </div>
        )}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} heading={menu.heading} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

const NONE: Label[] = [];

/** The names of the columns. The line between two of them is dragged; the names are chosen with a menu. */
function Header({ widths, onMenu }: { widths: Widths; onMenu: (menu: Open) => void }) {
  const t = useT();
  const hidden = useLayoutStore((s) => s.hiddenColumns);
  const { setColumn, toggleColumn, persist } = useLayoutStore.getState();
  const grip = (column: Column, left: boolean) => (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={t("columns.resize", { name: t(`columns.${column}`) })}
      tabIndex={-1}
      onPointerDown={(event) => {
        event.preventDefault();
        const from = event.clientX;
        const width = useLayoutStore.getState().columns[column];
        const move = (e: PointerEvent) => setColumn(column, Math.max(column === "graph" ? 40 : 52, Math.min(600, width + (left ? from - e.clientX : e.clientX - from))));
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          persist();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
      className={`absolute inset-y-0 z-10 w-2 cursor-col-resize after:absolute after:inset-y-1.5 after:left-1/2 after:w-px after:bg-[var(--cf-border)] hover:after:bg-[var(--cf-text)] ${left ? "-left-3" : "right-1"}`}
    />
  );
  const name = (column: Column, left: boolean) =>
    widths[column] !== null && (
      <span style={{ width: widths[column] }} className="relative flex h-full shrink-0 items-center">
        <span className="truncate pr-3">{t(`columns.${column}`)}</span>
        {grip(column, left)}
      </span>
    );
  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY, items: DROPS.toReversed().map((one) => ({ label: t(`columns.${one}`), checked: !hidden.includes(one), onClick: () => toggleColumn(one) })) });
      }}
      className="flex h-6 shrink-0 items-center border-b border-[var(--cf-border)] pr-[10px] text-[11px] font-medium text-[var(--cf-text-faint)]"
    >
      <span className="contents [&>span:first-child>span:first-child]:pl-3">{name("graph", false)}</span>
      {name("refs", false)}
      <span className="min-w-0 flex-1 truncate">{t("columns.message")}</span>
      {name("author", true)}
      {name("date", true)}
      {name("hash", true)}
    </div>
  );
}
