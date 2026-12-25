import { create } from "zustand";
import type { CommitInfo } from "../types/domain";

export interface PlanStep {
  text: string;
  detail?: string;
}

export interface PlanNote {
  tone: "info" | "warn" | "bad";
  text: string;
}

/** What the person has chosen in the dialog so far. */
export interface PlanAnswers {
  mode: string;
  stash: boolean;
  /** Take along the branches inside. */
  carry: boolean;
  /** Ticked what it asks to have read. */
  read: boolean;
  /** Which parent of a merge. */
  parent: number;
}

export interface PlanView {
  steps: PlanStep[];
  notes?: PlanNote[];
  /** Commits this is about, under a line that says what they are. */
  lists?: { label: string; commits: CommitInfo[] }[];
  /** Plain lines, such as paths. */
  items?: { label: string; lines: { text: string; note?: string }[] }[];
  /** A box, ticked, for the branches that would go along. */
  carry?: { label: string; hint: string };
  /** Has to be ticked before going on. */
  mustRead?: string;
  /** Why it cannot go on as it is. */
  blocked?: string | null;
}

export interface Plan {
  title: string;
  /** Names the action: «Rebasar feature/pagos». */
  confirmLabel: string;
  danger?: boolean;
  modes?: { value: string; label: string; hint: string }[];
  mode?: string;
  parents?: { n: number; label: string }[];
  /** Said beside the box that offers to put the uncommitted work in a stash first; without it, no box. */
  stash?: string;
  /** Another way in: the interactive plan of a rebase, comparing before deciding. */
  other?: { label: string; run: (answers: PlanAnswers) => void };
  view: (answers: PlanAnswers) => PlanView;
  run: (answers: PlanAnswers) => Promise<unknown>;
}

interface PlanState {
  plan: Plan | null;
  show: (plan: Plan) => void;
  close: () => void;
}

/** The change about to be made, with its steps, waiting for a yes. Nothing is written before it. */
export const usePlanStore = create<PlanState>((set) => ({
  plan: null,
  show: (plan) => set({ plan }),
  close: () => set({ plan: null }),
}));

export const showPlan = (plan: Plan) => usePlanStore.getState().show(plan);
