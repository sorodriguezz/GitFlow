import { create } from "zustand";
import * as git from "../lib/tauri/commands";
import type { Repo, Workspace } from "../types/domain";

/** The settings this app writes, by name. They are kept as text. */
export type SettingKey =
  | "language" | "theme" | "accent" | "active_workspace" | "tabs" | "layout" | "columns" | "diff" | "autofetch"
  | "git_path" | "discard_copy" | "welcomed" | "updates_auto";

/** What a new workspace is painted with, in turn. */
export const COLORS = ["#2dd4bf", "#60a5fa", "#f472b6", "#fbbf24", "#a78bfa", "#34d399", "#fb7185", "#38bdf8"];

interface ProfileState {
  settings: Record<string, string>;
  workspaces: Workspace[];
  repos: Repo[];
  lockRules: string[];
  activeWorkspaceId: string | null;
  load: () => Promise<void>;
  setSetting: (key: SettingKey, value: string | null) => Promise<void>;
  setActiveWorkspace: (id: string) => void;
  createWorkspace: (name: string) => Promise<Workspace>;
  /** Paths of the repositories whose identity could not be written, if any. */
  updateWorkspace: (workspace: Workspace) => Promise<string[]>;
  deleteWorkspace: (id: string) => Promise<void>;
  addRepo: (path: string, name?: string | null, workspaceId?: string) => Promise<Repo>;
  updateRepo: (repo: Repo) => Promise<void>;
  forgetRepo: (id: string) => Promise<void>;
  reorder: (table: "workspaces" | "repos", ids: string[]) => Promise<void>;
  setLockRules: (rules: string[]) => Promise<void>;
}

/** A setting written as JSON, or `fallback` when it is not there or cannot be read. */
export function readJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const sorted = <T extends { id: string }>(items: T[], ids: string[]) =>
  [...items].sort((a, b) => {
    const [x, y] = [ids.indexOf(a.id), ids.indexOf(b.id)];
    return x < 0 || y < 0 ? 0 : x - y;
  });

export const useProfileStore = create<ProfileState>((set, get) => ({
  settings: {},
  workspaces: [],
  repos: [],
  lockRules: [],
  activeWorkspaceId: null,

  load: async () => {
    const { settings, workspaces, repos, lockRules } = await git.loadProfile();
    set((s) => {
      const wanted = s.activeWorkspaceId ?? settings.active_workspace;
      const active = workspaces.find((one) => one.id === wanted) ?? workspaces[0];
      return { settings, workspaces, repos, lockRules, activeWorkspaceId: active?.id ?? null };
    });
  },

  setSetting: async (key, value) => {
    set((s) => {
      const settings = { ...s.settings };
      if (value === null) delete settings[key];
      else settings[key] = value;
      return { settings };
    });
    await git.setSetting(key, value);
  },

  setActiveWorkspace: (id) => {
    if (get().activeWorkspaceId === id || !get().workspaces.some((one) => one.id === id)) return;
    set({ activeWorkspaceId: id });
    void get().setSetting("active_workspace", id).catch(() => {});
  },

  createWorkspace: async (name) => {
    const made = await git.createWorkspace(name, COLORS[get().workspaces.length % COLORS.length]);
    set((s) => ({ workspaces: [...s.workspaces, made] }));
    get().setActiveWorkspace(made.id);
    return made;
  },

  updateWorkspace: async (workspace) => {
    const failed = await git.updateWorkspace(workspace);
    set((s) => ({ workspaces: s.workspaces.map((one) => (one.id === workspace.id ? workspace : one)) }));
    return failed;
  },

  deleteWorkspace: async (id) => {
    const rest = get().workspaces.filter((one) => one.id !== id);
    if (rest.length === 0) throw new Error("LAST_WORKSPACE: ");
    if (get().activeWorkspaceId === id) get().setActiveWorkspace(rest[0].id);
    await git.deleteWorkspace(id);
    await get().load();
  },

  addRepo: async (path, name = null, workspaceId = get().activeWorkspaceId ?? "") => {
    const repo = await git.addRepo(workspaceId, path, name);
    set((s) => ({ repos: s.repos.some((one) => one.id === repo.id) ? s.repos.map((one) => (one.id === repo.id ? repo : one)) : [...s.repos, repo] }));
    return repo;
  },

  updateRepo: async (repo) => {
    await git.updateRepo(repo);
    set((s) => ({ repos: s.repos.map((one) => (one.id === repo.id ? repo : one)) }));
  },

  forgetRepo: async (id) => {
    await git.forgetRepo(id);
    set((s) => ({ repos: s.repos.filter((one) => one.id !== id) }));
  },

  reorder: async (table, ids) => {
    set((s) => (table === "workspaces" ? { workspaces: sorted(s.workspaces, ids) } : { repos: sorted(s.repos, ids) }));
    await git.reorder(table, ids);
  },

  setLockRules: async (rules) => set({ lockRules: await git.setLockRules(rules) }),
}));

/** For the stores that keep one setting each. */
export const getSetting = (key: SettingKey): string | null => useProfileStore.getState().settings[key] ?? null;
export const setSetting = (key: SettingKey, value: string | null) => useProfileStore.getState().setSetting(key, value);
