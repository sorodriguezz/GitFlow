import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FileWarning } from "lucide-react";
import { buttonClass, iconButtonClass } from "../common/Button";
import { EmptyState } from "../common/EmptyState";
import { CentreHead } from "./CentreHead";
import { BinaryDiff } from "../diff/BinaryDiff";
import { linesOf, parseConflicts, settle, type Choice, type ConflictBlock } from "../../lib/conflictMarkers";
import * as git from "../../lib/tauri/commands";
import { useUnfinished } from "../../lib/unfinished";
import { useLoaded } from "../../lib/useLoaded";
import { complain } from "../../state/actions";
import { confirmAction } from "../../state/confirmStore";
import { useT } from "../../state/languageStore";
import { patch, run } from "../../state/repoStore";
import { errorText, pushSuccessToast } from "../../state/toastStore";
import { usePath, useSnapshot } from "../../state/useRepo";
import type { ConflictSide, Resolution } from "../../types/domain";

const LINE = 20;

/**
 * A file both sides changed. Which side is which is said with its branch and its commit, because
 * «ours» means the opposite in a rebase. The result is text that can be edited by hand at any time.
 */
export function ConflictEditor({ file }: { file: string }) {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const { data, error } = useLoaded(`conflict ${path} ${file}`, "", () => git.getConflictDetail(path, file));
  const merged = useLoaded(data?.kind === "text" ? `merge-text ${path} ${file}` : null, "", () => git.getConflictMergeText(path, file));
  const [text, setText] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [top, setTop] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const before = useRef<string[]>([]);

  useEffect(() => {
    if (data && text === null) setText(data.working ?? data.ours ?? "");
  }, [data, text]);
  const blocks = useMemo(() => (text === null ? [] : parseConflicts(text)), [text]);
  /** The common ancestor of a block: git's own markers do not have it, and the merge made again does. */
  const baseOf = (block: ConflictBlock): string[] | null => {
    if (block.base) return linesOf(text!, block.base);
    if (!merged.data) return null;
    const same = (one: ConflictBlock, side: "ours" | "theirs") => linesOf(merged.data!, one[side]).join("\n") === linesOf(text!, block[side]).join("\n");
    const found = parseConflicts(merged.data).find((one) => same(one, "ours") && same(one, "theirs"));
    return found?.base ? linesOf(merged.data, found.base) : null;
  };
  useUnfinished(text !== null && !!data && text !== (data.working ?? data.ours ?? ""));
  const total = useRef(0);
  total.current = Math.max(total.current, blocks.length);
  const current: ConflictBlock | undefined = blocks[Math.min(at, blocks.length - 1)];

  const see = (index: number) => {
    const next = blocks[index];
    if (!next) return;
    setAt(index);
    if (area.current) area.current.scrollTop = Math.max(0, next.from * LINE - 60);
  };
  useEffect(() => {
    if (text !== null && blocks.length) requestAnimationFrame(() => see(0));
  }, [text === null]);

  const sides = snapshot?.operation.sides;
  const files = snapshot?.operation.conflicts ?? [];
  const change = (next: string) => {
    if (text !== null) before.current.push(text);
    setText(next);
  };
  const choose = (choice: Choice) => {
    if (!current || text === null) return;
    change(settle(text, current, choice));
    const next = Math.min(at, blocks.length - 2);
    requestAnimationFrame(() => {
      setAt(Math.max(0, next));
      const following = parseConflicts(settle(text, current, choice))[Math.max(0, next)];
      if (following && area.current) area.current.scrollTop = Math.max(0, following.from * LINE - 60);
    });
  };
  const resolve = async (resolution: Resolution) => {
    if (await run(path, "resolve", () => git.resolveConflict(path, file, resolution), (failure, code) => complain(path, failure, code))) pushSuccessToast(t("conflict.done", { file }));
  };
  const whole = async (side: "ours" | "theirs", name: string) => {
    if (await confirmAction(`${t("conflict.wholeAsk", { side: name, file })}\n${t("conflict.wholeHint")}`, t("conflict.whole", { side: name }))) await resolve({ kind: "side", side });
  };

  const say = (side: ConflictSide | undefined, fallback: string) => (side ? (side.branch ?? side.oid?.slice(0, 7) ?? fallback) : fallback);
  const names = { ours: say(sides?.ours, t("conflict.role.current")), theirs: say(sides?.theirs, t("conflict.role.incoming")) };
  if (names.ours === names.theirs) names.theirs = sides?.theirs.oid?.slice(0, 7) ?? names.theirs;
  const Side = ({ which }: { which: "ours" | "theirs" }) => {
    const side = sides?.[which];
    return (
      <p className="min-w-0 flex-1 truncate" title={[side?.oid, side?.summary].filter(Boolean).join("\n")}>
        <b className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded bg-[var(--cf-text)] align-[-3px] text-[10.5px] text-[var(--cf-surface)]">{which === "ours" ? "A" : "B"}</b>
        <span className="font-semibold">{names[which]}</span>{" "}
        <span className="text-[var(--cf-text-muted)]">{t(`conflict.role.${side?.role ?? (which === "ours" ? "current" : "incoming")}`)}{side?.oid ? ` · ${side.oid.slice(0, 7)}` : ""}{side?.summary ? ` ${side.summary}` : ""}</span>
      </p>
    );
  };
  const step = files.indexOf(file);
  const headed = (body: React.ReactNode, actions?: React.ReactNode) => (
    <section aria-label={t("conflict.title", { file })} data-centre="conflict" className="flex h-full min-w-0 flex-col">
      <CentreHead title={file} subtitle={data ? t(data.kind === "text" && !data.base_present ? "conflict.kind.both_added" : `conflict.kind.${data.kind}` as "conflict.kind.text") : ""}>
        {files.length > 1 && (
          <>
            <button type="button" disabled={step <= 0} title={t("diff.previous")} aria-label={t("diff.previous")} onClick={() => patch(path, { centre: { kind: "conflict", path: files[step - 1] } })} className={iconButtonClass()}><ChevronUp size={15} /></button>
            <span className="text-[11px] tabular-nums text-[var(--cf-text-muted)]">{step + 1}/{files.length}</span>
            <button type="button" disabled={step >= files.length - 1} title={t("diff.next")} aria-label={t("diff.next")} onClick={() => patch(path, { centre: { kind: "conflict", path: files[step + 1] } })} className={iconButtonClass()}><ChevronDown size={15} /></button>
          </>
        )}
      </CentreHead>
      <div className="flex shrink-0 gap-4 border-b border-[var(--cf-border)] px-3 py-2 text-[12.5px]">
        <Side which="ours" />
        <Side which="theirs" />
      </div>
      {body}
      {actions && <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--cf-border)] px-3 py-2.5">{actions}</footer>}
    </section>
  );

  if (error) return headed(<EmptyState icon={FileWarning} title={errorText(error)} />);
  if (!data) return headed(null);

  if (data.kind === "binary") {
    return headed(
      <div className="min-h-0 flex-1"><BinaryDiff path={path} file={file} oldFile={file} from={sides?.ours.oid ?? "HEAD"} to={sides?.theirs.oid ?? null} stamp="" titles={[`A · ${names.ours}`, `B · ${names.theirs}`]} /></div>,
      <>
        <p className="min-w-0 flex-1 text-[12.5px] text-[var(--cf-text-muted)]">{t("conflict.binaryHint")}</p>
        <button type="button" className={buttonClass()} onClick={() => void resolve({ kind: "side", side: "ours" })}>{t("conflict.whole", { side: names.ours })}</button>
        <button type="button" className={buttonClass()} onClick={() => void resolve({ kind: "side", side: "theirs" })}>{t("conflict.whole", { side: names.theirs })}</button>
      </>,
    );
  }
  if (data.kind !== "text") {
    const kept = data.ours_present ? "ours" : data.theirs_present ? "theirs" : null;
    const content = kept && data[kept];
    return headed(
      <pre className="min-h-0 flex-1 overflow-auto px-4 py-2 font-mono text-[12px] leading-[20px]">{content ?? ""}</pre>,
      <>
        <p className="min-w-0 flex-1 text-[12.5px] text-[var(--cf-text-muted)]">{t(data.kind === "deleted_by_us" ? "conflict.deletedHint" : "conflict.deletedHintThem", { ours: names.ours, theirs: names.theirs })}</p>
        <button type="button" className={buttonClass({ variant: "danger-ghost" })} onClick={() => void resolve({ kind: "deleted" })}>{t("conflict.delete")}</button>
        {kept && <button type="button" className={buttonClass({ variant: "primary" })} onClick={() => void resolve({ kind: "side", side: kept })}>{t("conflict.keep", { side: names[kept] })}</button>}
      </>,
    );
  }

  const value = text ?? "";
  const lines = value.split("\n").length;
  const settled = total.current - blocks.length;
  const pane = (which: "ours" | "theirs") => (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-[12px]">
        <span className="min-w-0 flex-1 truncate font-medium">{which === "ours" ? "A" : "B"} · {names[which]}</span>
        <button type="button" className={buttonClass({ size: "sm" })} onClick={() => choose(which)}>{t("conflict.use", { side: which === "ours" ? "A" : "B" })}</button>
      </div>
      <pre className="min-h-0 flex-1 overflow-auto px-3 pb-2 font-mono text-[12px] leading-[20px]" style={{ background: which === "ours" ? "color-mix(in oklab, var(--cf-lane-4) 11%, transparent)" : "color-mix(in oklab, var(--cf-lane-3) 11%, transparent)" }}>
        {current ? linesOf(value, current[which]).join("\n") || <i className="text-[var(--cf-text-faint)]">{t("conflict.nothing")}</i> : ""}
      </pre>
    </div>
  );
  const base = current ? baseOf(current) : null;

  return headed(
    <>
      {current && (
        <div className="flex h-[38%] min-h-[150px] shrink-0 flex-col border-b border-[var(--cf-border)]">
          <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-[var(--cf-border)] px-2">
            <button type="button" disabled={blocks.length < 2} title={t("conflict.previous")} aria-label={t("conflict.previous")} onClick={() => see((at - 1 + blocks.length) % blocks.length)} className={iconButtonClass()}><ChevronUp size={15} /></button>
            <button type="button" disabled={blocks.length < 2} title={t("conflict.next")} aria-label={t("conflict.next")} onClick={() => see((at + 1) % blocks.length)} className={iconButtonClass()}><ChevronDown size={15} /></button>
            <span className="min-w-0 flex-1 truncate text-[12.5px]">{t("conflict.block", { n: Math.min(at, blocks.length - 1) + 1, total: blocks.length })}</span>
            <button type="button" className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => choose("ours-theirs")}>{t("conflict.both", { first: "A", second: "B" })}</button>
            <button type="button" className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => choose("theirs-ours")}>{t("conflict.both", { first: "B", second: "A" })}</button>
          </div>
          <div className="flex min-h-0 flex-1 divide-x divide-[var(--cf-border)]">
            {pane("ours")}
            {base && (
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex h-8 shrink-0 items-center px-3 text-[12px] font-medium text-[var(--cf-text-muted)]">{t("conflict.base")}</div>
                <pre className="min-h-0 flex-1 overflow-auto bg-[var(--cf-hover)] px-3 pb-2 font-mono text-[12px] leading-[20px]">{base.join("\n") || <i className="text-[var(--cf-text-faint)]">{t("conflict.nothing")}</i>}</pre>
              </div>
            )}
            {pane("theirs")}
          </div>
        </div>
      )}
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-[var(--cf-border)] px-3 text-[12px]">
        <span className="font-semibold">{t("conflict.result")}</span>
        <span className="min-w-0 flex-1 truncate text-[var(--cf-text-muted)]">{t("conflict.resultHint")}</span>
        <button type="button" disabled={before.current.length === 0} className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => setText(before.current.pop() ?? value)}>{t("common.undo")}</button>
        <button type="button" disabled={!merged.data} className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => change(merged.data!)}>{t("conflict.again")}</button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden font-mono text-[12px] leading-[20px]">
        <div aria-hidden className="pointer-events-none absolute inset-0" style={{ transform: `translateY(${-top}px)` }}>
          {blocks.map((one, i) => (
            <div key={one.from} className="absolute inset-x-0" style={{ top: one.from * LINE + 6, height: (one.to - one.from + 1) * LINE, background: `color-mix(in oklab, var(--cf-warning) ${one === current && i >= 0 ? 20 : 9}%, transparent)` }} />
          ))}
          <div className="absolute left-0 w-11 select-none pr-2 pt-1.5 text-right text-[11px] text-[var(--cf-text-faint)]" style={{ top: Math.floor(top / LINE) * LINE }}>
            {Array.from({ length: Math.min(80, lines - Math.floor(top / LINE)) }, (_, i) => <div key={i} className="h-5">{Math.floor(top / LINE) + i + 1}</div>)}
          </div>
        </div>
        <textarea
          ref={area}
          value={value}
          aria-label={t("conflict.result")}
          spellCheck={false}
          wrap="off"
          onScroll={(event) => setTop(event.currentTarget.scrollTop)}
          onChange={(event) => setText(event.target.value)}
          className="absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent pb-8 pl-14 pr-3 pt-1.5 outline-none"
        />
      </div>
    </>,
    <>
      <p role="status" className={`min-w-0 flex-1 text-[12.5px] ${blocks.length ? "text-[var(--cf-warning)]" : "text-[var(--cf-success)]"}`}>{blocks.length ? t("conflict.left", { n: blocks.length, done: settled }) : t("conflict.noneLeft")}</p>
      <button type="button" className={buttonClass({ variant: "ghost" })} onClick={() => void whole("ours", names.ours)}>{t("conflict.wholeShort", { side: "A" })}</button>
      <button type="button" className={buttonClass({ variant: "ghost" })} onClick={() => void whole("theirs", names.theirs)}>{t("conflict.wholeShort", { side: "B" })}</button>
      <button type="button" data-act="conflict-save" disabled={text === null || blocks.length > 0} className={buttonClass({ variant: "primary" })} onClick={() => void resolve({ kind: "text", text: value })}>{t("conflict.save")}</button>
    </>,
  );
}
