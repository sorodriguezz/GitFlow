import { create } from "zustand";
import { getSetting, readJson, useProfileStore, type SettingKey } from "./profileStore";

export const LAYOUT_DEFAULTS = { refs: 250, inspector: 350, activity: 200 };
export type LayoutKey = keyof typeof LAYOUT_DEFAULTS;

/** Under this the inspector lies over the graph and is called when wanted: three columns leave no room. */
export const NARROW = 1180;

export type Column = "graph" | "refs" | "author" | "date" | "hash";
export const COLUMN_DEFAULTS: Record<Column, number> = { graph: 116, refs: 158, author: 118, date: 92, hash: 66 };

interface LayoutState {
  sizes: Record<LayoutKey, number>;
  collapsedPanels: LayoutKey[];
  columns: Record<Column, number>;
  hiddenColumns: Column[];
  init: (window: string) => void;
  /** Live update while dragging — no write. */
  setSize: (key: LayoutKey, value: number) => void;
  commitSize: (key: LayoutKey, value: number) => void;
  setPanelCollapsed: (key: LayoutKey, collapsed: boolean) => void;
  setColumn: (key: Column, value: number) => void;
  toggleColumn: (key: Column) => void;
  persist: () => void;
}

/** Each window has its own proportions: a repository opened apart is another shape of window. */
let place: SettingKey = "layout";

const numbers = <K extends string>(stored: unknown, defaults: Record<K, number>): Record<K, number> => {
  const out = { ...defaults };
  for (const key of Object.keys(defaults) as K[]) {
    const value = (stored as Record<string, unknown> | undefined)?.[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) out[key] = value;
  }
  return out;
};

export const useLayoutStore = create<LayoutState>((set, get) => ({
  sizes: { ...LAYOUT_DEFAULTS },
  collapsedPanels: [],
  columns: { ...COLUMN_DEFAULTS },
  hiddenColumns: [],

  init: (window) => {
    if (window !== "main") place = "layout:repo" as SettingKey;
    const stored = readJson<Record<string, unknown>>(getSetting(place) ?? undefined, {});
    const listed = <T extends string>(value: unknown, known: Record<T, number>) => (Array.isArray(value) ? value.filter((one): one is T => one in known) : []);
    set({
      sizes: numbers(stored.sizes, LAYOUT_DEFAULTS),
      columns: numbers(stored.columns, COLUMN_DEFAULTS),
      collapsedPanels: listed<LayoutKey>(stored.collapsedPanels, LAYOUT_DEFAULTS),
      hiddenColumns: listed<Column>(stored.hiddenColumns, COLUMN_DEFAULTS),
    });
  },

  setSize: (key, value) => set((s) => ({ sizes: { ...s.sizes, [key]: value } })),
  commitSize: (key, value) => {
    set((s) => ({ sizes: { ...s.sizes, [key]: Math.round(value) } }));
    get().persist();
  },
  setPanelCollapsed: (key, collapsed) => {
    set((s) => ({ collapsedPanels: collapsed ? [...new Set([...s.collapsedPanels, key])] : s.collapsedPanels.filter((k) => k !== key) }));
    get().persist();
  },
  setColumn: (key, value) => set((s) => ({ columns: { ...s.columns, [key]: value } })),
  toggleColumn: (key) => {
    set((s) => ({ hiddenColumns: s.hiddenColumns.includes(key) ? s.hiddenColumns.filter((k) => k !== key) : [...s.hiddenColumns, key] }));
    get().persist();
  },
  persist: () => {
    const { sizes, collapsedPanels, columns, hiddenColumns } = get();
    void useProfileStore.getState().setSetting(place, JSON.stringify({ sizes, collapsedPanels, columns, hiddenColumns })).catch(() => {});
  },
}));
