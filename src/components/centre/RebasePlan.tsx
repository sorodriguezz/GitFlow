import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { GitPullRequestArrow, GripVertical } from "lucide-react";
import { buttonClass } from "../common/Button";
import { Checkbox } from "../common/Checkbox";
import { EmptyState } from "../common/EmptyState";
import { Select } from "../common/Select";
import { CentreHead } from "./CentreHead";
import { errorCode } from "../../lib/errors";
import { DRAG_THRESHOLD, setDragCursor } from "../../lib/pointerDrag";
import { ACTIONS, firstTouched, move, outcome, toRows, toSteps, type PlanRow, type RebaseAction } from "../../lib/rebasePlan";
import { useUnfinished } from "../../lib/unfinished";
import * as git from "../../lib/tauri/commands";
import { complain, parkFirst } from "../../state/actions";
import { useT } from "../../state/languageStore";
import { patch, run } from "../../state/repoStore";
import { carrying, inside, named, rewritten as told } from "../../state/stack";
import { errorText } from "../../state/toastStore";
import { usePath, useSnapshot } from "../../state/useRepo";
import { sayRev } from "../inspector/ComparePane";

const KEYS: Record<string, RebaseAction> = { p: "pick", r: "reword", s: "squash", f: "fixup", d: "drop" };
const ROW = 36;

/**
 * What would be rewritten, commit by commit: as it was and as it would be. Moving or changing something
 * here only changes the plan; the history is not touched until the button at the bottom.
 */
export function RebasePlan({ base, onto }: { base: string; onto: string | null }) {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [local, setLocal] = useState<ReadonlySet<string> | null>(null);
  const [active, setActive] = useState(0);
  const [read, setRead] = useState(false);
  const [carry, setCarry] = useState(true);
  const list = useRef<HTMLOListElement>(null);
  const head = snapshot?.status.head_oid ?? "";
  const upstream = snapshot?.branches.find((one) => one.is_head)?.upstream;

  const load = () => {
    setError(null);
    git.rebasePlan(path, base).then((commits) => setRows(toRows(commits)), setError);
  };
  // HEAD is another: the plan was about commits that may not be there.
  useEffect(load, [path, base, head]);
  useEffect(() => {
    if (!upstream) return setLocal(null);
    void git.listUnpushedCommits(path).then((commits) => setLocal(new Set(commits.map((one) => one.id))), () => setLocal(null));
  }, [path, head, upstream]);
  useEffect(() => list.current?.focus(), [rows === null]);
  useUnfinished(!!rows && firstTouched(rows) >= 0);

  const branch = snapshot?.status.current_branch ?? "HEAD";
  const title = t("rebase.planTitle", { branch });
  if (error) {
    const dirty = errorCode(error).code === "worktree_changes";
    return (
      <section data-centre="rebase" className="flex h-full flex-col">
        <CentreHead title={title} />
        <EmptyState icon={GitPullRequestArrow} title={errorText(error)} subtitle={dirty ? t("rebase.stashWhy") : undefined} action={dirty ? <button type="button" className={buttonClass({ variant: "primary" })} onClick={() => void parkFirst(path, t("rebase.planTitle", { branch })).then((done) => done && load())}>{t("plan.stashFirst")}</button> : undefined} />
      </section>
    );
  }
  if (!rows) return <section data-centre="rebase"><CentreHead title={title} /></section>;

  const result = outcome(rows);
  const touched = onto ? 0 : firstTouched(rows);
  const isPublished = (row: PlanRow) => !!upstream && local !== null && !local.has(row.commit.id);
  const rewritten = touched < 0 ? 0 : rows.length - touched;
  const published = rows.filter((row, i) => touched >= 0 && i >= touched && isPublished(row)).length;
  const along = inside(snapshot, touched < 0 ? [] : rows.slice(touched).map((one) => one.commit), branch);
  const { ask, notes } = carrying(along);
  const change = (at: number, next: Partial<PlanRow>) => setRows(rows.map((one, i) => (i === at ? { ...one, ...next } : one)));
  const to = (from: number, at: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, at));
    setRows(move(rows, from, next));
    setActive(next);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      event.stopPropagation();
      if (event.altKey || event.shiftKey) to(active, active + step);
      else setActive(Math.max(0, Math.min(rows.length - 1, active + step)));
      list.current?.children[Math.max(0, Math.min(rows.length - 1, active + step))]?.scrollIntoView({ block: "nearest" });
    } else if (KEYS[event.key.toLowerCase()] && !event.altKey) {
      event.preventDefault();
      change(active, { action: KEYS[event.key.toLowerCase()] });
    } else if (event.key === "Enter" && ["reword", "squash"].includes(rows[active].action)) {
      event.preventDefault();
      list.current?.querySelector<HTMLTextAreaElement>(`[data-at="${active}"] textarea`)?.focus();
    }
  };
  const drag = (event: PointerEvent, at: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    setActive(at);
    const from = event.clientY;
    let here = at;
    let moving = false;
    let plan = rows;
    const onMove = (e: globalThis.PointerEvent) => {
      if (!moving && Math.abs(e.clientY - from) < DRAG_THRESHOLD) return;
      if (!moving) setDragCursor((moving = true));
      const items = [...(list.current?.children ?? [])];
      const next = items.findIndex((one) => {
        const box = one.getBoundingClientRect();
        return e.clientY < box.top + box.height / 2;
      });
      const target = next < 0 ? items.length - 1 : next > here ? next - 1 : next;
      if (target === here) return;
      plan = move(plan, here, target);
      here = target;
      setRows(plan);
      setActive(here);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (moving) setDragCursor(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const go = async () => {
    const names = carry ? along.go.map((one) => one.name) : [];
    const done = await run(path, "rebase", () => git.rebaseInteractive(path, base, toSteps(rows), head, onto, names), (failure, code) => complain(path, failure, code));
    if (done) {
      patch(path, { centre: { kind: "graph" } });
      await told(path, `${t("rebase.planDone", { branch, n: result.kept })}${names.length ? `. ${t("stack.along", { n: names.length, names: named(along.go) })}` : ""}`, branch);
    }
  };
  const summary = [
    t("rebase.kept", { n: result.kept }),
    result.joined ? t("rebase.joined", { n: result.joined }) : "",
    result.dropped ? t("rebase.dropped", { n: result.dropped }) : "",
    result.moved ? t("rebase.moved", { n: result.moved }) : "",
  ].filter(Boolean).join(" · ");
  const ready = (result.changed || !!onto) && !result.wrong && (published === 0 || read);

  return (
    <section aria-label={title} data-centre="rebase" className="flex h-full min-w-0 flex-col">
      <CentreHead title={title} subtitle={onto ? t("rebase.planOnto", { onto: sayRev(onto), base: sayRev(base) }) : t("rebase.planBase", { base: sayRev(base) })}>
        <button type="button" disabled={!result.changed} onClick={load} className={buttonClass({ variant: "ghost", size: "sm" })}>{t("rebase.asItWas")}</button>
      </CentreHead>
      <div className="flex h-7 shrink-0 items-center gap-2 border-b border-[var(--cf-border)] pl-3 pr-4 text-[11px] font-medium text-[var(--cf-text-faint)]">
        <span className="w-[52px]">{t("rebase.order")}</span>
        <span className="w-[132px]">{t("rebase.action")}</span>
        <span className="min-w-0 flex-1">{t("columns.message")}</span>
        <span>{t("rebase.oldest")}</span>
      </div>
      <ol ref={list} role="listbox" aria-label={title} aria-activedescendant={`plan-${active}`} tabIndex={0} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto py-1">
        {rows.map((row, i) => {
          const gone = row.action === "drop";
          const joins = row.action === "squash" || row.action === "fixup";
          const writes = row.action === "reword" || row.action === "squash";
          return (
            <li key={row.commit.id} id={`plan-${i}`} data-at={i} role="option" aria-selected={active === i} data-active={active === i} onPointerDown={() => setActive(i)} className={`mx-1.5 rounded-lg ${active === i ? "bg-[var(--cf-accent-soft)]" : "hover:bg-[var(--cf-hover)]"}`}>
              <div style={{ minHeight: ROW }} className="flex items-center gap-2 pl-1 pr-2.5 text-[12.5px]">
                <span onPointerDown={(event) => drag(event, i)} title={t("rebase.dragHint")} className="flex h-8 w-[52px] shrink-0 cursor-grab items-center gap-1 text-[12px] tabular-nums text-[var(--cf-text-muted)]">
                  <GripVertical size={14} className="text-[var(--cf-text-faint)]" />
                  {row.was !== i + 1 ? <span><s className="text-[var(--cf-text-faint)]">{row.was}</s> <b className="text-[var(--cf-text)]">{i + 1}</b></span> : i + 1}
                </span>
                <Select size="compact" ariaLabel={t("rebase.actionOf", { name: row.commit.summary })} value={row.action} onChange={(value) => change(i, { action: value as RebaseAction })} options={ACTIONS.map((value) => ({ value, label: t(`rebase.do.${value}`) }))} className="w-[132px] shrink-0" />
                <span className={`min-w-0 flex-1 truncate ${gone ? "text-[var(--cf-text-faint)] line-through" : joins ? "pl-4 text-[var(--cf-text-muted)]" : ""}`}>
                  {joins && "↳ "}{row.action === "reword" ? row.message.split("\n")[0] : row.commit.summary}
                </span>
                {isPublished(row) && <span className="shrink-0 rounded bg-[var(--cf-hover)] px-1.5 text-[11px] text-[var(--cf-warning)] shadow-[inset_0_0_0_1px_var(--cf-border)]">{t("rebase.isPublished")}</span>}
                <span className="shrink-0 font-mono text-[11px] text-[var(--cf-text-muted)]">{row.commit.short_id}</span>
              </div>
              {writes && active === i && (
                <textarea
                  aria-label={t("rebase.newMessage")}
                  value={row.message}
                  rows={Math.min(8, Math.max(2, row.message.split("\n").length))}
                  onChange={(event) => change(i, { message: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") return;
                    event.stopPropagation();
                    list.current?.focus();
                  }}
                  className="mb-2 ml-[196px] mr-3 block w-[calc(100%-208px)] resize-none rounded-md border border-[var(--cf-field-border)] bg-[var(--cf-field)] px-2.5 py-1.5 text-[12.5px] outline-none"
                />
              )}
            </li>
          );
        })}
      </ol>
      <footer className="shrink-0 space-y-2 border-t border-[var(--cf-border)] px-3 py-2.5 text-[12.5px]">
        <p className="text-[var(--cf-text-muted)]">{t("rebase.keys")}</p>
        <p><span className="font-medium">{summary}.</span> {rewritten > 0 ? t("rebase.rewritten", { n: rewritten, branch }) : t("rebase.nothingYet")} {t("undo.backup")}</p>
        {result.wrong && <p role="alert" className="text-[var(--cf-danger)]">{t(`rebase.wrong.${result.wrong}`)}</p>}
        {ask && (
          <label title={ask.hint} className="flex cursor-pointer items-start gap-2.5 font-medium">
            <Checkbox className="mt-0.5" checked={carry} onChange={setCarry} />
            {ask.label}
          </label>
        )}
        {notes.map((one) => <p key={one.text} className={one.tone === "warn" ? "text-[var(--cf-warning)]" : "text-[var(--cf-text-muted)]"}>{one.text}</p>)}
        {published > 0 && (
          <label className="flex cursor-pointer items-start gap-2.5 font-medium">
            <Checkbox className="mt-0.5" checked={read} onChange={setRead} />
            {t("rebase.published", { n: published })}
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={buttonClass()} onClick={() => patch(path, { centre: { kind: "graph" } })}>{t("common.cancel")}</button>
          <button type="button" data-act="rebase-go" disabled={!ready} className={buttonClass({ variant: "primary" })} onClick={() => void go()}>{t("rebase.planGo", { branch })}</button>
        </div>
      </footer>
    </section>
  );
}
