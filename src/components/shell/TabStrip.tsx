import { useEffect, useMemo, useRef, useState } from "react";
import { AppWindow, CodeXml, Copy, FolderGit2, FolderOpen, FolderTree, GitBranch, Palette, Pencil, Plus, SquareArrowOutUpRight, SquareTerminal, Trash2, X } from "lucide-react";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { iconButtonClass } from "../common/Button";
import { docTabClass } from "../common/recipes";
import { ScrollStrip } from "../common/ScrollStrip";
import { Tooltip } from "../common/Tooltip";
import { APP_ACTIONS, initFolder, openFolder } from "../../lib/appActions";
import { copyText } from "../../lib/clipboard";
import { baseName, tidy } from "../../lib/names";
import { DRAG_THRESHOLD, preventMiddleClickAutoscroll, setDragCursor } from "../../lib/pointerDrag";
import * as git from "../../lib/tauri/commands";
import { useLoaded } from "../../lib/useLoaded";
import { onRepoChanged } from "../../lib/tauri/events";
import { useT } from "../../state/languageStore";
import { COLORS, useProfileStore } from "../../state/profileStore";
import { askName } from "../../state/promptStore";
import { useRepoStore } from "../../state/repoStore";
import { pushErrorToast } from "../../state/toastStore";
import { useUiStore } from "../../state/uiStore";
import type { RepoSummary } from "../../types/domain";

/** What the tabs behind say of themselves: read lightly, and again only when their files change. */
function useSummaries(paths: string[], active: string | null): Record<string, RepoSummary> {
  const [found, setFound] = useState<Record<string, RepoSummary>>({});
  const key = paths.filter((one) => one !== active).join("\n");
  useEffect(() => {
    const others = key.split("\n").filter(Boolean);
    if (others.length === 0) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (which: string[]) =>
      void git.summarizeRepos(which).then(
        (all) => live && setFound((now) => ({ ...now, ...Object.fromEntries(all.map((one) => [one.path, one])) })),
        () => {},
      );
    read(others);
    const waiting = new Set<string>();
    const listening = onRepoChanged(({ repoPath }) => {
      if (!others.includes(repoPath)) return;
      waiting.add(repoPath);
      clearTimeout(timer);
      timer = setTimeout(() => {
        read([...waiting]);
        waiting.clear();
      }, 600);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      void listening.then((stop) => stop());
    };
  }, [key]);
  return found;
}

/** The open repositories and worktrees of the workspace. */
export function TabStrip() {
  const t = useT();
  const workspaceId = useProfileStore((s) => s.activeWorkspaceId) ?? "";
  const repos = useProfileStore((s) => s.repos);
  const tabs = useUiStore((s) => s.tabs[workspaceId]);
  const page = useUiStore((s) => s.page);
  const single = useUiStore((s) => s.single);
  const states = useRepoStore((s) => s.repos);
  const open = useMemo(() => tabs?.open ?? [], [tabs]);
  const summaries = useSummaries(open, tabs?.active ?? null);
  const tools = useLoaded("tools", "", git.listTools).data ?? [];
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; heading?: string } | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  const names = open.map((path) => repos.find((one) => one.path === path && one.workspaceId === workspaceId)?.name ?? repos.find((one) => one.path === path)?.name ?? baseName(path));

  const more = (event: React.MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const known = repos.filter((one) => one.workspaceId === workspaceId && !open.includes(one.path)).sort((a, b) => b.openedAt - a.openedAt);
    setMenu({
      x: box.left, y: box.bottom + 4, heading: known.length > 0 ? t("open.known") : undefined,
      items: [
        ...known.slice(0, 8).map((one): MenuItem => ({ label: one.name, leading: <FolderGit2 aria-hidden size={15} className="mt-px shrink-0 text-[var(--cf-text-muted)]" style={{ color: one.color ?? undefined }} />, hint: tidy(one.path), onClick: () => void useUiStore.getState().openRepo(one.path) })),
        { label: t("open.folder"), icon: FolderOpen, separated: known.length > 0, onClick: () => void openFolder().catch(pushErrorToast) },
        { label: t("clone.title"), icon: GitBranch, onClick: () => APP_ACTIONS.clone() },
        { label: t("open.init"), icon: Plus, onClick: () => void initFolder().catch(pushErrorToast) },
      ],
    });
  };

  const about = (event: React.MouseEvent<HTMLElement>, path: string) => {
    event.preventDefault();
    const tab = event.currentTarget;
    const repo = repos.find((one) => one.path === path && one.workspaceId === workspaceId);
    const { updateRepo } = useProfileStore.getState();
    const go = (what: () => Promise<unknown>) => () => void what().catch(pushErrorToast);
    setMenu({
      x: event.clientX, y: event.clientY, heading: tidy(path),
      items: [
        ...(repo ? [
          { label: t("common.rename"), icon: Pencil, onClick: go(async () => {
            const name = await askName(t("repo.name"), { anchor: tab, initial: repo.name, confirmLabel: t("common.rename") });
            if (name) await updateRepo({ ...repo, name });
          }) },
          { label: t("common.color"), icon: Palette, onClick: () => {}, children: COLORS.map((color) => ({ label: color, swatch: color, checked: repo.color === color, onClick: go(() => updateRepo({ ...repo, color: repo.color === color ? null : color })) })) },
        ] satisfies MenuItem[] : []),
        { label: t("repo.window"), icon: AppWindow, onClick: go(() => git.openWindow(path)) },
        { label: t("repo.reveal"), icon: FolderOpen, onClick: go(() => git.revealPath(path)) },
        ...(tools.length ? [{ label: t("repo.openIn"), icon: SquareArrowOutUpRight, onClick: () => {}, children: tools.map((tool, i): MenuItem => ({ label: tool.name, icon: tool.kind === "terminal" ? SquareTerminal : CodeXml, separated: i > 0 && tools[i - 1].kind !== tool.kind, onClick: go(() => git.openInTool(path, tool.id)) })) }] : []),
        { label: t("repo.copyPath"), icon: Copy, onClick: () => void copyText(path) },
        ...(repo ? [{ label: t("repo.forget"), icon: Trash2, separated: true, onClick: go(async () => {
          useUiStore.getState().closeTab(path);
          await useProfileStore.getState().forgetRepo(repo.id);
        }) }] : []),
        { label: t("tab.close"), icon: X, separated: !repo, onClick: () => useUiStore.getState().closeTab(path) },
      ],
    });
  };

  const drag = (event: React.PointerEvent, path: string) => {
    if (event.button !== 0) return;
    const from = event.clientX;
    let moved = false;
    const move = (e: PointerEvent) => {
      if (!moved && Math.abs(e.clientX - from) < DRAG_THRESHOLD) return;
      if (!moved) setDragCursor((moved = true));
      const now = useUiStore.getState().tabs[workspaceId]?.open ?? [];
      const others = [...(strip.current?.querySelectorAll<HTMLElement>("[data-tab]") ?? [])].filter((one) => one.dataset.tab !== path);
      const to = others.filter((one) => one.getBoundingClientRect().left + one.offsetWidth / 2 < e.clientX).length;
      if (now.indexOf(path) !== to) useUiStore.getState().moveTab(path, to);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved) setDragCursor(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // With nothing open, the start page has every repository and every way to bring one: no strip over it.
  if (open.length === 0) return null;
  return (
    <div className="flex h-10 shrink-0 items-center border-b border-[var(--cf-border)] px-1.5">
      <ScrollStrip ref={strip} role="tablist" row="items-center gap-1">
        {open.map((path, at) => {
          const active = path === tabs?.active && !page;
          const state = states[path];
          const status = state?.snapshot?.status;
          const summary = summaries[path];
          const changed = status ? new Set([...status.staged, ...status.unstaged, ...status.untracked, ...status.conflicted].map((one) => one.path)).size : (summary?.changed ?? 0);
          const conflicted = status ? status.conflicted.length : (summary?.conflicted ?? 0);
          const branch = status ? status.current_branch : summary?.branch;
          const color = repos.find((one) => one.path === path)?.color;
          const worktree = state?.opened?.worktree;
          return (
            <Tooltip key={path} label={tidy(path)} description={branch ? t("tab.on", { branch }) : undefined} side="bottom">
              <div
                role="tab"
                tabIndex={0}
                data-tab={path}
                aria-selected={active}
                aria-label={names[at]}
                onPointerDown={(event) => drag(event, path)}
                onMouseDown={preventMiddleClickAutoscroll}
                onClick={() => useUiStore.getState().activate(path)}
                onAuxClick={(event) => event.button === 1 && useUiStore.getState().closeTab(path)}
                onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && event.target === event.currentTarget && useUiStore.getState().activate(path)}
                onContextMenu={(event) => about(event, path)}
                className={`${docTabClass(active)} cursor-default`}
              >
                {color && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />}
                {worktree && <FolderTree size={13} aria-label={t("tab.worktree")} className="shrink-0" />}
                <span className="truncate">{names[at]}</span>
                {!active && branch && open.length < 6 && <span className="max-w-24 truncate text-[11px] text-[var(--cf-text-faint)]">{branch}</span>}
                {conflicted > 0 ? (
                  <span title={t("tab.conflicts", { n: conflicted })} className="text-[11px] font-semibold text-[var(--cf-danger)]">!{conflicted}</span>
                ) : (
                  changed > 0 && <span title={t("tab.changes", { n: changed })} className="text-[11px] tabular-nums text-[var(--cf-text-muted)]">{changed}</span>
                )}
                {single ? <span className="w-1" /> : (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={t("tab.close")}
                    onClick={(event) => {
                      event.stopPropagation();
                      useUiStore.getState().closeTab(path);
                    }}
                    className="flex h-5 w-5 items-center justify-center rounded opacity-0 hover:bg-[var(--cf-press)] group-hover/doctab:opacity-100"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </Tooltip>
          );
        })}
        {!single && (
          <button type="button" data-act="open" aria-haspopup="menu" aria-label={t("open.add")} title={t("open.add")} onClick={more} className={iconButtonClass()}>
            <Plus size={15} />
          </button>
        )}
      </ScrollStrip>
      {menu && <ContextMenu x={menu.x} y={menu.y} heading={menu.heading} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

