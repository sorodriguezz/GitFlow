import { useEffect, useMemo, useRef, useState } from "react";
import { FileClock } from "lucide-react";
import { buttonClass } from "../common/Button";
import { EmptyState } from "../common/EmptyState";
import { Segmented } from "../common/Segmented";
import { code } from "../diff/Code";
import { DiffLines } from "../diff/DiffLines";
import { CentreHead } from "./CentreHead";
import { useLinesPicked } from "./useLinesPicked";
import { laneColor } from "../graph/Lanes";
import { fileAtRevision, fileHistory, getFileBlame, getFileDiff } from "../../lib/tauri/commands";
import { shortDate } from "../../lib/time";
import { tokenizeAll } from "../../lib/syntax";
import { useLoaded } from "../../lib/useLoaded";
import { columns, useRows, type Folded } from "../../lib/useRows";
import { useWindowed } from "../../lib/useWindowed";
import { useLanguageStore, useT } from "../../state/languageStore";
import { useLook } from "../../state/look";
import { patch, reveal } from "../../state/repoStore";
import { errorText } from "../../state/toastStore";
import { usePath, useSnapshot } from "../../state/useRepo";
import type { FileCommit } from "../../types/domain";

const LIMIT = 500;
const LINE = 20;
const CHAR = 7.23;

/** A file through time: every commit that changed it, or who last wrote each of its lines. */
export function FileView({ file, tab }: { file: string; tab: "history" | "blame" }) {
  const t = useT();
  const path = usePath();
  return (
    <section aria-label={file} data-centre="file" className="flex h-full min-w-0 flex-col">
      <CentreHead title={file}>
        <Segmented size="sm" layoutId="file-tab" ariaLabel={t("file.about")} value={tab} onChange={(next) => patch(path, { centre: { kind: "file", path: file, tab: next } })} options={[{ value: "history", label: t("file.history") }, { value: "blame", label: t("file.blame") }]} />
      </CentreHead>
      <div className="min-h-0 flex-1">{tab === "history" ? <Past key={file} file={file} /> : <Blame key={file} file={file} />}</div>
    </section>
  );
}

/** The commits something changed in, newest first, with what the file was called when it was not this. */
export function Commits({ commits, file, at, onChange }: { commits: FileCommit[]; file: string; at: number; onChange: (at: number) => void }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  return (
    <ul
      role="listbox"
      aria-label={t("file.history")}
      tabIndex={0}
      onKeyDown={(event) => {
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const next = Math.max(0, Math.min(commits.length - 1, at + step));
        onChange(next);
        event.currentTarget.children[next]?.scrollIntoView({ block: "nearest" });
      }}
      className="h-[34%] shrink-0 overflow-y-auto border-b border-[var(--cf-border)] py-1"
    >
      {commits.map((commit, i) => (
        <li key={commit.id} role="option" aria-selected={i === at} onClick={() => onChange(i)} onDoubleClick={() => void reveal(path, commit.id)} className={`mx-1.5 flex h-7 items-center gap-2.5 rounded-md px-2 text-[12.5px] ${i === at ? "bg-[var(--cf-accent-soft)]" : "hover:bg-[var(--cf-hover)]"}`}>
          <span className="shrink-0 font-mono text-[11px] text-[var(--cf-text-muted)]">{commit.short_id}</span>
          <span className="min-w-0 flex-1 truncate">{commit.summary}</span>
          {commit.path !== file && <span title={commit.path} className="max-w-[30%] shrink-0 truncate text-[11px] text-[var(--cf-text-faint)]">{commit.path}</span>}
          <span className="w-28 shrink-0 truncate text-[12px] text-[var(--cf-text-muted)]">{commit.author_name}</span>
          <time className="w-20 shrink-0 truncate text-right text-[12px] text-[var(--cf-text-muted)]">{shortDate(commit.timestamp, language)}</time>
        </li>
      ))}
    </ul>
  );
}

function Past({ file }: { file: string }) {
  const t = useT();
  const path = usePath();
  const head = useSnapshot()?.status.head_oid ?? "";
  const [look] = useLook();
  const [at, setAt] = useState(0);
  const [whole, setWhole] = useState(false);
  const { data, error } = useLoaded(`history ${path} ${file}`, head, () => fileHistory(path, file, LIMIT));
  const one = data?.[at];
  // It may have had another name before.
  const older = data?.[at + 1]?.path;
  const change = useLoaded(one && !whole ? `past ${path} ${one.id} ${one.path}` : null, "", () => getFileDiff(path, { kind: "commit", oid: one!.id, parent: null }, one!.path, older && older !== one!.path ? older : null, { context: 3, ignoreWhitespace: false, maxLines: 20_000 }));
  const text = useLoaded(one && whole ? `then ${path} ${one.id} ${one.path}` : null, "", () => fileAtRevision(path, one!.id, one!.path));
  if (error) return <EmptyState icon={FileClock} title={errorText(error)} />;
  if (!data) return null;
  if (!one) return <EmptyState icon={FileClock} title={t("file.noHistory")} />;
  return (
    <div className="flex h-full flex-col">
      <Commits commits={data} file={file} at={at} onChange={setAt} />
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--cf-border)] px-3">
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--cf-text-muted)]"><span className="font-mono">{one.short_id}</span> {one.summary}</span>
        <Segmented size="sm" layoutId="past" ariaLabel={t("file.show")} value={whole ? "whole" : "change"} onChange={(value) => setWhole(value === "whole")} options={[{ value: "change", label: t("file.change") }, { value: "whole", label: t("file.then") }]} />
      </div>
      <div className="min-h-0 flex-1">
        {whole ? (
          text.data === null ? <EmptyState icon={FileClock} title={t("file.notText")} /> : text.data !== undefined && <Lines file={one.path} text={text.data} rev={one.id} />
        ) : change.error ? <EmptyState icon={FileClock} title={errorText(change.error)} /> : change.data && (
          change.data.diff && change.data.diff.hunks.length > 0
            ? <DiffLines key={one.id} hunks={change.data.diff.hunks} split={look.split} headers actions={null} label={file} file={one.path} />
            : <EmptyState icon={FileClock} title={t(change.data.tooLong ? "diff.long" : change.data.diff?.binary ? "diff.noPreview" : "diff.empty", { n: change.data.tooLong ?? 0 })} />
        )}
      </div>
    </div>
  );
}

function useColors(file: string, lines: string[]) {
  const [{ plain }] = useLook();
  return useMemo(() => (plain ? null : tokenizeAll(file, lines)), [file, lines, plain]);
}

/** Text to read, as it was. */
export function Lines({ file, text, rev }: { file: string; text: string; rev: string }) {
  const list = useRef<HTMLDivElement>(null);
  const [{ wrap }] = useLook();
  const lines = useMemo(() => text.replace(/\n$/, "").split("\n"), [text]);
  const colors = useColors(file, lines);
  const folded = useMemo((): Folded | null => (wrap ? (width) => {
    const room = Math.max(10, Math.floor((width - 72) / CHAR));
    return (i) => Math.max(1, Math.ceil(columns(lines[i]) / room));
  } : null), [wrap, lines]);
  const { from, to, top, total, drawn } = useRows(list, lines.length, LINE, folded);
  const { number, bar } = useLinesPicked(file, rev, lines.length);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={list} tabIndex={0} className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[20px]">
        <div style={{ height: total, minWidth: wrap ? undefined : "max-content" }}>
          <div ref={drawn} style={{ transform: `translateY(${top(from)}px)` }}>
            {lines.slice(from, to).map((line, i) => (
              <div key={from + i} className={`flex min-h-5 ${wrap ? "" : "h-5 whitespace-pre"}`}>
                {number(from + i + 1, "sticky left-0 mr-1 w-12 bg-[var(--cf-surface)] pr-2")}
                <span className={`select-text pr-4 ${wrap ? "min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]" : ""}`}>{code(line, colors?.[from + i])}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {bar}
    </div>
  );
}

function Blame({ file }: { file: string }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const head = useSnapshot()?.status.head_oid ?? "";
  const list = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<string | null>(null);
  const { data, error } = useLoaded(`blame ${path} ${file}`, head, () => Promise.all([getFileBlame(path, file), fileAtRevision(path, "HEAD", file)]));
  const lines = useMemo(() => (data?.[1] ?? "").replace(/\n$/, "").split("\n"), [data]);
  const tints = useColors(file, lines);
  const owners = useMemo(() => {
    const all: { hunk: number; first: boolean }[] = [];
    data?.[0].hunks.forEach((one, hunk) => {
      for (let i = 0; i < one.line_count; i++) all[one.start_line - 1 + i] = { hunk, first: i === 0 };
    });
    return all;
  }, [data]);
  const { from, to } = useWindowed(list, lines.length, LINE, 30);
  const { number, bar, askWhich } = useLinesPicked(file, head, lines.length);
  useEffect(() => setOn(null), [file]);
  if (error) return <EmptyState icon={FileClock} title={errorText(error)} />;
  if (!data) return null;
  const [blame] = data;
  if (blame.state !== "ok") return <EmptyState icon={FileClock} title={t(`blame.${blame.state}`)} />;
  const colors = new Map([...new Set(blame.hunks.map((one) => one.commit_id))].map((id, i) => [id, laneColor((i % 7) + 1)]));
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-[var(--cf-border)] pl-3 pr-1.5 text-[12px] text-[var(--cf-text-muted)]">
        <p className="min-w-0 flex-1 truncate">{t("blame.hint")}</p>
        <button type="button" className={buttonClass({ variant: "ghost", size: "sm" })} onClick={(event) => void askWhich(event.currentTarget)}>{t("lines.ask")}</button>
      </div>
      <div ref={list} tabIndex={0} className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[20px]">
        <div style={{ height: lines.length * LINE, minWidth: "max-content" }}>
          <div style={{ transform: `translateY(${from * LINE}px)` }}>
            {lines.slice(from, to).map((line, i) => {
              const owner = owners[from + i];
              const hunk = owner && blame.hunks[owner.hunk];
              return (
                <div key={from + i} onPointerEnter={() => setOn(hunk?.commit_id ?? null)} className="flex h-5 whitespace-pre">
                  <button
                    type="button"
                    tabIndex={owner?.first ? 0 : -1}
                    title={hunk ? `${hunk.short_id} ${hunk.summary}\n${hunk.author_name} <${hunk.author_email}>` : undefined}
                    onClick={() => hunk && void reveal(path, hunk.commit_id)}
                    style={{ borderLeftColor: hunk ? colors.get(hunk.commit_id) : undefined }}
                    className={`sticky left-0 flex w-[250px] shrink-0 items-center gap-2 border-l-[3px] bg-[var(--cf-surface)] px-2 text-left font-sans text-[11px] ${on && on === hunk?.commit_id ? "!bg-[var(--cf-sunken)]" : ""}`}
                  >
                    {(owner?.first || i === 0) && hunk && (
                      <>
                        <span className="w-14 shrink-0 text-[var(--cf-text-faint)]">{shortDate(hunk.timestamp, language)}</span>
                        <span className={`w-20 shrink-0 truncate ${hunk.is_me ? "font-semibold" : ""}`}>{hunk.author_name}</span>
                        <span className="min-w-0 flex-1 truncate text-[var(--cf-text-muted)]">{hunk.summary}</span>
                      </>
                    )}
                  </button>
                  {number(from + i + 1, "mr-1 w-11 pr-2")}
                  <span className="select-text pr-4">{code(line, tints?.[from + i])}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {bar}
    </div>
  );
}
