import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Archive, ArrowDownToLine, ArrowUpFromLine, Brush, ClipboardPaste, CloudDownload, CodeXml, Contrast, FileInput, FolderGit2, FolderInput, FolderOpen, FolderPlus, GitBranch, GitBranchPlus, GitCommitHorizontal, GitMerge,
  History, Layers, PanelLeft, PanelRight, Redo2, ScrollText, Search, Settings, SquareTerminal, Tag, Undo2, AppWindow, FilePen, type LucideIcon,
} from "lucide-react";
import { APP_ACTIONS } from "../../lib/appActions";
import { branchesMenu, branchMenu, commitMenu, placeOf, stashesMenu, stashMenu, tagMenu } from "../../lib/menus";
import { offers } from "../../lib/offers";
import type { ShortcutId } from "../../lib/shortcuts";
import { listTools, openInTool } from "../../lib/tauri/commands";
import { useLoaded } from "../../lib/useLoaded";
import { useShortcutChord } from "../../lib/useShortcutHint";
import { checkout, currentPlace, follow } from "../../state/actions";
import { useT } from "../../state/languageStore";
import { useProfileStore } from "../../state/profileStore";
import { loadedCommit, reveal, search, useRepoStore } from "../../state/repoStore";
import { pushErrorToast } from "../../state/toastStore";
import { useActivePath, useUiStore } from "../../state/uiStore";
import type { MenuItem } from "../common/ContextMenu";

interface Entry {
  id: string;
  group: string;
  label: string;
  detail?: string;
  mark: ReactNode;
  disabled?: boolean;
  /** Its name alone is enough to be there with nothing written. */
  always?: boolean;
  run: () => unknown;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const sign = (Icon: LucideIcon) => <Icon size={16} strokeWidth={1.75} className="shrink-0 text-[var(--cf-text-muted)]" />;
const MOST = 60;

/** ⌘K: any branch, any repository, any action — everything the menus and the drags do, with its name. */
export function CommandPalette() {
  const t = useT();
  const chord = useShortcutChord();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const tools = useLoaded("tools", "", listTools).data;
  const path = useActivePath();
  const state = useRepoStore((s) => (path ? s.repos[path] : undefined));
  const repos = useProfileStore((s) => s.repos);
  const workspaces = useProfileStore((s) => s.workspaces);
  const listRef = useRef<HTMLDivElement>(null);
  const before = useRef(document.activeElement as HTMLElement | null);
  const close = () => {
    useUiStore.getState().setPalette(false);
    before.current?.focus?.();
  };
  const snapshot = state?.snapshot;

  const entries = useMemo<Entry[]>(() => {
    const acts = t("palette.actions");
    const act = (id: string, icon: LucideIcon, label: string, key: keyof typeof APP_ACTIONS, shortcut?: ShortcutId): Entry => ({ id, group: acts, label, mark: sign(icon), detail: shortcut ? (chord(shortcut) ?? undefined) : undefined, always: true, run: APP_ACTIONS[key] });
    const all: Entry[] = [
      ...(snapshot && path ? [
        act("message", FilePen, t("commit.write"), "commit", "git.message"),
        act("branch", GitBranchPlus, t("branch.new"), "branch", "git.branch"),
        act("stash", Archive, t("stash.new"), "stash", "git.stash"),
        act("fetch", CloudDownload, t("fetch.all"), "fetch", "git.fetch"),
        act("pull", ArrowDownToLine, "Pull", "pull", "git.pull"),
        act("push", ArrowUpFromLine, "Push", "push", "git.push"),
        act("tag", Tag, t("tag.new"), "tag", "git.tag"),
        act("tidy", Brush, t("tidy.menu"), "tidy"),
        act("patch", FileInput, t("patch.apply"), "patch"),
        act("paste-patch", ClipboardPaste, t("patch.paste"), "paste-patch"),
        act("undo", Undo2, t("undo.title"), "undo-git", "git.undo"),
        act("redo", Redo2, t("undo.redoTitle"), "redo-git", "git.redo"),
        act("head", GitCommitHorizontal, t("graph.goHead"), "go-head", "graph.head"),
        act("search", Search, t("search.title"), "search", "graph.search"),
        act("reflog", History, t("recovery.title"), "reflog"),
        act("window", AppWindow, t("repo.window"), "new-window"),
      ] : []),
      act("open", FolderOpen, t("open.folder"), "open", "app.open"),
      act("clone", GitBranch, t("clone.title"), "clone"),
      act("init", FolderPlus, t("open.init"), "init"),
      act("import", FolderInput, t("import.title"), "import"),
      act("activity", ScrollText, t("activity.title"), "activity"),
      act("refs", PanelLeft, t("refs.toggle"), "toggle-sidebar", "app.toggleRefs"),
      act("inspector", PanelRight, t("inspector.toggle"), "toggle-inspector", "app.toggleInspector"),
      act("theme", Contrast, t("app.theme.toggle"), "toggle-theme"),
      act("workspace", Layers, t("workspace.new"), "new-workspace"),
      act("settings", Settings, t("settings.title"), "settings", "app.settings"),
    ];
    if (snapshot && path) {
      const anchor = { x: window.innerWidth / 2 - 160, y: window.innerHeight / 4 };
      const asked = { path, snapshot, anchor, t };
      const current = currentPlace(snapshot);
      const from = (group: string, name: string, id: string, items: MenuItem[]): Entry[] =>
        items.flatMap((one) => one.children ?? [one]).map((one, i) => ({ id: `${id}-${i}`, group, label: one.label.includes(name) ? one.label : `${name}: ${one.label}`, detail: one.note, mark: sign(one.icon ?? GitCommitHorizontal), disabled: one.disabled, run: one.onClick }));
      for (const tool of tools ?? []) all.push({ id: `tool-${tool.id}`, group: acts, label: t("repo.openInTool", { tool: tool.name }), mark: sign(tool.kind === "terminal" ? SquareTerminal : CodeXml), run: () => openInTool(path, tool.id) });
      all.push(...from(acts, "Git-flow", "flow", branchesMenu(asked).slice(1)), ...from(acts, "Stash", "stashes", stashesMenu(asked).slice(1)));
      for (const branch of snapshot.branches) {
        if (!branch.is_remote) all.push({ id: `go-${branch.name}`, group: t("palette.branches"), label: branch.is_head ? branch.name : t("branch.checkout", { branch: branch.name }), mark: sign(GitBranch), run: () => (branch.is_head ? reveal(path, branch.full_ref) : checkout(path, branch.name)) });
        all.push({ id: `see-${branch.full_ref}`, group: t("palette.branches"), label: t("palette.see", { name: branch.name }), mark: sign(GitBranch), run: () => reveal(path, branch.full_ref) });
      }
      for (const tag of snapshot.tags) all.push({ id: `see-tag-${tag.name}`, group: t("refs.tags"), label: t("palette.see", { name: tag.name }), mark: sign(Tag), run: () => reveal(path, `refs/tags/${tag.name}`) });
      const { selection } = state!;
      if (selection.kind === "commit") {
        const commit = loadedCommit(state!, selection.oid);
        if (commit) all.push(...from(t("palette.commit", { oid: commit.short_id }), commit.short_id, "commit", commitMenu(asked, [commit])));
      }
      if (query.trim()) {
        for (const branch of snapshot.branches.filter((one) => !one.is_head)) all.push(...from(t("palette.branches"), branch.name, `branch-${branch.full_ref}`, branchMenu(asked, branch)));
        const head = snapshot.branches.find((one) => one.is_head);
        if (head) all.push(...from(t("palette.branches"), head.name, "branch-head", branchMenu(asked, head)));
        for (const stash of snapshot.stashes) all.push(...from(t("refs.stashes"), stash.message, `stash-${stash.oid}`, stashMenu(asked, stash)));
        for (const tag of snapshot.tags.slice(0, 200)) all.push(...from(t("refs.tags"), tag.name, `tag-${tag.name}`, tagMenu(asked, tag)));
      } else if (current) {
        // The ones a drag would offer with the branch it came from.
        const main = snapshot.branches.find((one) => !one.is_remote && !one.is_head && /^(main|master|develop)$/.test(one.name));
        if (main) all.push(...offers(snapshot, current, placeOf.branch(main)).map((offer, i): Entry => ({ id: `offer-${i}`, group: t("palette.branches"), label: t(offer.text, offer.params), mark: sign(GitMerge), detail: offer.blocked ? t(offer.blocked.text, offer.blocked.params) : undefined, disabled: !!offer.blocked, always: true, run: () => follow(path, offer) })));
      }
    }
    for (const repo of repos) all.push({ id: `repo-${repo.id}`, group: t("palette.repos"), label: repo.name, detail: workspaces.find((one) => one.id === repo.workspaceId)?.name, mark: sign(FolderGit2), run: () => {
      useProfileStore.getState().setActiveWorkspace(repo.workspaceId);
      return useUiStore.getState().openRepo(repo.path);
    } });
    for (const one of workspaces) all.push({ id: `workspace-${one.id}`, group: t("rail.workspaces"), label: one.name, mark: sign(Layers), run: () => useProfileStore.getState().setActiveWorkspace(one.id) });

    const wanted = query.trim();
    if (!wanted) return all.filter((one) => one.always);
    const words = plain(wanted).split(/\s+/);
    const seen = new Set<string>();
    const hits = all.filter((one) => {
      const label = plain(one.label);
      return words.every((word) => label.includes(word)) && !seen.has(one.label) && !!seen.add(one.label);
    });
    // What begins with what was written goes first; a group stays together.
    hits.sort((a, b) => Number(plain(b.label).startsWith(words[0])) - Number(plain(a.label).startsWith(words[0])));
    const groups = [...new Set(hits.map((one) => one.group))];
    const sorted = groups.flatMap((group) => hits.filter((one) => one.group === group)).slice(0, MOST);
    if (snapshot && path) {
      if (/^[0-9a-f]{4,40}$/i.test(wanted)) sorted.unshift({ id: "hash", group: t("palette.history"), label: t("palette.hash", { q: wanted }), mark: sign(GitCommitHorizontal), run: async () => {
        if (!(await reveal(path, wanted))) await search(path, { mode: "all", filter: { text: null, hash: wanted, path: null, author: null, since: null, until: null } });
      } });
      sorted.push({ id: "history", group: t("palette.history"), label: t("palette.inHistory", { q: wanted }), mark: sign(Search), run: () => search(path, { mode: "all", filter: { text: wanted, hash: null, path: null, author: null, since: null, until: null } }) });
    }
    return sorted;
  }, [query, t, chord, path, snapshot, state?.selection, repos, workspaces, tools]);

  const current = Math.min(at, entries.length - 1);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);
  const run = (entry: Entry | undefined) => {
    if (!entry || entry.disabled) return;
    close();
    void Promise.resolve(entry.run()).catch(pushErrorToast);
  };

  return createPortal(
    <div className="fixed inset-0 z-[9990] flex justify-center bg-black/40 px-4 pt-[12vh]" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label={t("palette.title")} className="cf-panel-in flex h-fit max-h-[64vh] w-full max-w-[620px] flex-col overflow-hidden rounded-xl border border-[var(--cf-border)] bg-[var(--cf-surface-raised)] shadow-[var(--cf-shadow-modal)]">
        <label className="flex h-12 shrink-0 items-center gap-3 px-4">
          <Search size={18} className="shrink-0 text-[var(--cf-text-muted)]" />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="cf-palette"
            aria-activedescendant={entries[current] ? `cf-palette-${entries[current].id}` : undefined}
            aria-label={t("palette.title")}
            placeholder={t("palette.title")}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setAt(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setAt((current + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % Math.max(entries.length, 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(entries[current]);
              } else if (event.key === "Escape") {
                event.stopPropagation();
                close();
              } else if (event.key === "Tab") event.preventDefault();
            }}
            className="h-full min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--cf-text-faint)]"
          />
        </label>
        <div ref={listRef} id="cf-palette" role="listbox" aria-label={t("palette.title")} className="min-h-0 overflow-y-auto border-t border-[var(--cf-border)] p-2">
          {entries.length === 0 && <p className="px-3 py-2 text-[12.5px] text-[var(--cf-text-muted)]">{t("common.noMatches")}</p>}
          {entries.map((entry, index) => (
            <div key={entry.id} role="presentation">
              {entry.group !== entries[index - 1]?.group && <p className="px-3 pb-1 pt-2 text-[12px] font-semibold text-[var(--cf-text-muted)]">{entry.group}</p>}
              <div
                id={`cf-palette-${entry.id}`}
                role="option"
                aria-selected={index === current}
                aria-disabled={entry.disabled || undefined}
                onPointerMove={() => setAt(index)}
                onClick={() => run(entry)}
                className={`flex min-h-[30px] items-center gap-3 rounded-md px-3 text-[12.5px] ${entry.disabled ? "text-[var(--cf-text-muted)]" : "cursor-pointer"} ${index === current ? "bg-[var(--cf-accent-soft)]" : ""}`}
              >
                {entry.mark}
                <span className="min-w-0 truncate">{entry.label}</span>
                {entry.detail && <span className="ml-auto min-w-0 max-w-[55%] truncate pl-3 text-[11px] text-[var(--cf-text-muted)]">{entry.detail}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
