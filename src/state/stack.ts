import * as git from "../lib/tauri/commands";
import type { BranchInfo, Follower, Snapshot } from "../types/domain";
import { blocked, checkout, complain, doing, openRebase, snapshotOf } from "./actions";
import { translate as t } from "./languageStore";
import { showPlan, type PlanNote } from "./planStore";
import { pushSuccessToast } from "./toastStore";

/** Branches one over another. Those inside what a rebase writes again go along with it; those over it are
 *  left on the old commits, and are put back on the new ones here. */

/** The other branches on commits that are about to be written again: the ones that can go along, and the
 *  ones that stay. One at the very tip stays without a word: it is there to remember how this was. */
export function inside(snapshot: Snapshot | null, commits: { id: string }[], branch: string): { go: BranchInfo[]; stay: BranchInfo[] } {
  const own = snapshot?.branches.find((one) => !one.is_remote && one.name === branch);
  const ids = new Set(commits.map((one) => one.id));
  const all = snapshot?.branches.filter((one) => !one.is_remote && !one.is_head && one.name !== branch && one.target && one.target !== own?.target && ids.has(one.target)) ?? [];
  const can = (one: BranchInfo) => !!snapshot?.carries && !one.is_locked && !one.worktree;
  return { go: all.filter(can), stay: all.filter((one) => !can(one)) };
}

export const named = (branches: { name: string }[]) => branches.map((one) => one.name).join(", ");

/** What a plan asks about them, and says of the ones that cannot. */
export function carrying({ go, stay }: ReturnType<typeof inside>): { ask?: { label: string; hint: string }; notes: PlanNote[] } {
  const published = go.filter((one) => one.upstream && !one.upstream_gone);
  return {
    ask: go.length ? { label: t("stack.carry", { n: go.length, names: named(go) }), hint: t("stack.carryHint", { n: go.length }) } : undefined,
    notes: [
      ...(published.length ? [{ tone: "warn" as const, text: t("stack.published", { n: published.length, names: named(published) }) }] : []),
      ...(stay.length ? [{ tone: "info" as const, text: t("stack.stay", { n: stay.length, names: named(stay) }) }] : []),
    ],
  };
}

const free = (one: Follower) => !one.kept && one.left.length === 0;

/** Says that it went well; and, when that left other branches over what there was before, offers to bring them. */
export async function rewritten(path: string, message: string, branch: string): Promise<void> {
  const left = (await git.branchesAbove(path, branch).catch(() => [])).filter(free);
  if (left.length === 0) return pushSuccessToast(message);
  pushSuccessToast(`${message}. ${t("stack.left", { n: left.length, names: named(left) })}`, { label: t("stack.bring", { n: left.length }), run: () => void planAbove(path, branch) });
}

/** The branches that were over another one before it was written again, on what it is now. */
export async function planAbove(path: string, branch: string): Promise<void> {
  const tip = snapshotOf(path)?.branches.find((one) => !one.is_remote && one.name === branch)?.target;
  if (!tip) return;
  let seen;
  try {
    const found = await git.branchesAbove(path, branch);
    seen = await Promise.all(found.map(async (one) => ({ ...one, files: one.kept ? [] : (await git.forecastConflicts(path, one.onto, one.commits.map((c) => c.id), "pick")).files })));
  } catch (error) {
    return complain(path, error);
  }
  if (seen.length === 0) return void blocked("stack.none", { branch });
  const go = seen.filter((one) => !one.kept && one.files.length === 0);
  const stay = seen.filter((one) => !go.includes(one));
  const why = (one: (typeof seen)[number]) => (one.kept ? t(`stack.kept.${one.kept}`) : t("stack.conflict", { files: one.files.join(", ") }));
  const stuck = stay.find((one) => !one.kept);
  const lost = go.filter((one) => one.left.length > 0);
  const published = go.filter((one) => one.published);
  const n = go.length;
  showPlan({
    title: t("stack.title", { branch }),
    confirmLabel: n ? t("stack.bring", { n }) : t("stack.bringAll"),
    other: stuck ? { label: t("stack.byHand", { name: stuck.name }), run: () => void checkout(path, stuck.name).then((there) => there && openRebase(path, stuck.base, stuck.onto)) } : undefined,
    view: () => ({
      steps: go.map((one) => ({ text: t("stack.step", { name: one.name, onto: one.ontoSummary || one.onto.slice(0, 7), n: one.commits.length }), detail: one.commits.map((c) => c.summary).slice(-3).join(" · ") })),
      notes: [
        { tone: "info", text: t("stack.backup", { n }) },
        ...(published.length ? [{ tone: "warn" as const, text: t("stack.published", { n: published.length, names: named(published) }) }] : []),
        ...lost.map((one): PlanNote => ({ tone: "warn", text: t("stack.lost", { name: one.name, branch, n: one.left.length }) })),
      ],
      lists: lost.map((one) => ({ label: t("stack.lostOf", { name: one.name }), commits: one.left })),
      items: [{ label: t("stack.staying"), lines: stay.map((one) => ({ text: one.name, note: why(one) })) }],
      blocked: n === 0 ? stay.map((one) => `${one.name}: ${why(one)}`).join("\n") : null,
    }),
    run: async () => {
      let moves: Awaited<ReturnType<typeof git.restack>> = [];
      const done = await doing(path, "restack", async () => {
        moves = await git.restack(path, branch, tip, go.map((one) => ({ name: one.name, from: one.oid, to: one.onto })));
      });
      if (done) pushSuccessToast(t("stack.done", { n, names: named(go), branch }), { label: t("common.undo"), run: () => void doing(path, "restack", () => git.unstack(path, moves.map((one) => ({ name: one.name, from: one.to, to: one.from })))) });
    },
  });
}
