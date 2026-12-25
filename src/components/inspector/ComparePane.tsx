import { useState } from "react";
import { ArrowDownUp, ChevronDown, ChevronRight } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { ContextMenu } from "../common/ContextMenu";
import { Segmented } from "../common/Segmented";
import { Files } from "./CommitPane";
import { PaneHead } from "./parts";
import * as git from "../../lib/tauri/commands";
import { shortDate } from "../../lib/time";
import { useLoaded } from "../../lib/useLoaded";
import { compare } from "../../state/actions";
import { useLanguageStore, useT } from "../../state/languageStore";
import { loadedCommit, repoState, reveal } from "../../state/repoStore";
import { errorText } from "../../state/toastStore";
import { usePath, useSnapshot } from "../../state/useRepo";
import type { CommitInfo, Snapshot } from "../../types/domain";

/** `refs/heads/main` is said «main»; a commit, by its first letters. */
export const sayRev = (rev: string) => rev.replace(/^refs\/(heads|remotes|tags)\//, "").replace(/^[0-9a-f]{40}$/, (oid) => oid.slice(0, 7));
const tipOf = (snapshot: Snapshot | null, rev: string) => snapshot?.branches.find((one) => one.full_ref === rev)?.target ?? snapshot?.tags.find((one) => `refs/tags/${one.name}` === rev)?.target_oid ?? rev;

function Commits({ label, commits, count }: { label: string; commits: CommitInfo[]; count: number }) {
  const path = usePath();
  const language = useLanguageStore((s) => s.language);
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} disabled={count === 0} onClick={() => setOpen(!open)} className="flex min-h-7 w-full items-center gap-1.5 rounded-md px-1 text-left text-[12px] enabled:hover:bg-[var(--cf-hover)] disabled:text-[var(--cf-text-muted)]">
        {open ? <ChevronDown size={12} className="shrink-0" /> : <ChevronRight size={12} className="shrink-0" />}
        {label}
      </button>
      {open && (
        <ul className="max-h-40 overflow-y-auto">
          {commits.map((one) => (
            <li key={one.id}>
              <button type="button" onClick={() => void reveal(path, one.id)} className="flex h-6 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] hover:bg-[var(--cf-hover)]">
                <span className="shrink-0 font-mono text-[11px] text-[var(--cf-text-muted)]">{one.short_id}</span>
                <span className="min-w-0 flex-1 truncate">{one.summary}</span>
                <span className="shrink-0 text-[11px] text-[var(--cf-text-faint)]">{shortDate(one.timestamp, language)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Two revisions: which is which, how far apart, and what changes on the way from A to B. */
export function ComparePane({ from, to, mergeBase }: { from: string; to: string; mergeBase: boolean }) {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const [menu, setMenu] = useState<{ side: "A" | "B"; box: DOMRect } | null>(null);
  const [a, b] = [tipOf(snapshot, from), tipOf(snapshot, to)];
  const { data, error } = useLoaded(`relation ${path} ${from} ${to}`, `${a} ${b}`, () => git.compareRefs(path, from, to));
  const summary = (rev: string) => loadedCommit(repoState(path)!, tipOf(snapshot, rev))?.summary;
  const side = (name: "A" | "B", rev: string) => (
    <button type="button" aria-haspopup="menu" title={t("compare.choose", { side: name })} onClick={(event) => setMenu({ side: name, box: event.currentTarget.getBoundingClientRect() })} className="flex min-h-8 w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-[var(--cf-hover)]">
      <b className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--cf-text)] text-[10.5px] text-[var(--cf-surface)]">{name}</b>
      <span className="shrink-0 text-[12.5px] font-medium">{sayRev(rev)}</span>
      <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--cf-text-muted)]">{summary(rev)}</span>
      <ChevronDown size={12} className="shrink-0 text-[var(--cf-text-faint)]" />
    </button>
  );
  return (
    <>
      <PaneHead title={t("compare.title")}>
        <button type="button" title={t("compare.swap")} aria-label={t("compare.swap")} onClick={() => compare(path, to, from, mergeBase)} className={iconButtonClass()}><ArrowDownUp size={14} /></button>
      </PaneHead>
      <div className="shrink-0 space-y-1.5 border-b border-[var(--cf-border)] p-2">
        {side("A", from)}
        {side("B", to)}
        <Segmented full size="sm" layoutId="compare" ariaLabel={t("compare.how")} value={mergeBase ? "base" : "direct"} onChange={(value) => compare(path, from, to, value === "base")} options={[{ value: "direct", label: t("compare.direct") }, { value: "base", label: t("compare.base"), disabled: data?.mergeBase === null }]} />
        <p className="px-1 text-[12px] leading-snug text-[var(--cf-text-muted)]">
          {t(mergeBase ? "compare.baseHint" : "compare.directHint", { a: sayRev(from), b: sayRev(to), base: data?.mergeBase?.slice(0, 7) ?? "" })}
        </p>
        {error ? <p role="alert" className="px-1 text-[12px] text-[var(--cf-danger)]">{errorText(error)}</p> : null}
        {data && (
          <>
            <Commits label={t("compare.only", { one: sayRev(to), other: sayRev(from), n: data.toCount })} commits={data.onlyTo} count={data.toCount} />
            <Commits label={t("compare.only", { one: sayRev(from), other: sayRev(to), n: data.fromCount })} commits={data.onlyFrom} count={data.fromCount} />
            {data.mergeBase === null && <p className="px-1 text-[12px] text-[var(--cf-warning)]">{t("compare.unrelated")}</p>}
          </>
        )}
      </div>
      {!!(a && b) && <Files key={`${a}${b}`} source={{ kind: "compare", from: a, to: b, mergeBase }} title={t("compare.files", { a: sayRev(from), b: sayRev(to) })} />}
      {menu && (
        <ContextMenu
          x={menu.box.left} y={menu.box.bottom}
          anchor={{ top: menu.box.top, bottom: menu.box.bottom, left: menu.box.left, right: menu.box.right }}
          searchPlaceholder={t("refs.filter")}
          items={[...(snapshot?.branches ?? []).map((one) => ({ label: one.name, rev: one.full_ref })), ...(snapshot?.tags ?? []).map((one) => ({ label: one.name, rev: `refs/tags/${one.name}` }))].map(({ label, rev }) => ({ label, checked: rev === (menu.side === "A" ? from : to), onClick: () => (menu.side === "A" ? compare(path, rev, to, mergeBase) : compare(path, from, rev, mergeBase)) }))}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
