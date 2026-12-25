import { create } from "zustand";
import { errorCode } from "../lib/errors";
import * as git from "../lib/tauri/commands";
import { onActivity } from "../lib/tauri/events";
import type { ActivityEntry } from "../types/domain";

const KEPT = 300;

/** It waits for a person to resolve something: that is not a failure. */
export const stopped = (entry: ActivityEntry): boolean => entry.status === "failed" && errorCode(entry.error).code === "operation_conflicts";

interface ActivityState {
  /** The newest first. */
  entries: ActivityEntry[];
  /** Failures nobody has looked at. */
  unseen: number;
  start: () => Promise<void>;
  seen: () => void;
  clear: () => Promise<void>;
}

export const useActivityStore = create<ActivityState>((set) => ({
  entries: [],
  unseen: 0,
  start: async () => {
    await onActivity((entry) =>
      set((s) => {
        const known = s.entries.findIndex((one) => one.id === entry.id);
        const entries = known >= 0 ? s.entries.with(known, entry) : [entry, ...s.entries].slice(0, KEPT);
        return { entries, unseen: s.unseen + (entry.status === "failed" && !stopped(entry) ? 1 : 0) };
      }),
    );
    const before = await git.listActivity();
    set((s) => ({ entries: [...s.entries, ...before.filter((one) => !s.entries.some((e) => e.id === one.id))].sort((a, b) => b.id - a.id) }));
  },
  seen: () => set({ unseen: 0 }),
  clear: async () => {
    await git.clearActivity();
    set({ entries: [], unseen: 0 });
  },
}));
