import type { PlanCommit, RebaseStep } from "../types/domain";

export const ACTIONS = ["pick", "reword", "squash", "fixup", "drop"] as const;
export type RebaseAction = (typeof ACTIONS)[number];

export interface PlanRow {
  commit: PlanCommit;
  action: RebaseAction;
  message: string;
  /** Where it was, from one. */
  was: number;
}

export const toRows = (commits: PlanCommit[]): PlanRow[] => commits.map((commit, i) => ({ commit, action: "pick", message: commit.message.trimEnd(), was: i + 1 }));

export function move(rows: PlanRow[], from: number, to: number): PlanRow[] {
  if (to < 0 || to >= rows.length || from === to) return rows;
  const next = [...rows];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** What the plan would leave, and what stops it. */
export function outcome(rows: PlanRow[]): { kept: number; joined: number; dropped: number; moved: number; changed: boolean; wrong: "first" | "all" | null } {
  const alive = rows.filter((one) => one.action !== "drop");
  const joins = (one: PlanRow) => one.action === "squash" || one.action === "fixup";
  const joined = alive.filter(joins).length;
  const order = rows.map((one) => one.was);
  const moved = order.filter((was, i) => was !== i + 1).length;
  return {
    kept: alive.length - joined, joined, dropped: rows.length - alive.length, moved,
    changed: moved > 0 || rows.some((one) => one.action !== "pick"),
    wrong: alive.length === 0 ? "all" : joins(alive[0]) ? "first" : null,
  };
}

/** A commit keeps its identity until the first that changes: from there on, all are others. */
export const firstTouched = (rows: PlanRow[]): number => rows.findIndex((one, i) => one.was !== i + 1 || one.action !== "pick");

export const toSteps = (rows: PlanRow[]): RebaseStep[] =>
  rows.map((one) => ({
    action: one.action, oid: one.commit.id,
    message: one.action === "reword" || (one.action === "squash" && one.message.trim() !== one.commit.message.trim()) ? one.message : null,
  }));
