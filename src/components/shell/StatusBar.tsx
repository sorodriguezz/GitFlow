import { useEffect, useState } from "react";
import { FolderTree, History, Lock, ScrollText } from "lucide-react";
import { Spinner } from "../common/Spinner";
import { ago } from "../../lib/time";
import { tidy } from "../../lib/names";
import { useLanguageStore, useT } from "../../state/languageStore";
import { patch } from "../../state/repoStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import { useActivityStore } from "../../state/activityStore";
import { nameOf, useUiStore } from "../../state/uiStore";

const ITEM = "flex h-5 min-w-0 shrink-0 items-center gap-1.5 rounded px-1.5";

/** Which repository this is, how it stands with its remote, and what git is doing. */
export function StatusBar() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const snapshot = useSnapshot();
  const opened = useRepo((repo) => repo.opened);
  const fetched = useRepo((repo) => repo.fetched);
  const progress = useRepo((repo) => repo.progress);
  const running = useActivityStore((s) => s.entries.find((one) => one.repoPath === path && one.status === "running"));
  const failed = useActivityStore((s) => s.unseen);
  const activity = useUiStore((s) => s.activity);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  const branch = snapshot?.branches.find((one) => one.is_head);
  const sync = !snapshot
    ? ""
    : !branch
      ? t(snapshot.operation.kind ? "op.under" : "head.detached", { op: snapshot.operation.kind ? t(`op.${snapshot.operation.kind}`) : "" })
      : !branch.upstream
        ? t("sync.none")
        : branch.upstream_gone
          ? t("sync.gone", { upstream: branch.upstream })
          : branch.ahead || branch.behind
            ? t("sync.apart", { upstream: branch.upstream, ahead: branch.ahead, behind: branch.behind })
            : t("sync.even", { upstream: branch.upstream });

  return (
    <footer className="flex h-7 shrink-0 items-center gap-1 overflow-hidden border-t border-[var(--cf-border)] px-1.5 text-[11.5px] text-[var(--cf-text-muted)]">
      <span className={`${ITEM} min-w-[90px] max-w-[34%] !shrink-[3]`} title={path}>
        {opened?.worktree && <FolderTree size={12} aria-label={t("tab.worktree")} className="shrink-0" />}
        <span className="shrink-0">{nameOf(path)}</span>
        <span className="truncate text-[var(--cf-text-faint)]">{tidy(path)}</span>
      </span>
      <span className={`${ITEM} min-w-0 !shrink`} title={sync}>
        {branch?.is_locked && <Lock size={11} aria-label={t("branch.locked")} className="shrink-0" />}
        <span className="truncate">{sync}</span>
      </span>
      {branch?.upstream && (
        // What is known is what the last fetch brought, and it says when that was.
        <span className={`${ITEM} min-w-0 !shrink-[2]`}><span className="truncate">{fetched ? t("sync.asOf", { when: ago(fetched, language) }) : t("sync.never")}</span></span>
      )}
      <span className="min-w-0 flex-1" />
      {running && (
        <span role="status" className={`${ITEM} min-w-0 shrink`}>
          <Spinner size={11} />
          <span className="truncate">
            {t(`activity.op.${running.op}` as "activity.op.commit")}
            {running.detail ? ` ${running.detail}` : ""}
            {progress?.percent != null ? ` — ${progress.phase ?? ""} ${progress.percent} %` : ""}
          </span>
        </span>
      )}
      <button type="button" onClick={() => patch(path, { centre: { kind: "recovery", tab: "moves" } })} className={`${ITEM} hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]`}>
        <History size={12} />
        {t("recovery.short")}
      </button>
      <button type="button" aria-pressed={activity} onClick={() => useUiStore.getState().setActivity(!activity)} className={`${ITEM} hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)] ${activity ? "text-[var(--cf-text)]" : ""}`}>
        <ScrollText size={12} />
        {t("activity.title")}
        {failed > 0 && !activity && <span className="font-semibold text-[var(--cf-danger)]">{t("activity.failed", { n: failed })}</span>}
      </button>
    </footer>
  );
}
