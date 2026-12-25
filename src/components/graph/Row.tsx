import { memo, type MouseEvent, type PointerEvent } from "react";
import { Lanes, ROW, type Mark } from "./Lanes";
import { RefLabels, type Label } from "./RefLabels";
import { placeProps } from "../../lib/drag";
import { shortDate } from "../../lib/time";
import type { Place } from "../../lib/offers";
import type { Language } from "../../lib/i18n/texts";
import type { Cell, CommitInfo } from "../../types/domain";

export interface Widths {
  graph: number;
  refs: number | null;
  author: number | null;
  date: number | null;
  hash: number | null;
}

export interface RowActions {
  press: (event: PointerEvent, row: number, commit: CommitInfo) => void;
  click: (event: MouseEvent, row: number, commit: CommitInfo) => void;
  open: (commit: CommitInfo) => void;
  menu: (event: MouseEvent, row: number, commit: CommitInfo) => void;
  labelMenu: (event: MouseEvent, label: Label) => void;
  moreLabels: (event: MouseEvent, labels: Label[]) => void;
  openLabel: (label: Label) => void;
}

interface RowProps {
  path: string;
  row: number;
  commit: CommitInfo;
  cell: Cell;
  labels: Label[];
  mark: Mark;
  widths: Widths;
  pan: number;
  selected: boolean;
  /** «A» or «B» of a comparison. */
  side: string | null;
  /** What bisect knows of it, in words. */
  verdict: string | null;
  language: Language;
  place: Place;
  actions: RowActions;
}

export const CommitRow = memo(function CommitRow({ path, row, commit, cell, labels, mark, widths, pan, selected, side, verdict, language, place, actions }: RowProps) {
  return (
    <div
      role="option"
      id={`row-${row}`}
      data-row={row}
      data-oid={commit.id}
      aria-selected={selected}
      {...placeProps(place)}
      onPointerDown={(event) => actions.press(event, row, commit)}
      onClick={(event) => actions.click(event, row, commit)}
      onDoubleClick={() => actions.open(commit)}
      onContextMenu={(event) => actions.menu(event, row, commit)}
      style={{ height: ROW }}
      className={`flex w-full items-center text-[12.5px] ${selected ? "bg-[var(--cf-accent-soft)]" : "hover:bg-[var(--cf-hover)]"}`}
    >
      <Lanes cell={cell} mark={mark} width={widths.graph} pan={pan} />
      {widths.refs !== null && (
        <span style={{ width: widths.refs }} className="flex shrink-0 items-center gap-0.5 overflow-hidden pr-2">
          <RefLabels path={path} labels={labels} onMenu={actions.labelMenu} onMore={(event) => actions.moreLabels(event, labels)} onOpen={actions.openLabel} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-1.5 pr-3">
        {side && <b className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--cf-text)] text-[10.5px] text-[var(--cf-surface)]">{side}</b>}
        {verdict && <span className="shrink-0 rounded bg-[var(--cf-hover)] px-1.5 text-[11px] font-medium shadow-[inset_0_0_0_1px_var(--cf-border)]">{verdict}</span>}
        <span className={`truncate ${mark === "merge" || mark === "stash" ? "text-[var(--cf-text-muted)]" : ""}`}>{commit.summary || "—"}</span>
      </span>
      {widths.author !== null && <span style={{ width: widths.author }} className="shrink-0 truncate pr-3 text-[12px] text-[var(--cf-text-muted)]">{commit.author_name}</span>}
      {widths.date !== null && <time style={{ width: widths.date }} className="shrink-0 truncate pr-3 text-[12px] text-[var(--cf-text-muted)]">{shortDate(commit.timestamp, language)}</time>}
      {widths.hash !== null && <span style={{ width: widths.hash }} className="shrink-0 truncate pr-2 font-mono text-[11px] text-[var(--cf-text-muted)]">{commit.short_id}</span>}
    </div>
  );
});
