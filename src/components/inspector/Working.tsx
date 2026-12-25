import { useMemo, type PointerEvent } from "react";
import { Check, FilePen, Minus, Plus, Trash2 } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { Spinner } from "../common/Spinner";
import { CommitBox } from "./CommitBox";
import { FileList } from "./FileList";
import { FilesHead, PaneHead, TreeToggle } from "./parts";
import { fileMenu } from "../../lib/fileMenus";
import type { FileItem } from "../../lib/fileTree";
import { DRAG_THRESHOLD, setDragCursor } from "../../lib/pointerDrag";
import { discard, stage, stageAll, unstage, unstageAll } from "../../state/actions";
import { openDiff } from "../../state/changes";
import { useLook } from "../../state/look";
import { useT } from "../../state/languageStore";
import { patch } from "../../state/repoStore";
import { useDragStore } from "../../lib/drag";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import type { DiffSource, FileStatusEntry } from "../../types/domain";

const item = (one: FileStatusEntry): FileItem => ({ path: one.path, oldPath: one.old_path, status: one.status, submodule: one.submodule });
const PENDING: DiffSource = { kind: "unstaged" };
const READY: DiffSource = { kind: "staged" };

/** The uncommitted work: what clashes, what goes in the next commit and what does not yet. */
export function Working() {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const centre = useRepo((repo) => repo.centre);
  const busy = useRepo((repo) => repo.busy.includes("stage"));
  const status = snapshot?.status;
  const staged = useMemo(() => status?.staged.map(item) ?? [], [status]);
  const pending = useMemo(() => {
    const all = [...(status?.unstaged ?? []), ...(status?.untracked.map((one) => ({ ...one, status: "untracked" })) ?? [])].map(item);
    return all.sort((a, b) => (a.path < b.path ? -1 : 1));
  }, [status]);
  const conflicted = useMemo(() => status?.conflicted.map((one) => ({ ...item(one), status: "conflicted" })) ?? [], [status]);
  if (!snapshot || !status) return null;

  const shown = (kind: "staged" | "unstaged") => (centre.kind === "diff" && centre.source.kind === kind ? centre.path : null);

  /** From one list to the other. */
  const drag = (event: PointerEvent, paths: string[], from: "staged" | "pending") => {
    if (event.button !== 0) return;
    const [x, y] = [event.clientX, event.clientY];
    let zone: HTMLElement | null = null;
    let moving = false;
    const move = (e: globalThis.PointerEvent) => {
      if (!moving && Math.hypot(e.clientX - x, e.clientY - y) < DRAG_THRESHOLD) return;
      if (!moving) setDragCursor((moving = true));
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-zone]") ?? null;
      zone?.removeAttribute("data-over");
      zone = over && over.dataset.zone !== from ? over : null;
      zone?.setAttribute("data-over", "no");
      const name = paths.length === 1 ? paths[0].slice(paths[0].lastIndexOf("/") + 1) : t("files.many", { n: paths.length });
      useDragStore.setState({ held: { path, from: { kind: "commit", name, oid: "" }, to: zone ? { kind: "commit", name: t(from === "staged" ? "work.unstage" : "work.stage"), oid: "" } : null, x: e.clientX, y: e.clientY } });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      zone?.removeAttribute("data-over");
      if (!moving) return;
      setDragCursor(false);
      useDragStore.setState({ held: null });
      if (zone) void (from === "staged" ? unstage(path, paths) : stage(path, paths));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const button = (label: string, Icon: typeof Plus, run: () => unknown, danger = false) => (
    <button type="button" tabIndex={-1} title={label} aria-label={label} onClick={() => void run()} className={iconButtonClass({ size: "xs", className: danger ? "hover:!text-[var(--cf-danger)]" : "" })}>
      <Icon size={13} />
    </button>
  );
  const text = "h-6 shrink-0 rounded-md px-1.5 text-[11.5px] font-medium hover:bg-[var(--cf-hover)]";
  const [{ tree }] = useLook();
  // As tall as what it has; the folders of the tree take a row each.
  const tall = (files: FileItem[]) => 38 + 26 * (files.length + (tree ? new Set(files.map((one) => one.path.split("/").slice(0, -1).join("/")).filter(Boolean)).size : 0));
  const menuAt = { x: window.innerWidth - 380, y: 240 };

  return (
    <>
      <PaneHead title={t("work.title")}>
        {busy && <Spinner size={12} />}
        <TreeToggle />
      </PaneHead>
      {conflicted.length > 0 && (
        <section aria-label={t("work.conflicts")} className="flex max-h-[34%] shrink-0 flex-col border-b border-[var(--cf-border)]" style={{ height: 32 + conflicted.length * 26 + 6 }}>
          <FilesHead title={<span className="text-[var(--cf-danger)]">{t("work.conflictsCount", { n: conflicted.length })}</span>} />
          <FileList files={conflicted} label={t("work.conflicts")} shown={centre.kind === "conflict" ? centre.path : null} onOpen={(file) => patch(path, { centre: { kind: "conflict", path: file.path } })} menu={(files) => [{ label: t("conflict.resolve"), icon: FilePen, onClick: () => patch(path, { centre: { kind: "conflict", path: files[0].path } }) }]} />
        </section>
      )}
      {staged.length + pending.length + conflicted.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 p-6 text-center">
          <Check size={20} className="text-[var(--cf-text-faint)]" />
          <p className="text-[12.5px] text-[var(--cf-text-muted)]">{t("work.clean")}</p>
        </div>
      ) : (
        <>
          <section aria-label={t("work.staged")} data-zone="staged" style={{ height: staged.length ? tall(staged) : undefined }} className="flex max-h-[45%] shrink-0 flex-col border-b border-[var(--cf-border)]">
            <FilesHead title={t("work.stagedCount", { n: staged.length })}>
              {staged.length > 0 && <button type="button" onClick={() => void unstageAll(path)} className={text}>{t("work.unstageAll")}</button>}
            </FilesHead>
            {staged.length === 0 ? <p className="px-3 pb-2.5 text-[12px] text-[var(--cf-text-muted)]">{t("work.stagedNone")}</p> : (
              <FileList files={staged} label={t("work.staged")} shown={shown("staged")} onOpen={(file) => openDiff(path, READY, file)} menu={(files) => fileMenu(path, files, READY, menuAt, t)} act={(paths) => void unstage(path, paths)} onDrag={(event, paths) => drag(event, paths, "staged")} actions={(paths) => button(t("work.unstage"), Minus, () => unstage(path, paths))} />
            )}
          </section>
          <section aria-label={t("work.pending")} data-zone="pending" className="flex min-h-[60px] flex-1 flex-col">
            <FilesHead title={t("work.pendingCount", { n: pending.length })}>
              {pending.length > 0 && <button type="button" onClick={() => void stageAll(path)} className={text}>{t("work.stageAll")}</button>}
            </FilesHead>
            {pending.length === 0 ? <p className="px-3 pb-2.5 text-[12px] text-[var(--cf-text-muted)]">{t(staged.length ? "work.pendingNone" : "work.clean")}</p> : (
              <FileList files={pending} label={t("work.pending")} shown={shown("unstaged")} onOpen={(file) => openDiff(path, PENDING, file)} menu={(files) => fileMenu(path, files, PENDING, menuAt, t)} act={(paths) => void stage(path, paths)} onDrag={(event, paths) => drag(event, paths, "pending")} actions={(paths) => (
                <>
                  {button(t("work.discard"), Trash2, () => discard(path, paths), true)}
                  {button(t("work.stage"), Plus, () => stage(path, paths))}
                </>
              )} />
            )}
          </section>
        </>
      )}
      <CommitBox />
    </>
  );
}
