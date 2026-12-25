import { useEffect, useState } from "react";
import { FolderGit2, FolderOpen, FolderPlus, GitBranch, Import as ImportIcon, X } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { ago } from "../../lib/time";
import { APP_ACTIONS } from "../../lib/appActions";
import { tidy } from "../../lib/names";
import { summarizeRepos } from "../../lib/tauri/commands";
import { useLanguageStore, useT } from "../../state/languageStore";
import { useProfileStore } from "../../state/profileStore";
import { pushErrorToast } from "../../state/toastStore";
import { useUiStore } from "../../state/uiStore";
import type { RepoSummary } from "../../types/domain";

/** With nothing open: the repositories of the workspace, and the ways to bring a repository. */
export function Home() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const workspace = useProfileStore((s) => s.activeWorkspaceId);
  const all = useProfileStore((s) => s.repos);
  const repos = all.filter((one) => one.workspaceId === workspace).sort((a, b) => b.openedAt - a.openedAt);
  const [found, setFound] = useState<Record<string, RepoSummary>>({});
  const key = repos.slice(0, 30).map((one) => one.path).join("\n");
  useEffect(() => {
    if (!key) return;
    let live = true;
    void summarizeRepos(key.split("\n")).then((list) => live && setFound(Object.fromEntries(list.map((one) => [one.path, one]))), () => {});
    return () => void (live = false);
  }, [key]);
  const ways = [
    { id: "open", icon: FolderOpen, label: t("open.folder"), hint: t("open.folderHint"), run: APP_ACTIONS.open },
    { id: "clone", icon: GitBranch, label: t("clone.title"), hint: t("clone.hint"), run: APP_ACTIONS.clone },
    { id: "init", icon: FolderPlus, label: t("open.init"), hint: t("open.initHint"), run: APP_ACTIONS.init },
    { id: "import", icon: ImportIcon, label: t("import.title"), hint: t("import.hint"), run: APP_ACTIONS.import },
  ];
  return (
    <section aria-label={t("home.title")} data-home className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[720px] flex-col justify-center gap-7 px-8 py-10">
        <ul className="grid grid-cols-2 gap-2.5">
          {ways.map(({ id, icon: Icon, label, hint, run }) => (
            <li key={id}>
              <button type="button" data-way={id} onClick={() => void Promise.resolve(run()).catch(pushErrorToast)} className="flex h-full w-full items-start gap-3 rounded-xl border border-[var(--cf-border)] px-3.5 py-3 text-left hover:bg-[var(--cf-hover)]">
                <Icon size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-[var(--cf-text-muted)]" />
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">{label}</span>
                  <span className="block text-[12px] leading-snug text-[var(--cf-text-muted)]">{hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {repos.length > 0 && (
          <div>
            <h2 className="mb-1.5 px-2 text-[12.5px] font-semibold">{t("home.repos")}</h2>
            <ul>
              {repos.map((one) => {
                const now = found[one.path];
                const gone = !!now?.error;
                return (
                  <li key={one.id} className="group relative">
                    <button type="button" onClick={() => void useUiStore.getState().openRepo(one.path)} className="flex h-10 w-full items-center gap-2.5 rounded-lg pl-2 pr-10 text-left text-[12.5px] hover:bg-[var(--cf-hover)]">
                      <FolderGit2 size={15} strokeWidth={1.75} className="shrink-0 text-[var(--cf-text-muted)]" style={{ color: one.color ?? undefined }} />
                      <span className="shrink-0 font-medium">{one.name}</span>
                      <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--cf-text-muted)]">{tidy(one.path)}</span>
                      {gone ? <span className="shrink-0 text-[12px] text-[var(--cf-warning)]">{t("home.gone")}</span> : now && (
                        <span className="max-w-[30%] shrink-0 truncate text-[12px] text-[var(--cf-text-muted)]">{now.branch ?? t("head.detached")}{now.changed ? ` · ${t("tab.changes", { n: now.changed })}` : ""}</span>
                      )}
                      <span className="w-24 shrink-0 text-right text-[11.5px] text-[var(--cf-text-faint)]">{one.openedAt > 0 && ago(one.openedAt * 1000, language)}</span>
                    </button>
                    <button type="button" title={t("repo.forget")} aria-label={t("repo.forget")} onClick={() => void useProfileStore.getState().forgetRepo(one.id).catch(pushErrorToast)} className={iconButtonClass({ className: "absolute right-1.5 top-[7px] opacity-0 focus-visible:opacity-100 group-hover:opacity-100" })}>
                      <X size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
