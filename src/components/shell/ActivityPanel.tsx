import { useEffect, useState } from "react";
import { Ban, Check, ChevronRight, CircleAlert, CirclePause, Trash2, X } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { CopyButton } from "../common/CopyButton";
import { ResizeHandle } from "../common/ResizeHandle";
import { Spinner } from "../common/Spinner";
import { Segmented } from "../common/Segmented";
import { explain } from "../../lib/errors";
import { stopped, useActivityStore } from "../../state/activityStore";
import { useLanguageStore, useT } from "../../state/languageStore";
import { useLayoutStore } from "../../state/layoutStore";
import { pushErrorToast } from "../../state/toastStore";
import { nameOf, useUiStore } from "../../state/uiStore";
import type { ActivityEntry } from "../../types/domain";

const MARK = { running: Spinner, done: Check, failed: CircleAlert, stopped: CirclePause, cancelled: Ban } as const;
const TONE = { running: "", done: "text-[var(--cf-success)]", failed: "text-[var(--cf-danger)]", stopped: "text-[var(--cf-warning)]", cancelled: "text-[var(--cf-text-faint)]" } as const;

function Line({ entry, named }: { entry: ActivityEntry; named: boolean }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const [open, setOpen] = useState(false);
  const status = (stopped(entry) ? "stopped" : entry.status) as keyof typeof MARK;
  const Mark = MARK[status] ?? Check;
  const told = entry.error ? explain(entry.error) : null;
  return (
    <li className="border-b border-[var(--cf-border)] last:border-0">
      <button type="button" disabled={!told?.detail} aria-expanded={told?.detail ? open : undefined} onClick={() => setOpen(!open)} className="flex min-h-7 w-full items-center gap-2.5 px-3 py-1 text-left text-[12px] enabled:hover:bg-[var(--cf-hover)] disabled:!cursor-default">
        <Mark size={13} aria-label={t(`activity.${status}`, { n: 1 })} className={`shrink-0 ${TONE[status]}`} />
        <time className="w-16 shrink-0 font-mono text-[11px] text-[var(--cf-text-faint)]">{new Date(entry.time).toLocaleTimeString(language, { hour12: false })}</time>
        <span className="shrink-0 font-medium">{t(`activity.op.${entry.op}` as "activity.op.commit")}</span>
        {entry.automatic && <span className="shrink-0 text-[11px] text-[var(--cf-text-faint)]">{t("activity.auto")}</span>}
        <span className="min-w-0 flex-1 truncate text-[var(--cf-text-muted)]">{told?.message ?? entry.detail}</span>
        {named && <span className="max-w-40 shrink-0 truncate text-[11px] text-[var(--cf-text-faint)]">{nameOf(entry.repoPath)}</span>}
        {entry.status !== "running" && <span className="w-14 shrink-0 text-right font-mono text-[11px] text-[var(--cf-text-faint)]">{entry.ms < 1000 ? `${entry.ms} ms` : `${(entry.ms / 1000).toFixed(1)} s`}</span>}
        {told?.detail && <ChevronRight size={12} className={`shrink-0 ${open ? "rotate-90" : ""}`} />}
      </button>
      {open && told?.detail && <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words px-3 pb-2 pl-[38px] font-mono text-[11.5px] text-[var(--cf-text-muted)]">{told.detail}</pre>}
    </li>
  );
}

/** What GitFlow did, and what git said when it did not go well. Names and secrets of addresses are out of it. */
export function ActivityPanel({ path }: { path: string | null }) {
  const t = useT();
  const entries = useActivityStore((s) => s.entries);
  const height = useLayoutStore((s) => s.sizes.activity);
  const { setSize, commitSize } = useLayoutStore.getState();
  const [mine, setMine] = useState<"here" | "all">(path ? "here" : "all");
  useEffect(() => useActivityStore.getState().seen(), [entries]);
  const shown = mine === "here" && path ? entries.filter((one) => one.repoPath === path) : entries;
  const words = () =>
    shown.map((one) => `${new Date(one.time).toISOString()} ${one.status} ${one.op} ${one.detail ?? ""} ${one.ms}ms${one.error ? `\n  ${one.error.replaceAll("\n", "\n  ")}` : ""}`).join("\n");
  return (
    <>
      <ResizeHandle axis="y" invert value={height} min={96} max={Math.max(120, window.innerHeight - 380)} onChange={(value) => setSize("activity", value)} onCommit={(value) => commitSize("activity", value)} collapseBeyond={50} onCollapse={() => useUiStore.getState().setActivity(false)} />
      <section aria-label={t("activity.title")} style={{ height }} className="flex shrink-0 flex-col">
        <header className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--cf-border)] pl-3 pr-1.5">
          <h2 className="text-[12.5px] font-semibold">{t("activity.title")}</h2>
          {path && <Segmented size="sm" layoutId="activity" ariaLabel={t("activity.title")} value={mine} onChange={setMine} options={[{ value: "here", label: t("activity.here") }, { value: "all", label: t("activity.all") }]} />}
          <span className="flex-1" />
          <CopyButton text={words} label={t("activity.copy")} disabled={shown.length === 0} />
          <button type="button" title={t("activity.clear")} aria-label={t("activity.clear")} disabled={entries.length === 0} onClick={() => void useActivityStore.getState().clear().catch(pushErrorToast)} className={iconButtonClass()}><Trash2 size={14} /></button>
          <button type="button" title={t("common.close")} aria-label={t("common.close")} onClick={() => useUiStore.getState().setActivity(false)} className={iconButtonClass()}><X size={15} /></button>
        </header>
        {shown.length === 0 ? <p className="p-3 text-[12px] text-[var(--cf-text-muted)]">{t("activity.none")}</p> : (
          <ul className="min-h-0 flex-1 overflow-y-auto">{shown.map((one) => <Line key={one.id} entry={one} named={mine === "all"} />)}</ul>
        )}
      </section>
    </>
  );
}
