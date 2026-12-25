import { create } from "zustand";
import { errorCode } from "../lib/errors";
import * as git from "../lib/tauri/commands";
import { baseName } from "../lib/names";
import { chooseAction, confirmAction } from "./confirmStore";
import { translate as t } from "./languageStore";
import { NARROW, useLayoutStore } from "./layoutStore";
import { getSetting, readJson, useProfileStore } from "./profileStore";
import { close, open, refresh, repoState } from "./repoStore";
import { pushErrorToast } from "./toastStore";

export type SettingsSection = "general" | "identity" | "git" | "branches" | "network" | "recovery" | "shortcuts" | "about";
/** What takes the whole body: with no repository on screen, or to bring one. */
export type Page = "home" | "clone" | "import";

interface Tabs {
  open: string[];
  active: string | null;
}

interface UiState {
  /** The open repositories of each workspace. A worktree is a tab of its own: it has its own files and HEAD. */
  tabs: Record<string, Tabs>;
  page: Page | null;
  settings: SettingsSection | null;
  palette: boolean;
  activity: boolean;
  /** The inspector, in a window too narrow for it to have a column. */
  inspector: boolean;
  /** This window shows one repository and keeps no tabs. */
  single: string | null;
  start: (single: string | null) => Promise<void>;
  openRepo: (path: string) => Promise<boolean>;
  activate: (path: string) => void;
  closeTab: (path: string) => void;
  /** Those closed in each workspace, the last one at the end. */
  closed: Record<string, string[]>;
  reopenTab: () => Promise<void>;
  moveTab: (path: string, to: number) => void;
  setPage: (page: Page | null) => void;
  setPalette: (open: boolean) => void;
  setActivity: (open: boolean) => void;
  showInspector: (open: boolean) => void;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
}

const NONE: Tabs = { open: [], active: null };
const workspace = () => useProfileStore.getState().activeWorkspaceId ?? "";

export const useUiStore = create<UiState>((set, get) => {
  const change = (id: string, tabs: Tabs) => {
    set((s) => ({ tabs: { ...s.tabs, [id]: tabs } }));
    if (!get().single) void useProfileStore.getState().setSetting("tabs", JSON.stringify(get().tabs)).catch(() => {});
  };
  /** Reads what the tab on show was not told while it was behind another. */
  const wake = (path: string | null) => {
    if (!path) return;
    const known = repoState(path);
    if (!known || known.state === "failed") void open(path);
    else if (known.behind) void refresh(path).catch(() => {});
  };
  return {
    tabs: {},
    page: null,
    settings: null,
    palette: false,
    activity: false,
    inspector: false,
    single: null,
    closed: {},

    start: async (single) => {
      if (single) {
        set({ single, tabs: { [workspace()]: { open: [single], active: single } } });
        return open(single);
      }
      const stored = readJson<Record<string, Tabs>>(getSetting("tabs") ?? undefined, {});
      const tabs: Record<string, Tabs> = {};
      for (const { id } of useProfileStore.getState().workspaces) {
        const of = stored[id];
        const list = Array.isArray(of?.open) ? of.open.filter((one) => typeof one === "string") : [];
        if (list.length) tabs[id] = { open: list, active: list.includes(of.active ?? "") ? of.active : list[0] };
      }
      set({ tabs });
      useProfileStore.subscribe((now, before) => {
        if (now.activeWorkspaceId !== before.activeWorkspaceId) wake(get().tabs[workspace()]?.active ?? null);
      });
      wake(tabs[workspace()]?.active ?? null);
    },

    openRepo: async (path) => {
      let opened;
      try {
        opened = await git.openRepo(path);
      } catch (error) {
        const { code, rest } = errorCode(error);
        if (code === "not_a_repo" && rest) {
          const go = await chooseAction({ message: t("open.inside", { path, root: rest }), choices: [{ id: "root", label: t("open.root"), variant: "primary" }] });
          return go ? get().openRepo(rest) : false;
        }
        if (code === "not_a_repo") {
          if (!(await confirmAction(t("open.notRepo", { path }), t("open.initHere"), false))) return false;
          try {
            return await get().openRepo(await git.initRepository(path));
          } catch (failure) {
            pushErrorToast(failure);
            return false;
          }
        }
        pushErrorToast(error);
        return false;
      }
      const id = workspace();
      if (!opened.worktree) await useProfileStore.getState().addRepo(opened.path).catch(pushErrorToast);
      const tabs = get().tabs[id] ?? NONE;
      change(id, { open: tabs.open.includes(opened.path) ? tabs.open : [...tabs.open, opened.path], active: opened.path });
      set({ page: null });
      wake(opened.path);
      return true;
    },

    activate: (path) => {
      const tabs = get().tabs[workspace()];
      if (!tabs?.open.includes(path)) return;
      set({ page: null });
      if (tabs.active !== path) change(workspace(), { ...tabs, active: path });
      wake(path);
    },

    closeTab: (path) => {
      const id = workspace();
      const tabs = get().tabs[id];
      if (!tabs || get().single) return;
      const at = tabs.open.indexOf(path);
      const left = tabs.open.filter((one) => one !== path);
      const active = tabs.active === path ? (left[Math.min(at, left.length - 1)] ?? null) : tabs.active;
      change(id, { open: left, active });
      set((s) => ({ closed: { ...s.closed, [id]: [...(s.closed[id] ?? []).filter((one) => one !== path), path].slice(-20) } }));
      // Another workspace may have it open too.
      if (!Object.values(get().tabs).some((of) => of.open.includes(path))) close(path);
      wake(active);
    },

    reopenTab: async () => {
      const id = workspace();
      const last = (get().closed[id] ?? []).findLast((one) => !get().tabs[id]?.open.includes(one));
      if (!last) return;
      set((s) => ({ closed: { ...s.closed, [id]: s.closed[id].filter((one) => one !== last) } }));
      await get().openRepo(last);
    },

    moveTab: (path, to) => {
      const tabs = get().tabs[workspace()];
      if (!tabs) return;
      const rest = tabs.open.filter((one) => one !== path);
      rest.splice(to, 0, path);
      change(workspace(), { ...tabs, open: rest });
    },

    setPage: (page) => set({ page }),
    setPalette: (palette) => set({ palette }),
    setActivity: (activity) => set({ activity }),
    showInspector: (inspector) => {
      if (window.innerWidth < NARROW) set({ inspector });
      else useLayoutStore.getState().setPanelCollapsed("inspector", !inspector);
    },
    openSettings: (section = "general") => set({ settings: section }),
    closeSettings: () => set({ settings: null }),
  };
});

/** The repository on show, if any. */
export const activePath = (): string | null => useUiStore.getState().tabs[workspace()]?.active ?? null;

export function useActivePath(): string | null {
  const id = useProfileStore((s) => s.activeWorkspaceId);
  return useUiStore((s) => s.tabs[id ?? ""]?.active ?? null);
}

/** How a repository is called: the name it was given, or its folder's. */
export function nameOf(path: string): string {
  return useProfileStore.getState().repos.find((one) => one.path === path)?.name ?? baseName(path);
}
