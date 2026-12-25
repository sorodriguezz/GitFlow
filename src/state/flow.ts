import * as git from "../lib/tauri/commands";
import type { Flow, Snapshot } from "../types/domain";
import { blocked, branchName, bringParked, complain, doing, here, park, parkStep, snapshotOf, stashNote, tracked } from "./actions";
import { translate as t } from "./languageStore";
import { showPlan, type PlanStep } from "./planStore";
import { ask, type Anchor } from "./promptStore";
import { pushSuccessToast } from "./toastStore";

/** Git-flow over the merges, branches and tags there already are: nothing here is a new kind of change. */

export type FlowKind = "feature" | "release" | "hotfix";
export const KINDS: readonly FlowKind[] = ["feature", "release", "hotfix"];

export const kindOf = (flow: Flow | null, name: string): FlowKind | null => (flow && KINDS.find((kind) => flow[kind] && name.startsWith(flow[kind]) && name.length > flow[kind].length)) || null;
const local = (snapshot: Snapshot, name: string) => snapshot.branches.find((one) => !one.is_remote && one.name === name) ?? null;

export async function setUpFlow(path: string, anchor: Anchor): Promise<void> {
  const snapshot = snapshotOf(path);
  if (!snapshot) return;
  const names = snapshot.branches.filter((one) => !one.is_remote).map((one) => one.name);
  const { flow } = snapshot;
  const prefix = (value: string) => branchName(`${value}x`);
  const answer = await ask({
    anchor, title: t("flow.setUpTitle"), confirmLabel: t("common.save"),
    fields: [
      { id: "main", label: t("flow.main"), options: names, initial: flow?.main ?? names.find((one) => /^(main|master)$/.test(one)) ?? here(snapshot), check: (value) => (names.includes(value) ? null : t("error.no_branch", { it: value })) },
      { id: "develop", label: t("flow.develop"), options: names, initial: flow?.develop ?? "develop", check: branchName },
      { id: "feature", label: t("flow.featurePrefix"), initial: flow?.feature ?? "feature/", check: prefix },
      { id: "release", label: t("flow.releasePrefix"), initial: flow?.release ?? "release/", check: prefix },
      { id: "hotfix", label: t("flow.hotfixPrefix"), initial: flow?.hotfix ?? "hotfix/", check: prefix },
      { id: "versionTag", label: t("flow.tagPrefix"), initial: flow?.versionTag ?? "", optional: true, check: prefix },
    ],
  });
  if (!answer) return;
  const next = answer.values as unknown as Flow;
  if (await doing(path, "branch", () => git.setUpFlow(path, next))) pushSuccessToast(t("flow.ready", { main: next.main, develop: next.develop }));
}

export async function startFlow(path: string, kind: FlowKind, anchor: Anchor): Promise<void> {
  const snapshot = snapshotOf(path);
  const flow = snapshot?.flow;
  if (!snapshot || !flow) return setUpFlow(path, anchor);
  const from = kind === "hotfix" ? flow.main : flow.develop;
  if (!local(snapshot, from)) return void blocked("flow.missing", { branch: from });
  const answer = await ask({
    anchor, title: t("flow.startFrom", { prefix: flow[kind], from }), confirmLabel: t("common.create"),
    fields: [{ id: "name", label: t(`flow.name.${kind}`), check: (name) => branchName(flow[kind] + name) ?? (local(snapshot, flow[kind] + name) ? t("branch.exists") : null) }],
  });
  if (!answer) return;
  await doing(path, "branch", () => git.createBranch(path, flow[kind] + answer.values.name, `refs/heads/${from}`, true));
}

/** Joins it where it belongs, puts the tag of a version and deletes it. What is already done is not done again. */
export async function finishFlow(path: string, name: string): Promise<void> {
  const snapshot = snapshotOf(path);
  const flow = snapshot?.flow ?? null;
  const kind = kindOf(flow, name);
  if (!snapshot || !flow || !kind) return;
  if (snapshot.operation.kind) return void blocked("why.operation");
  const targets = kind === "feature" ? [flow.develop] : [flow.main, flow.develop];
  for (const one of targets) {
    const branch = local(snapshot, one);
    if (!branch) return void blocked("flow.missing", { branch: one });
    if (branch.is_locked) return void blocked(branch.lock_source === "rule" ? "why.rule" : "why.locked", { branch: one });
    if (branch.worktree && !branch.is_head) return void blocked("why.worktree", { branch: one, path: branch.worktree });
  }
  const full = `refs/heads/${name}`;
  const tag = kind === "feature" ? null : flow.versionTag + name.slice(flow[kind].length);
  const tagged = tag !== null && snapshot.tags.some((one) => one.name === tag);
  let left: Set<string>;
  const seen = [];
  try {
    const relations = await Promise.all(targets.map((into) => git.compareRefs(path, `refs/heads/${into}`, full)));
    left = new Set(targets.filter((_, i) => relations[i].toCount > 0));
    for (const into of left) {
      const forecast = await git.forecastConflicts(path, `refs/heads/${into}`, [full], "merge");
      if (forecast.state === "conflicts") seen.push(...forecast.files);
    }
  } catch (error) {
    return complain(path, error);
  }
  const files = [...new Set(seen)];
  const join = (into: string): PlanStep => ({ text: t("flow.join", { branch: name, into }), detail: left.has(into) ? undefined : t("flow.joined", { into }) });
  showPlan({
    title: t("flow.finishTitle", { branch: name }), confirmLabel: t("flow.finishGo", { branch: name }),
    mode: "delete",
    modes: [
      { value: "delete", label: t("flow.deleteBranch"), hint: t("flow.deleteBranchHint") },
      { value: "keep", label: t("flow.keepBranch"), hint: t("flow.keepBranchHint") },
    ],
    stash: stashNote(path, t("merge.stashWhy")),
    view: ({ mode, stash }) => ({
      steps: [
        ...parkStep(stash),
        join(targets[0]),
        ...(tag ? [{ text: t("flow.tag", { tag, main: flow.main }), detail: tagged ? t("flow.tagThere") : undefined }] : []),
        ...targets.slice(1).map(join),
        ...(mode === "delete" ? [{ text: t("flow.delete", { branch: name }) }] : []),
        ...(stash ? [{ text: t("edit.giveBack") }] : []),
      ],
      notes: [
        files.length ? { tone: "warn", text: `${t("forecast.conflicts", { n: files.length })}. ${t("flow.again")}` } : { tone: "info", text: t("forecast.clean") },
        { tone: "info", text: t("flow.notPushed") },
      ],
      items: files.length ? [{ label: t("forecast.files"), lines: files.map((text) => ({ text })) }] : [],
      blocked: tracked(snapshotOf(path)) && !stash ? t("rebase.dirty") : null,
    }),
    run: async ({ mode, stash }) => {
      const done = await doing(path, "merge", async () => {
        if (stash) await park(path, t("stash.before", { op: t("flow.finishTitle", { branch: name }) }));
        for (const into of targets) {
          if (left.has(into)) {
            await git.checkoutLocalBranch(path, into);
            const outcome = await git.mergeBranch(path, full, "no_ff");
            if (outcome.status === "conflicts") throw new Error("OPERATION_CONFLICTS: ");
          }
          if (tag && !tagged && into === flow.main) await git.createTag(path, tag, (await git.compareRefs(path, `refs/heads/${into}`, `refs/heads/${into}`)).toOid, tag);
        }
        if (mode === "delete") {
          if ((await git.getRepoStatus(path)).current_branch === name) await git.checkoutLocalBranch(path, flow.develop);
          await git.deleteBranch(path, name, false);
        }
      });
      if (!done) return;
      if (stash) await bringParked(path);
      pushSuccessToast(t("flow.finished", { branch: name }));
    },
  });
}
