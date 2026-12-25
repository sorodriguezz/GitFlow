import { useMemo, useRef, useState } from "react";
import { useLook } from "../../state/look";
import { ArrowLeft, ChevronDown, ChevronUp, FileDiff as FileIcon, History, ScanLine, Settings2, UserSearch } from "lucide-react";
import { buttonClass, iconButtonClass } from "../common/Button";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { EmptyState } from "../common/EmptyState";
import { Segmented } from "../common/Segmented";
import { BinaryDiff } from "./BinaryDiff";
import { DiffLines, type DiffActions } from "./DiffLines";
import { useRoom } from "../../lib/useRoom";
import { statusMark } from "../../lib/fileStatus";
import * as git from "../../lib/tauri/commands";
import { errorText } from "../../state/toastStore";
import { complain, discard, keepsCopy, offerCopy, stage, unstage } from "../../state/actions";
import { openDiff, useChanges, useFileDiff } from "../../state/changes";
import { confirmAction } from "../../state/confirmStore";
import { useT } from "../../state/languageStore";
import { patch, run } from "../../state/repoStore";
import { usePath, useRepo } from "../../state/useRepo";
import type { DiffHunkInfo, DiffLine, DiffSource, Part } from "../../types/domain";

const CONTEXT = 3;
const LONG = 20_000;
const TIGHT = 720;

/** The one before while the new one says the same: another file changed, and what was picked here still stands. */
function useSame<T>(value: T): T {
  const kept = useRef(value);
  return useMemo(() => {
    if (value !== kept.current && JSON.stringify(value) !== JSON.stringify(kept.current)) kept.current = value;
    return kept.current;
  }, [value]);
}

/** One file's change with room to read it, over the graph, which stays as it was. */
export function DiffView({ source, file, oldPath }: { source: DiffSource; file: string; oldPath: string | null }) {
  const t = useT();
  const path = usePath();
  const revision = useRepo((repo) => repo.revision);
  const [look, setLook] = useLook();
  const [long, setLong] = useState<string | null>(null);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const changes = useChanges(path, source, revision);
  const { data, error, loading } = useFileDiff(path, source, file, oldPath, revision, {
    context: look.whole ? null : CONTEXT, ignoreWhitespace: look.ignoreWhitespace, maxLines: long === file ? null : LONG,
  });
  const files = changes.data?.files ?? [];
  const at = files.findIndex((one) => one.path === file);
  const change = files[at];
  const diff = useSame(data?.diff ?? null);
  const editable = source.kind === "unstaged" || source.kind === "staged";

  const apply = (part: Part, what: { hunk: DiffHunkInfo } | { lines: DiffLine[] }) => {
    const keep = part === "discard" && keepsCopy();
    void run(path, "stage", async () => {
      const copy = "hunk" in what
        ? await git.applyHunk(path, { file_path: file, ...what.hunk }, part, CONTEXT, keep)
        : await git.applyLines(path, { file_path: file, lines: what.lines }, part, keep);
      if (part === "discard") offerCopy(path, copy);
    }, (failure, code) => complain(path, failure, code));
  };
  const actions = useMemo((): DiffActions | null => {
    if (!editable || look.ignoreWhitespace || data?.lfs) return null;
    if (source.kind === "staged") return { verbs: [{ id: "unstage", block: t("diff.unstageHunk"), lines: (n) => t("diff.unstageLines", { n }), run: (what) => apply("unstage", what) }] };
    return {
      verbs: [
        { id: "stage", block: t("diff.stageHunk"), lines: (n) => t("diff.stageLines", { n }), run: (what) => apply("stage", what) },
        {
          id: "discard", danger: true, block: t("diff.discardHunk"), lines: (n) => t("diff.discardLines", { n }),
          run: (what) => {
            const n = "hunk" in what ? what.hunk.lines.filter((one) => one.origin !== " ").length : what.lines.length;
            void confirmAction(`${t("diff.discardAsk", { n, file })}\n${t(keepsCopy() ? "discard.copy" : "discard.noCopy")}`, t("diff.discardLines", { n })).then((yes) => yes && apply("discard", what));
          },
        },
      ],
    };
    // `apply` is about the same file and source.
  }, [editable, source.kind, look.ignoreWhitespace, data?.lfs, file, path, t]);

  const move = (by: number) => files[at + by] && openDiff(path, source, files[at + by]);
  // With little room the name of the file comes first, and the rest is in the options.
  const [head, room] = useRoom<HTMLElement>();
  const tight = room > 0 && room < TIGHT;
  const mark = statusMark(change?.status ?? diff?.status ?? "modified");
  const see = (tab: "history" | "blame") => () => patch(path, { centre: { kind: "file", path: file, tab } });
  const items: MenuItem[] = [
    ...(tight ? [
      { label: t("diff.unified"), checked: !look.split, onClick: () => setLook({ split: false }) },
      { label: t("diff.split"), checked: look.split, onClick: () => setLook({ split: true }) },
      { label: t("file.history"), icon: History, separated: true, onClick: see("history") },
      { label: t("file.blame"), icon: UserSearch, onClick: see("blame") },
    ] : []),
    { label: t("diff.whole"), checked: look.whole, separated: tight, onClick: () => setLook({ whole: !look.whole }) },
    { label: t("diff.whitespace"), checked: look.ignoreWhitespace, note: editable && !look.ignoreWhitespace ? t("diff.whitespaceNote") : undefined, onClick: () => setLook({ ignoreWhitespace: !look.ignoreWhitespace }) },
    { label: t("diff.wrap"), checked: look.wrap, onClick: () => setLook({ wrap: !look.wrap }) },
    { label: t("diff.colors"), checked: !look.plain, onClick: () => setLook({ plain: !look.plain }) },
  ];
  const from = source.kind === "unstaged" ? "INDEX" : source.kind === "staged" ? "HEAD" : (changes.data?.fromOid ?? null);
  const to = source.kind === "unstaged" ? "WORKDIR" : source.kind === "staged" ? "INDEX" : (changes.data?.toOid ?? null);

  return (
    <section aria-label={file} data-centre="diff" className="flex h-full min-w-0 flex-col">
      <header ref={head} className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--cf-border)] px-1.5">
        <button type="button" onClick={() => patch(path, { centre: { kind: "graph" } })} title={`${t("diff.back")} (Esc)`} aria-label={t("diff.back")} className={iconButtonClass()}>
          <ArrowLeft size={15} />
        </button>
        <b aria-label={t(`file.${change?.status ?? "modified"}` as "file.modified")} className="w-4 shrink-0 text-center font-mono text-[12px]" style={{ color: mark.color }}>{mark.letter}</b>
        <p title={file} className="flex min-w-0 flex-1 items-baseline gap-1.5 text-[12.5px]">
          {oldPath && oldPath !== file && <span className="min-w-0 shrink-[3] truncate text-[var(--cf-text-muted)]">{oldPath} →</span>}
          <span dir="rtl" className="min-w-0 truncate font-medium"><bdi>{file}</bdi></span>
          {change?.mode && <span className="shrink-0 font-mono text-[11px] text-[var(--cf-text-muted)]">{change.mode}</span>}
          {change?.additions != null && <span className="shrink-0 font-mono text-[11px]"><span className="text-[var(--cf-success)]">+{change.additions}</span> <span className="text-[var(--cf-danger)]">−{change.deletions}</span></span>}
        </p>
        <button type="button" disabled={at <= 0} onClick={() => move(-1)} title={t("diff.previous")} aria-label={t("diff.previous")} className={iconButtonClass()}><ChevronUp size={15} /></button>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--cf-text-muted)]">{at >= 0 ? `${at + 1}/${files.length}` : ""}</span>
        <button type="button" disabled={at < 0 || at >= files.length - 1} onClick={() => move(1)} title={t("diff.next")} aria-label={t("diff.next")} className={iconButtonClass()}><ChevronDown size={15} /></button>
        {!tight && <Segmented size="sm" layoutId="diff" ariaLabel={t("diff.look")} value={look.split ? "split" : "unified"} onChange={(value) => setLook({ split: value === "split" })} options={[{ value: "unified", label: t("diff.unified") }, { value: "split", label: t("diff.split") }]} />}
        <button type="button" aria-haspopup="menu" onClick={(event) => setMenu(event.currentTarget.getBoundingClientRect())} title={t("diff.options")} aria-label={t("diff.options")} className={iconButtonClass({ active: look.whole || look.ignoreWhitespace })}><Settings2 size={14} /></button>
        {!tight && <button type="button" onClick={see("history")} title={t("file.history")} aria-label={t("file.history")} className={iconButtonClass()}><History size={14} /></button>}
        {!tight && <button type="button" onClick={see("blame")} title={t("file.blame")} aria-label={t("file.blame")} className={iconButtonClass()}><UserSearch size={14} /></button>}
        {source.kind === "unstaged" && (
          <>
            <button type="button" className={buttonClass({ variant: "danger-ghost", size: "sm" })} onClick={() => void discard(path, [file])}>{t("work.discard")}</button>
            <button type="button" className={buttonClass({ size: "sm" })} onClick={() => void stage(path, [file])}>{t("work.stageFile")}</button>
          </>
        )}
        {source.kind === "staged" && <button type="button" className={buttonClass({ size: "sm" })} onClick={() => void unstage(path, [file])}>{t("work.unstageFile")}</button>}
      </header>
      <div className="min-h-0 flex-1">
        {error ? (
          <EmptyState icon={FileIcon} title={errorText(error)} />
        ) : !data ? null : data.tooLong ? (
          <EmptyState icon={FileIcon} title={t("diff.long", { n: data.tooLong })} subtitle={t("diff.longHint")} action={<button type="button" className={buttonClass()} onClick={() => setLong(file)}>{t("diff.showAnyway")}</button>} />
        ) : !diff ? (
          !loading && <EmptyState icon={FileIcon} title={t("diff.none")} subtitle={t("diff.noneHint")} />
        ) : change?.submodule ? (
          <EmptyState icon={FileIcon} title={t("diff.submodule")} subtitle={diff.hunks.flatMap((one) => one.lines).map((one) => `${one.origin}${one.content.replace("Subproject commit ", "").slice(0, 12)}`).join("  ")} />
        ) : diff.binary || data.lfs ? (
          <BinaryDiff path={path} file={file} oldFile={oldPath ?? file} from={from} to={to} stamp={editable ? String(revision) : ""} />
        ) : diff.hunks.length === 0 ? (
          <EmptyState icon={ScanLine} title={t(change?.mode ? "diff.onlyMode" : diff.status === "renamed" ? "diff.onlyName" : look.ignoreWhitespace ? "diff.onlyWhitespace" : "diff.empty")} subtitle={change?.mode ?? undefined} />
        ) : (
          <DiffLines key={file} hunks={diff.hunks} split={look.split} headers={!look.whole} actions={actions} label={file} file={file} onEdge={move} />
        )}
      </div>
      {menu && <ContextMenu x={menu.left} y={menu.bottom} anchor={{ top: menu.top, bottom: menu.bottom, left: menu.left, right: menu.right, align: "end" }} items={items} onClose={() => setMenu(null)} />}
    </section>
  );
}
