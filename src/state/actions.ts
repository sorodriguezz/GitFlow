import { copyText } from "../lib/clipboard";
import { errorCode } from "../lib/errors";
import { branchOf, revOf, whyNot, type Offer, type Place } from "../lib/offers";
import { currentPlatform } from "../lib/platform";
import { baseName } from "../lib/names";
import * as git from "../lib/tauri/commands";
import type { BranchInfo, CommitInfo, Joining, MergeMode, PullMode, RemoteInfo, SequencerAction, Snapshot, StashAction, StashInfo, StashPart, WorktreeInfo } from "../types/domain";
import { chooseAction, confirmAction } from "./confirmStore";
import { translate as t } from "./languageStore";
import { showPlan, type PlanNote, type PlanStep } from "./planStore";
import { getSetting } from "./profileStore";
import { ask, askName, type Anchor } from "./promptStore";
import { patch, repoState, reveal, run, setPrefs, settled } from "./repoStore";
import { pushErrorToast, pushInfoToast, pushSuccessToast, pushWarningToast } from "./toastStore";
import { carrying, inside, named, rewritten } from "./stack";
import { useUiStore } from "./uiStore";

/** What each thing the app does is, from asking to the last word about it. Every menu, drag, key and
 *  button ends here, so the same thing asked in three ways is one thing. */

export const snapshotOf = (path: string): Snapshot | null => repoState(path)?.snapshot ?? null;
export const isDirty = (snapshot: Snapshot | null): boolean =>
  !!snapshot && snapshot.status.staged.length + snapshot.status.unstaged.length + snapshot.status.untracked.length + snapshot.status.conflicted.length > 0;
export const tracked = (snapshot: Snapshot | null) => !!snapshot && snapshot.status.staged.length + snapshot.status.unstaged.length > 0;
export const here = (snapshot: Snapshot | null) => snapshot?.status.current_branch ?? "HEAD";
const short = (oid: string) => oid.slice(0, 7);
export const keepsCopy = () => getSetting("discard_copy") !== "never";

// ---- when it does not work

export function complain(path: string, error: unknown, code = errorCode(error).code): void {
  switch (code) {
    case "cancelled":
      return;
    case "untrusted":
      return void trust(path);
    case "operation_conflicts":
      // What is left to do is in the uncommitted work, and there it goes.
      patch(path, { selection: { kind: "working" }, picked: [] });
      return pushWarningToast(t("done.conflicts"));
    case "identity_missing":
      pushErrorToast(error, { label: t("identity.set"), run: () => useUiStore.getState().openSettings("identity") });
      return;
    case "push_rejected":
      pushErrorToast(error, { label: t("push.review"), run: () => void reviewPush(path) });
      return;
    case "push_unverified":
      pushErrorToast(error, { label: t("push.verify"), run: () => void verifyPush(path) });
      return;
    case "stale_lease":
      pushErrorToast(error, { label: t("push.compareAgain"), run: () => void fetchAll(path).then(() => planForce(path)) });
      return;
    case "auth_required":
      // Asking for it is the terminal's: what git learns there is what it uses here.
      return pushErrorToast(error, { label: t("error.copyCommand"), run: () => void copyText(`git -C ${quoted(path)} fetch`) });
    default:
      return pushErrorToast(error);
  }
}

/** As a terminal takes it, whatever is in the name. */
const quoted = (path: string) => (currentPlatform() === "windows" ? `"${path}"` : `'${path.replaceAll("'", "'\\''")}'`);

export const doing = (path: string, op: string, change: () => Promise<unknown>, take?: (code: string | null, error: unknown) => boolean) =>
  run(path, op, change, (error, code) => {
    if (!take?.(code, error)) complain(path, error, code);
  });

export async function trust(path: string): Promise<boolean> {
  const opened = repoState(path)?.opened;
  if (!(await confirmAction(t("trust.ask", { path: opened?.mainPath ?? path }), t("trust.go"), false))) return false;
  try {
    await git.trustRepo(path);
    patch(path, (now) => ({ opened: now.opened && { ...now.opened, trusted: true } }));
    return true;
  } catch (error) {
    pushErrorToast(error);
    return false;
  }
}

/** Puts the uncommitted work away and remembers which stash it is, to give it back when this ends. What was
 *  there when it was asked may be gone since, in a commit from a terminal: nothing is in the way then. */
export async function park(path: string, why: string): Promise<void> {
  try {
    await git.stashSave(path, why, true, []);
  } catch (error) {
    if (errorCode(error).code !== "nothing_to_stash") throw error;
    return setPrefs(path, { parked: null });
  }
  const { stashes } = await git.getSnapshot(path);
  await setPrefs(path, { parked: stashes[0]?.oid ?? null });
}

/** The same, asked for by itself: what follows needs a clean tree. */
export const parkFirst = (path: string, what: string): Promise<boolean> => doing(path, "stash", () => park(path, t("stash.before", { op: what })));

export async function bringParked(path: string): Promise<void> {
  const oid = repoState(path)?.prefs.parked;
  if (!oid) return;
  if (await doing(path, "stash", () => stashBring(path, oid, "pop"))) await setPrefs(path, { parked: null });
}

// ---- moving between branches

export async function checkout(path: string, name: string): Promise<boolean> {
  const snapshot = snapshotOf(path);
  const branch = snapshot?.branches.find((one) => !one.is_remote && one.name === name) ?? null;
  if (branch?.is_head) return true;
  if (snapshot?.operation.kind) return blocked("why.operation");
  if (branch?.worktree) {
    const go = await chooseAction({ message: t("checkout.elsewhere", { branch: name, path: branch.worktree }), choices: [{ id: "open", label: t("checkout.openIt"), variant: "primary" }] });
    if (go) await useUiStore.getState().openRepo(branch.worktree);
    return false;
  }
  return doing(path, "checkout", () => git.checkoutLocalBranch(path, name), (code, error) => overwritten(path, code, error, () => git.checkoutLocalBranch(path, name)));
}

export function blocked(key: Parameters<typeof t>[0], params?: Record<string, string>): false {
  pushInfoToast(t(key, params));
  return false;
}

/** Going somewhere would write over files with changes: they can be put away first. */
function overwritten(path: string, code: string | null, error: unknown, again: () => Promise<unknown>): boolean {
  if (code !== "checkout_conflict") return false;
  const files = errorCode(error).rest.split(/,\s*|\n/).filter(Boolean);
  void chooseAction({ message: t("checkout.conflict"), items: files, choices: [{ id: "stash", label: t("checkout.stash"), variant: "primary" }] }).then((choice) => {
    if (choice) {
      void doing(path, "checkout", async () => {
        await park(path, t("stash.beforeCheckout", { branch: here(snapshotOf(path)) }));
        await again();
      });
    }
  });
  return true;
}

export async function checkoutRemote(path: string, name: string): Promise<void> {
  const snapshot = snapshotOf(path);
  const local = snapshot?.branches.find((one) => !one.is_remote && one.upstream === name);
  if (local) return void (await checkout(path, local.name));
  const plain = name.slice(name.indexOf("/") + 1);
  if (await doing(path, "checkout", () => git.checkoutRemoteTracking(path, name, true), (code, error) => overwritten(path, code, error, () => git.checkoutRemoteTracking(path, name, true))))
    pushSuccessToast(t("checkout.tracking", { branch: plain, remote: name }));
}

/** To a commit and no branch. Always said: what is committed there belongs to no branch. */
export async function detach(path: string, rev: string, name: string): Promise<void> {
  if (!(await confirmAction(t("detach.ask", { name }), t("detach.go", { name }), false))) return;
  await doing(path, "checkout", () => git.checkoutDetached(path, rev), (code, error) => overwritten(path, code, error, () => git.checkoutDetached(path, rev)));
}

export const branchName = (name: string): string | null => (/^[-/.]|[\s~^:?*[\\]|\.\.|@\{|\/\/|[/.]$|\.lock$/.test(name) ? t("branch.badName") : null);

export async function newBranch(path: string, anchor: Anchor, from: { rev: string; name: string } | null = null): Promise<void> {
  const snapshot = snapshotOf(path);
  const start = from?.name ?? here(snapshot);
  const answer = await ask({
    anchor,
    title: t("branch.newFrom", { from: start }),
    confirmLabel: t("common.create"),
    fields: [{
      id: "name", label: t("branch.name"),
      check: (name) => branchName(name) ?? (snapshot?.branches.some((one) => !one.is_remote && one.name === name) ? t("branch.exists") : null),
    }],
    toggles: [{ id: "go", label: t("branch.switch"), initial: true }],
  });
  if (!answer) return;
  await doing(path, "branch", () => git.createBranch(path, answer.values.name, from?.rev ?? null, answer.toggles.go), (code, error) =>
    overwritten(path, code, error, () => git.checkoutLocalBranch(path, answer.values.name)));
}

export async function renameBranch(path: string, name: string, anchor: Anchor): Promise<void> {
  const answer = await ask({ anchor, confirmLabel: t("common.rename"), fields: [{ id: "name", label: t("branch.name"), initial: name, check: branchName }] });
  if (!answer || answer.values.name === name) return;
  const hadUpstream = snapshotOf(path)?.branches.find((one) => !one.is_remote && one.name === name)?.upstream;
  if ((await doing(path, "branch", () => git.renameBranch(path, name, answer.values.name))) && hadUpstream) pushInfoToast(t("branch.renamedLocal", { upstream: hadUpstream }));
}

export async function setUpstream(path: string, name: string, anchor: Anchor): Promise<void> {
  const snapshot = snapshotOf(path);
  const branch = snapshot?.branches.find((one) => !one.is_remote && one.name === name);
  const options = snapshot?.branches.filter((one) => one.is_remote).map((one) => one.name) ?? [];
  const answer = await ask({
    anchor, title: t("branch.upstreamOf", { branch: name }), confirmLabel: t("common.save"),
    fields: [{ id: "name", label: t("branch.upstreamName"), initial: branch?.upstream ?? "", optional: true, options, check: (value) => (options.includes(value) ? null : t("branch.noRemoteBranch")) }],
  });
  if (answer) await doing(path, "branch", () => git.setUpstream(path, name, answer.values.name || null));
}

export const setLocked = (path: string, name: string, locked: boolean) => doing(path, "branch", () => git.setBranchLocked(path, name, locked));

export async function deleteBranch(path: string, name: string): Promise<void> {
  const snapshot = snapshotOf(path);
  const branch = snapshot?.branches.find((one) => !one.is_remote && one.name === name);
  if (!branch) return;
  if (branch.is_head) return void blocked("branch.deleteHead", { branch: name });
  const folder = snapshot!.worktrees.find((one) => one.branch === name && canRemove(one));
  const why = whyNot(snapshot!, folder ? { ...branch, worktree: null } : branch);
  if (why) return void blocked(why.text, why.params);
  let lost: number;
  try {
    lost = await git.branchUnmergedCount(path, name);
  } catch (error) {
    return pushErrorToast(error);
  }
  const message = lost > 0 ? t("branch.deleteUnmerged", { branch: name, n: lost }) : t("branch.deleteMerged", { branch: name });
  const lines = [message, branch.upstream && t("branch.deleteLocalOnly", { upstream: branch.upstream }), folder && t("branch.deleteFolder", { path: folder.path })];
  if (!(await confirmAction(lines.filter(Boolean).join("\n"), t(folder ? "branch.deleteBothGo" : "branch.delete")))) return;
  const oid = branch.target;
  const go = async (force: boolean): Promise<void> => {
    const done = await doing(path, "branch", async () => {
      if (folder) await git.removeWorktree(path, folder.path, force);
      await git.deleteBranch(path, name, false);
    }, (code, error) => {
      if (code !== "worktree_dirty" || !folder) return false;
      void confirmAction(t("worktree.dirtyAsk", { path: folder.path, what: errorCode(error).rest }), t("worktree.removeAnyway")).then((yes) => void (yes && go(true)));
      return true;
    });
    if (done) pushSuccessToast(t(folder ? "branch.deletedBoth" : "branch.deleted", { branch: name }), oid ? { label: t("common.undo"), run: () => void doing(path, "branch", async () => {
      await git.createBranch(path, name, oid, false);
      if (folder) await git.addWorktree(path, folder.path, name, false);
    }) } : undefined);
  };
  await go(false);
}

/** Its folder can be deleted from here. */
export const canRemove = (one: WorktreeInfo) => !one.is_main && !one.is_current && !one.locked && !one.prunable;

/** The branch on the server, which everybody loses. What it is now is told to git, which refuses if it moved. */
export async function deleteRemoteBranch(path: string, name: string): Promise<void> {
  const snapshot = snapshotOf(path);
  const branch = snapshot?.branches.find((one) => one.is_remote && one.name === name);
  const remote = snapshot?.remotes.find((one) => name.startsWith(`${one.name}/`));
  if (!branch || !remote) return;
  const choice = await chooseAction({
    message: t("remoteBranch.deleteAsk", { ref: `refs/heads/${name.slice(remote.name.length + 1)}`, remote: remote.name, url: remote.push_url ?? remote.url }),
    danger: true,
    choices: [
      { id: "local", label: t("remoteBranch.forget"), variant: "secondary" },
      { id: "server", label: t("remoteBranch.delete"), variant: "danger" },
    ],
  });
  if (choice === "server") {
    if (await doing(path, "push", () => git.gitDeleteRemoteBranch(path, name, branch.target))) pushSuccessToast(t("remoteBranch.deleted", { branch: name }));
  } else if (choice === "local") await doing(path, "branch", () => git.deleteBranch(path, name, true));
}

// ---- tags

export async function newTag(path: string, anchor: Anchor, at: { oid: string; name: string }): Promise<void> {
  const answer = await ask({
    anchor, title: t("tag.newAt", { at: at.name }), confirmLabel: t("common.create"),
    fields: [{ id: "name", label: t("tag.name"), check: branchName }, { id: "message", label: t("tag.message"), optional: true }],
  });
  if (answer) await doing(path, "tag", () => git.createTag(path, answer.values.name, at.oid, answer.values.message));
}

export async function deleteTag(path: string, name: string): Promise<void> {
  const oid = snapshotOf(path)?.tags.find((one) => one.name === name);
  if (!(await confirmAction(t("tag.deleteAsk", { tag: name }), t("tag.delete")))) return;
  if (await doing(path, "tag", () => git.deleteTag(path, name)))
    pushSuccessToast(t("tag.deleted", { tag: name }), oid && !oid.annotated ? { label: t("common.undo"), run: () => void doing(path, "tag", () => git.createTag(path, name, oid.target_oid, "")) } : undefined);
}

export async function pushTag(path: string, tag: string | null): Promise<void> {
  const remote = await pickRemote(path, t("push.whereTag"));
  if (!remote) return;
  if (await doing(path, "push", () => (tag ? git.gitPushTag(path, remote.name, tag) : git.gitPushAllTags(path, remote.name))))
    pushSuccessToast(tag ? t("push.tagDone", { ref: `refs/tags/${tag}`, remote: remote.name }) : t("push.tagsDone", { remote: remote.name }));
}

export async function deleteRemoteTag(path: string, tag: string): Promise<void> {
  const remote = await pickRemote(path, t("tag.whereDelete"));
  if (!remote || !(await confirmAction(t("tag.deleteRemoteAsk", { ref: `refs/tags/${tag}`, remote: remote.name, url: remote.push_url ?? remote.url }), t("tag.deleteRemote")))) return;
  await doing(path, "push", () => git.gitDeleteRemoteTag(path, remote.name, tag));
}

// ---- remotes

async function pickRemote(path: string, message: string): Promise<RemoteInfo | null> {
  const remotes = snapshotOf(path)?.remotes ?? [];
  if (remotes.length === 0) return blocked("error.no_remote", { it: "" }) || null;
  if (remotes.length === 1) return remotes[0];
  const id = await chooseAction({ message, choices: remotes.slice(0, 4).map((one, i) => ({ id: one.name, label: one.name, variant: i ? "secondary" : "primary" })), items: remotes.map((one) => `${one.name} — ${one.push_url ?? one.url}`) });
  return remotes.find((one) => one.name === id) ?? null;
}

export async function addRemote(path: string, anchor: Anchor): Promise<void> {
  const taken = snapshotOf(path)?.remotes ?? [];
  const answer = await ask({
    anchor, title: t("remote.new"), confirmLabel: t("common.add"),
    fields: [{ id: "name", label: t("remote.name"), initial: taken.length ? "" : "origin", check: branchName }, { id: "url", label: t("remote.url") }],
    toggles: [{ id: "fetch", label: t("remote.fetchNow"), initial: true }],
  });
  if (!answer) return;
  const { name, url } = answer.values;
  if ((await doing(path, "remote", () => git.addRemote(path, name, url))) && answer.toggles.fetch) await fetchAll(path, name);
}

export async function editRemote(path: string, remote: RemoteInfo, anchor: Anchor): Promise<void> {
  // What is on show has no password: saving that would lose it.
  const url = await git.getRemoteUrl(path, remote.name).catch((error) => void pushErrorToast(error));
  if (url === undefined) return;
  const answer = await ask({ anchor, title: t("remote.urlOf", { remote: remote.name }), confirmLabel: t("common.save"), fields: [{ id: "url", label: t("remote.url"), initial: url }] });
  if (answer && answer.values.url !== url) await doing(path, "remote", () => git.setRemoteUrl(path, remote.name, answer.values.url));
}

export async function renameRemote(path: string, remote: RemoteInfo, anchor: Anchor): Promise<void> {
  const name = await askName(t("remote.name"), { anchor, initial: remote.name, confirmLabel: t("common.rename") });
  if (name && name !== remote.name) await doing(path, "remote", () => git.renameRemote(path, remote.name, name));
}

export async function removeRemote(path: string, remote: RemoteInfo): Promise<void> {
  if (await confirmAction(t("remote.removeAsk", { remote: remote.name }), t("remote.remove"))) await doing(path, "remote", () => git.removeRemote(path, remote.name));
}

// ---- the network

export const fetchAll = async (path: string, remote: string | null = null): Promise<boolean> => {
  const done = await doing(path, "fetch", () => git.gitFetch(path, { remote, all: remote === null, prune: true, automatic: false }));
  if (done) patch(path, { fetched: Date.now() });
  return done;
};

/** How many commits more, when they are brought a few at a time. */
export const MORE = 200;

/** Brings older commits to a copy that was cloned without them: so many more, or all of them. */
export const deepen = async (path: string, commits: number): Promise<boolean> => {
  const done = await doing(path, "fetch", () => git.gitFetch(path, { remote: null, all: false, prune: false, automatic: false, deepen: commits }));
  if (done) patch(path, { fetched: Date.now() });
  return done;
};

export const headBranch = (path: string): BranchInfo | null => snapshotOf(path)?.branches.find((one) => one.is_head) ?? null;

export async function pull(path: string, mode: PullMode | null = null, remember = false): Promise<void> {
  const branch = headBranch(path);
  if (!branch) return void blocked("pull.detached");
  if (!branch.upstream) return void blocked("error.no_upstream", { it: branch.name });
  const before = snapshotOf(path)?.status.head_oid;
  const done = await doing(path, "pull", () => git.gitPull(path, mode, remember), (code) => {
    if (code !== "pull_diverged") return false;
    void choosePull(path);
    return true;
  });
  if (!done) return;
  patch(path, { fetched: Date.now() });
  const after = snapshotOf(path)?.status.head_oid;
  pushSuccessToast(before === after ? t("pull.nothing", { branch: branch.name }) : t("pull.done", { branch: branch.name, upstream: branch.upstream }));
}

/** The two sides went different ways and nothing says how to join them. */
export function choosePull(path: string): void {
  const branch = headBranch(path);
  if (!branch?.upstream) return;
  const names = { branch: branch.name, upstream: branch.upstream };
  showPlan({
    title: t("pull.how", names),
    confirmLabel: t("pull.go"),
    mode: "merge",
    modes: [
      { value: "merge", label: t("pull.merge"), hint: t("pull.mergeHint", names) },
      { value: "rebase", label: t("pull.rebase"), hint: t("pull.rebaseHint", { ...names, n: branch.ahead }) },
      { value: "ff_only", label: t("pull.ff"), hint: t("pull.ffHint", names) },
    ],
    other: { label: t("offer.compare", { from: branch.name, to: branch.upstream }), run: () => compare(path, `refs/heads/${branch.name}`, `refs/remotes/${branch.upstream}`) },
    view: ({ mode, read }) => ({
      steps: [{ text: t("pull.stepFetch", names) }, { text: mode === "rebase" ? t("pull.stepRebase", { ...names, n: branch.ahead }) : mode === "merge" ? t("pull.stepMerge", names) : t("pull.stepFf", names) }],
      notes: [{ tone: "info", text: read ? t("pull.remembered") : t("pull.once") }],
    }),
    run: ({ mode }) => pull(path, mode as PullMode),
  });
}

/** Brings a branch that is not the current one up to its upstream, without going to it. */
export const advance = async (path: string, name: string): Promise<void> => {
  if (name === headBranch(path)?.name) return pull(path, "ff_only");
  if (await doing(path, "pull", () => git.gitPullBranch(path, name))) pushSuccessToast(t("pull.advanced", { branch: name }));
};

export async function push(path: string, name = headBranch(path)?.name): Promise<void> {
  if (!name) return void blocked("push.detached");
  const branch = snapshotOf(path)?.branches.find((one) => !one.is_remote && one.name === name);
  if (!branch?.upstream || branch.upstream_gone) return publish(path, name);
  if (branch.ahead > 0 && branch.behind > 0) return reviewPush(path, name);
  if (await doing(path, "push", () => git.gitPushBranch(path, name))) {
    const target = await git.getPushTarget(path, name).catch(() => null);
    pushSuccessToast(target ? t("push.done", { ref: target.remoteRef, remote: target.remote }) : t("push.doneShort"));
  }
}

/** The first time a branch goes to a remote: where, under what name, to which address. */
export async function publish(path: string, name: string): Promise<void> {
  const remotes = snapshotOf(path)?.remotes ?? [];
  if (remotes.length === 0) return void blocked("error.no_remote", { it: "" });
  const target = await git.getPushTarget(path, name).catch(() => null);
  const preferred = target?.remote ?? remotes[0].name;
  showPlan({
    title: t("push.publishAsk", { branch: name }),
    confirmLabel: t("push.publish", { branch: name }),
    mode: preferred,
    modes: remotes.length > 1 ? remotes.map((one) => ({ value: one.name, label: one.name, hint: one.push_url ?? one.url })) : undefined,
    view: ({ mode }) => {
      const remote = remotes.find((one) => one.name === mode) ?? remotes[0];
      return {
        steps: [
          { text: t("push.stepCreate", { ref: `refs/heads/${name}`, remote: remote.name }), detail: remote.push_url ?? remote.url },
          { text: t("push.stepTrack", { branch: name, upstream: `${remote.name}/${name}` }) },
        ],
      };
    },
    run: async ({ mode }) => {
      if (!(await doing(path, "push", () => git.gitPushBranch(path, name, mode)))) return;
      const site = remotes.find((one) => one.name === mode)?.url ?? "";
      const asks = /github|gitlab|bitbucket|dev\.azure\.com|visualstudio\.com/.test(site) && !/^(main|master|develop|trunk)$/.test(name);
      pushSuccessToast(t("push.done", { ref: `refs/heads/${name}`, remote: mode }), asks ? { label: t("web.pullRequest"), run: () => void pullRequest(path, name) } : undefined);
    },
  });
}

/** The remote has what this branch does not: look at it before deciding whether to join it or replace it. */
export async function reviewPush(path: string, name = headBranch(path)?.name): Promise<void> {
  if (!name) return;
  const choice = await chooseAction({
    message: t("push.divergedAsk", { branch: name }),
    choices: [
      { id: "compare", label: t("push.fetchCompare"), variant: "primary" },
      { id: "force", label: t("push.replace"), variant: "danger" },
    ],
  });
  if (!choice) return;
  if (!(await fetchAll(path))) return;
  if (choice === "force") return planForce(path, name);
  const branch = snapshotOf(path)?.branches.find((one) => !one.is_remote && one.name === name);
  if (branch?.upstream) compare(path, `refs/heads/${name}`, `refs/remotes/${branch.upstream}`);
}

export async function planForce(path: string, name = headBranch(path)?.name): Promise<void> {
  if (!name) return;
  let plan;
  try {
    plan = await git.planForcePush(path, name);
  } catch (error) {
    return complain(path, error);
  }
  const { target, replaced, published, remoteOid } = plan;
  showPlan({
    title: t("force.title", { ref: target.remoteRef, remote: target.remote }),
    confirmLabel: t("force.go", { branch: name }),
    danger: true,
    other: { label: t("force.compare"), run: () => compare(path, remoteOid, target.localOid) },
    view: () => ({
      steps: [
        { text: t("force.step", { ref: target.remoteRef, from: short(remoteOid), to: short(target.localOid) }), detail: `${target.remote} · ${target.url}` },
        { text: t("force.lease", { oid: short(remoteOid) }) },
      ],
      notes: [{ tone: "warn", text: t("force.others") }],
      lists: [
        { label: t("force.replaced", { n: replaced.length }), commits: replaced },
        { label: t("force.published", { n: published.length }), commits: published },
      ],
      mustRead: replaced.length ? t("force.read", { n: replaced.length }) : undefined,
    }),
    run: async () => {
      if (await doing(path, "push", () => git.gitPushForceWithLease(path, name, target.localOid, remoteOid, replaced.map((one) => one.id))))
        pushSuccessToast(t("push.done", { ref: target.remoteRef, remote: target.remote }));
    },
  });
}

export async function verifyPush(path: string, name = headBranch(path)?.name): Promise<void> {
  if (!name) return;
  await doing(path, "fetch", async () => {
    const check = await git.verifyPush(path, name);
    if (check.published) pushSuccessToast(t("push.verified", { branch: name }));
    else pushWarningToast(t("push.notThere", { branch: name, oid: check.remoteOid ? short(check.remoteOid) : "—" }));
  });
}

export const cancel = (path: string) => void git.gitCancel(path).catch(pushErrorToast);

// ---- joining histories

export const stashNote = (path: string, why: string) => (isDirty(snapshotOf(path)) ? why : undefined);
const goTo = (snapshot: Snapshot, name: string): PlanStep[] => (here(snapshot) === name ? [] : [{ text: t("plan.switch", { branch: name }), detail: t("plan.switchHint", { from: here(snapshot) }) }]);
export const parkStep = (yes: boolean): PlanStep[] => (yes ? [{ text: t("plan.stash"), detail: t("plan.stashHint") }] : []);

/** What would get in the way, told before anything is written. When it cannot be known, nothing is said. */
export async function foresee(path: string, onto: string, revs: string[], joining: Joining): Promise<{ notes: PlanNote[]; items: { label: string; lines: { text: string }[] }[]; bad: boolean }> {
  const seen = await git.forecastConflicts(path, onto, revs, joining).catch(() => null);
  if (!seen || seen.state === "unknown") return { notes: [], items: [], bad: false };
  if (seen.state === "clean") return { notes: [{ tone: "info", text: t("forecast.clean") }], items: [], bad: false };
  const n = seen.files.length;
  const text = seen.at && revs.length > 1 ? t("forecast.at", { n, oid: short(seen.at) }) : t("forecast.conflicts", { n });
  return { notes: [{ tone: "warn", text }], items: [{ label: t("forecast.files"), lines: seen.files.map((file) => ({ text: file })) }], bad: true };
}

async function readyIn(path: string, branch: string): Promise<void> {
  if (here(snapshotOf(path)) !== branch) await git.checkoutLocalBranch(path, branch);
}

export async function planMerge(path: string, from: Place, into: Place): Promise<void> {
  const snapshot = snapshotOf(path);
  if (!snapshot) return;
  let relation;
  try {
    relation = await git.compareRefs(path, revOf(into), revOf(from));
  } catch (error) {
    return complain(path, error);
  }
  const names = { from: from.name, to: into.name };
  const coming = relation.onlyTo;
  const straight = relation.onlyFrom.length === 0;
  const seen = straight ? null : await foresee(path, revOf(into), [revOf(from)], "merge");
  showPlan({
    title: t("offer.merge", names),
    confirmLabel: t("merge.go", names),
    mode: "auto",
    modes: coming.length === 0 ? undefined : [
      { value: "auto", label: t("merge.auto"), hint: straight ? t("merge.autoFf", names) : t("merge.autoMerge", names) },
      { value: "no_ff", label: t("merge.noFf"), hint: t("merge.noFfHint") },
      { value: "ff_only", label: t("merge.ffOnly"), hint: straight ? t("merge.ffOnlyHint", names) : t("merge.ffOnlyNo", names) },
      { value: "squash", label: t("merge.squash"), hint: t("merge.squashHint") },
    ],
    stash: coming.length ? stashNote(path, t("merge.stashWhy")) : undefined,
    other: { label: t("offer.compare", names), run: () => compare(path, revOf(into), revOf(from)) },
    view: ({ mode, stash }) => ({
      steps: [
        ...parkStep(stash),
        ...goTo(snapshot, into.name),
        { text: t("merge.step", { ...names, n: relation.toCount }), detail: mode === "squash" ? t("merge.resultSquash", names) : mode === "no_ff" || !straight ? t("merge.resultCommit", names) : t("merge.resultFf", { ...names, oid: short(relation.toOid) }) },
      ],
      notes: [{ tone: "info", text: t("merge.keeps", names) }, ...(seen?.notes ?? [])],
      items: seen?.items,
      lists: [{ label: t("merge.coming", { n: relation.toCount }), commits: coming }],
      blocked: coming.length === 0 ? t("why.same", names) : mode === "ff_only" && !straight ? t("merge.ffOnlyNo", names) : null,
    }),
    run: async ({ mode, stash }) => {
      const done = await doing(path, "merge", async () => {
        if (stash) await park(path, t("stash.before", { op: t("offer.merge", names) }));
        await readyIn(path, into.name);
        const outcome = await git.mergeBranch(path, revOf(from), mode as MergeMode);
        if (outcome.status === "conflicts") throw new Error("OPERATION_CONFLICTS: ");
      });
      if (done) pushSuccessToast(t("merge.done", names));
    },
  });
}

const BLOCKS = { unrelated: "rebase.unrelated", up_to_date: "rebase.upToDate", merges: "error.rebase_merges" } as const;

export async function planRebase(path: string, branch: Place, onto: Place): Promise<void> {
  const snapshot = snapshotOf(path);
  if (!snapshot) return;
  const names = { from: branch.name, to: onto.name };
  let relation;
  let preview = null;
  let scope;
  try {
    [relation, preview, scope] = await Promise.all([
      git.compareRefs(path, revOf(onto), revOf(branch)),
      here(snapshot) === branch.name ? git.rebasePreview(path, revOf(onto)) : null,
      git.rebaseScope(path, revOf(onto), revOf(branch)),
    ]);
  } catch (error) {
    return complain(path, error);
  }
  const all = scope.commits;
  const why = preview?.blocked ?? (!relation.mergeBase ? "unrelated" : relation.mergeBase === relation.fromOid ? "up_to_date" : all.some((one) => one.parent_ids.length > 1) ? "merges" : null);
  const stop = why && why in BLOCKS ? t(BLOCKS[why as keyof typeof BLOCKS], { ...names, it: "" }) : null;
  const way = async (skipped: number) => {
    const mine = all.slice(skipped);
    const seen = stop || mine.length === 0 ? null : await foresee(path, revOf(onto), mine.map((one) => one.id), "pick");
    const along = inside(snapshot, mine, branch.name);
    return { mine, there: all.slice(0, skipped), seen, along, ...carrying(along), skip: skipped ? all[skipped - 1].id : null };
  };
  // What the other side already has, under other commits, would only get in its own way. One by one git
  // leaves them out by itself, and there is nothing to choose.
  const sure = stop ? 0 : scope.count;
  const like = stop ? null : scope.like;
  const [every, missing, looks] = await Promise.all([way(scope.single ? sure : 0), sure && !scope.single ? way(sure) : null, like ? way(like.count) : null]);
  const safe = missing ?? every;
  // It is only proposed when it gets out of a conflict: leaving out what is not there would lose it.
  const first = looks && safe.seen?.bad && !looks.seen?.bad ? "looks" : missing ? "missing" : "every";
  const chosen = (mode: string) => (mode === "looks" && looks) || (mode === "missing" && missing) || every;
  const lines = like?.missing.reduce((sum, one) => sum + one.lines, 0) ?? 0;
  showPlan({
    title: t("offer.rebase", names),
    confirmLabel: t("rebase.go", names),
    mode: first,
    modes: missing || (looks && like) ? [
      ...(looks && like ? [{ value: "looks", label: t("rebase.looks", { n: like.count }), hint: t("rebase.looksHint", { ...names, name: like.summary }) }] : []),
      ...(missing ? [{ value: "missing", label: t(looks ? "rebase.missingSure" : "rebase.missing"), hint: t("rebase.missingHint", { ...names, n: sure }) }] : []),
      { value: "every", label: t("rebase.every", { n: every.mine.length }), hint: missing ? t("rebase.everyHint", names) : t("rebase.everyLike") },
    ] : undefined,
    stash: stop ? undefined : stashNote(path, t("rebase.stashWhy")),
    other: here(snapshot) === branch.name && !stop ? { label: t("rebase.interactive"), run: ({ mode }) => openRebase(path, (chosen(mode).mine.length ? chosen(mode).skip : null) ?? relation.mergeBase ?? revOf(onto), revOf(onto)) } : undefined,
    view: ({ mode, stash }) => {
      const { mine, there, seen, ask, notes } = chosen(mode);
      const n = mine.length;
      return {
        steps: [
          ...parkStep(stash),
          ...goTo(snapshot, branch.name),
          n ? { text: t("rebase.step", { ...names, n }), detail: t("rebase.result", { ...names, n, oid: short(relation.fromOid) }) } : { text: t("rebase.nothingLeft", names), detail: t("rebase.nothingLeftHint", names) },
          ...(stash ? [{ text: t("plan.giveBack") }] : []),
        ],
        carry: ask,
        notes: [
          { tone: "info", text: t("rebase.rewrites", { from: branch.name }) },
          ...(seen?.notes ?? []),
          ...(mode === "looks" && like && lines ? [{ tone: "warn" as const, text: t("rebase.looksNote", { n: lines, name: like.summary }) }] : []),
          ...(scope.published > 0 ? [{ tone: "warn" as const, text: t("rebase.published", { n: scope.published }) }] : []),
          ...notes,
        ],
        lists: [
          { label: t("rebase.replayed", { n }), commits: mine },
          { label: t(mode === "looks" ? "rebase.leftOut" : "rebase.there", { ...names, n: there.length }), commits: there },
        ],
        items: [
          ...(mode === "looks" && like ? [{ label: t("rebase.looksLines", { name: like.summary }), lines: like.missing.map((one) => ({ text: `${one.path}  ${one.lines}` })) }] : []),
          ...(seen?.items ?? []),
        ],
        blocked: stop ?? (tracked(snapshot) && !stash ? t("rebase.dirty") : null),
      };
    },
    run: async ({ mode, stash, carry }) => {
      const { along, skip, mine } = chosen(mode);
      const go = carry ? along.go : [];
      const done = await doing(path, "rebase", async () => {
        if (stash) await park(path, t("stash.before", { op: t("offer.rebase", names) }));
        await readyIn(path, branch.name);
        await git.rebaseOnto(path, revOf(onto), relation.toOid, relation.fromOid, skip, go.map((one) => one.name));
      });
      if (done) await rewritten(path, `${t(mine.length ? "rebase.done" : "rebase.level", names)}${go.length ? `. ${t("stack.along", { n: go.length, names: named(go) })}` : ""}`, branch.name);
    },
  });
}

export const openRebase = (path: string, base: string, onto: string | null = null) => patch(path, { centre: { kind: "rebase", base, onto } });

export async function planPick(path: string, oids: string[], onto: Place, commits: CommitInfo[]): Promise<void> {
  const snapshot = snapshotOf(path);
  if (!snapshot) return;
  const merge = commits.find((one) => one.parent_ids.length > 1);
  if (merge && oids.length > 1) return void blocked("pick.mergeAmong");
  const seen = merge ? null : await foresee(path, revOf(onto), oids, "pick");
  const names = { from: oids.length === 1 ? (commits[0]?.summary ?? short(oids[0])) : t("pick.many", { n: oids.length }), to: onto.name };
  showPlan({
    title: t("offer.cherryPick", { ...names, n: oids.length }),
    confirmLabel: t("pick.go", { n: oids.length }),
    parents: merge?.parent_ids.map((oid, i) => ({ n: i + 1, label: t("merge.parent", { n: i + 1, oid: short(oid) }) })),
    mode: "commit",
    modes: [
      { value: "commit", label: t("pick.commit"), hint: t("pick.commitHint", { n: oids.length }) },
      { value: "stage", label: t("pick.stage"), hint: t("pick.stageHint") },
    ],
    stash: stashNote(path, t("pick.stashWhy")),
    view: ({ stash, mode }) => ({
      steps: [
        ...parkStep(stash),
        ...goTo(snapshot, onto.name),
        { text: t("pick.step", { n: oids.length, to: onto.name }), detail: mode === "stage" ? t("pick.resultStage") : t("pick.result") },
      ],
      notes: seen?.notes, items: seen?.items,
      lists: [{ label: t("pick.list", { n: oids.length }), commits }],
    }),
    run: async ({ stash, mode, parent }) => {
      const done = await doing(path, "cherry_pick", async () => {
        if (stash) await park(path, t("stash.before", { op: t("pick.go", { n: oids.length }) }));
        if (onto.kind === "branch") await readyIn(path, onto.name);
        await git.applyCommits(path, oids, false, { noCommit: mode === "stage", mainline: merge ? parent : null });
      });
      if (done) pushSuccessToast(t("pick.done", { n: oids.length, to: onto.name }));
    },
  });
}

export async function planRevert(path: string, commits: CommitInfo[]): Promise<void> {
  const snapshot = snapshotOf(path);
  if (!snapshot) return;
  const why = whyNot(snapshot, headBranch(path));
  if (why) return void blocked(why.text, why.params);
  const merge = commits.find((one) => one.parent_ids.length > 1);
  if (merge && commits.length > 1) return void blocked("pick.mergeAmong");
  const to = here(snapshot);
  const seen = merge ? null : await foresee(path, "HEAD", commits.map((one) => one.id), "revert");
  showPlan({
    title: commits.length === 1 ? t("revert.title", { name: commits[0].summary }) : t("revert.titleMany", { n: commits.length }),
    confirmLabel: t("revert.go", { n: commits.length }),
    parents: merge?.parent_ids.map((oid, i) => ({ n: i + 1, label: t("merge.parent", { n: i + 1, oid: short(oid) }) })),
    stash: stashNote(path, t("pick.stashWhy")),
    view: ({ stash }) => ({
      steps: [...parkStep(stash), { text: t("revert.step", { n: commits.length, to }), detail: t("revert.result") }],
      notes: seen?.notes, items: seen?.items,
      lists: [{ label: t("revert.list", { n: commits.length }), commits }],
    }),
    run: async ({ stash, parent }) => {
      await doing(path, "revert", async () => {
        if (stash) await park(path, t("stash.before", { op: t("revert.go", { n: commits.length }) }));
        // The newest first: each one undoes what is over the next.
        await git.applyCommits(path, commits.map((one) => one.id), true, { noCommit: false, mainline: merge ? parent : null });
      });
    },
  });
}

export async function planReset(path: string, commit: { id: string; summary: string }): Promise<void> {
  const snapshot = snapshotOf(path);
  const head = snapshot?.status.head_oid;
  if (!snapshot || !head) return;
  const why = whyNot(snapshot, headBranch(path));
  if (why) return void blocked(why.text, why.params);
  let relation;
  try {
    relation = await git.compareRefs(path, commit.id, head);
  } catch (error) {
    return complain(path, error);
  }
  const branch = here(snapshot);
  const files = [...snapshot.status.staged, ...snapshot.status.unstaged, ...snapshot.status.untracked];
  const paths = [...new Set(files.map((one) => one.path))];
  const kept = keepsCopy() ? await git.previewDiscard(path, [], true).catch(() => []) : [];
  const lost = kept.filter((one) => one.missing);
  const leaving = relation.onlyTo;
  showPlan({
    title: t("reset.title", { branch, oid: short(commit.id) }),
    confirmLabel: t("reset.go", { branch }),
    danger: true,
    mode: "mixed",
    modes: (["soft", "mixed", "hard"] as const).map((value) => ({ value, label: t(`reset.${value}`), hint: t(`reset.${value}Hint`) })),
    view: ({ mode }) => ({
      steps: [
        { text: t("reset.branch", { branch, from: short(head), to: short(commit.id) }), detail: leaving.length ? t("reset.branchHint", { n: relation.toCount }) : undefined },
        { text: t("reset.index"), detail: t(mode === "soft" ? "reset.indexSoft" : "reset.indexMixed") },
        { text: t("reset.files"), detail: t(mode === "hard" ? "reset.filesHard" : "reset.filesKeep", { n: paths.length }) },
      ],
      notes: [
        { tone: "info", text: t("reset.backup") },
        ...(mode === "hard" && paths.length ? [{ tone: keepsCopy() ? ("warn" as const) : ("bad" as const), text: t(keepsCopy() ? "reset.copy" : "reset.noCopy", { n: paths.length }) }] : []),
      ],
      items: mode === "hard" && paths.length ? [{ label: t("reset.lost", { n: paths.length }), lines: paths.map((one) => ({ text: one, note: lost.some((k) => k.path === one) ? t("discard.noCopyOf") : undefined })) }] : [],
      lists: [{ label: t("reset.leaving", { n: relation.toCount }), commits: leaving }],
      mustRead: mode === "hard" && paths.length ? t("reset.read", { n: paths.length }) : undefined,
    }),
    run: async ({ mode }) => {
      if (await doing(path, "reset", () => git.resetToCommit(path, commit.id, mode, head, keepsCopy()))) pushSuccessToast(t("reset.done", { branch, oid: short(commit.id) }));
    },
  });
}

/** What the drag, the menus and the palette offer, once one is chosen. */
export async function follow(path: string, offer: Offer, commits: CommitInfo[] = []): Promise<void> {
  if (offer.blocked) return void blocked(offer.blocked.text, offer.blocked.params);
  const { from, to } = offer;
  switch (offer.id) {
    case "rebase": return planRebase(path, from, to);
    case "merge": return planMerge(path, from, to);
    case "advance": return advance(path, to.name);
    case "publish": return push(path, from.name);
    case "compare": return compare(path, revOf(to), revOf(from));
    case "cherry-pick": return planPick(path, from.kind === "commits" ? from.oids : [revOf(from)], to, commits);
    case "stash-apply": return bringStash(path, revOf(from), "apply");
  }
}

export function compare(path: string, from: string, to: string, mergeBase = false): void {
  patch(path, { selection: { kind: "compare", from, to, mergeBase }, centre: { kind: "graph" } });
  useUiStore.getState().showInspector(true);
}

export const currentPlace = (snapshot: Snapshot): Place | null => {
  const head = snapshot.branches.find((one) => one.is_head);
  return head?.target ? { kind: "branch", name: head.name, full: head.full_ref, oid: head.target } : null;
};
/** What stops writing to the branch one is on, if anything. */
export const whyNotHere = (snapshot: Snapshot) => whyNot(snapshot, snapshot.branches.find((one) => one.is_head) ?? null);
export const isHead = (snapshot: Snapshot, place: Place) => branchOf(snapshot, place)?.is_head ?? false;

// ---- stashes

export async function newStash(path: string, anchor: Anchor, paths: string[] = []): Promise<void> {
  const snapshot = snapshotOf(path);
  if (!isDirty(snapshot)) return void blocked("error.nothing_to_stash", { it: "" });
  const news = snapshot?.status.untracked.length ?? 0;
  const answer = await ask({
    anchor, title: paths.length ? t("stash.newOf", { n: paths.length }) : t("stash.new"), confirmLabel: t("stash.save"),
    fields: [{ id: "message", label: t("stash.message"), optional: true }],
    toggles: news && !paths.length ? [{ id: "untracked", label: t("stash.untracked", { n: news }), initial: true }] : [],
  });
  if (!answer) return;
  const untracked = paths.length > 0 || (answer.toggles.untracked ?? false);
  await doing(path, "stash", () => git.stashSave(path, answer.values.message || null, untracked, paths));
}

/** Only what is staged; or a copy, with everything left as it is. */
export async function newStashPart(path: string, anchor: Anchor, part: StashPart): Promise<void> {
  const status = snapshotOf(path)?.status;
  if (part === "staged" ? !status?.staged.length : !tracked(snapshotOf(path))) return void blocked("error.nothing_to_stash", { it: "" });
  const answer = await ask({ anchor, title: t(part === "staged" ? "stash.staged" : "stash.snapshot").replace(/…$/, ""), confirmLabel: t("stash.save"), fields: [{ id: "message", label: t("stash.message"), optional: true }] });
  if (!answer) return;
  const news = status?.untracked.length ?? 0;
  if ((await doing(path, "stash", () => git.stashPart(path, answer.values.message || null, part))) && part === "snapshot")
    pushSuccessToast(news ? t("stash.copiedNew", { n: news }) : t("stash.copied"));
}

async function stashBring(path: string, oid: string, action: StashAction): Promise<void> {
  const outcome = await git.stashBring(path, oid, action);
  if (outcome.status === "conflicts") pushWarningToast(t("stash.conflicts"));
  else if (outcome.kept) pushSuccessToast(t("stash.applied"));
  else pushSuccessToast(t("stash.popped"));
  if (outcome.status !== "conflicts" && !outcome.index_restored) pushInfoToast(t("stash.indexLost"));
}

export const bringStash = async (path: string, oid: string, action: StashAction): Promise<void> => void (await doing(path, "stash", () => stashBring(path, oid, action)));

export async function dropStash(path: string, stash: StashInfo): Promise<void> {
  if (!(await confirmAction(t("stash.dropAsk", { name: stash.message }), t("stash.drop")))) return;
  if (await doing(path, "stash", () => git.stashDrop(path, stash.oid))) pushSuccessToast(t("stash.dropped", { oid: short(stash.oid) }));
}

export async function renameStash(path: string, stash: StashInfo, anchor: Anchor): Promise<void> {
  const name = await askName(t("stash.message"), { anchor, initial: stash.message, confirmLabel: t("common.rename") });
  if (name && name !== stash.message) await doing(path, "stash", () => git.renameStash(path, stash.oid, name));
}

// ---- worktrees and submodules

export async function newWorktree(path: string, anchor: Anchor, from: { rev: string; name: string } | null = null): Promise<void> {
  const snapshot = snapshotOf(path);
  const main = snapshot?.worktrees.find((one) => one.is_main)?.path ?? path;
  // From a remote branch, the local one that will follow it is called the same.
  const remote = snapshot?.branches.find((one) => one.is_remote && one.full_ref === from?.rev);
  const plain = remote?.name.slice(remote.name.indexOf("/") + 1) ?? "";
  const fromRemote = snapshot?.branches.some((one) => !one.is_remote && one.name === plain) ? "" : plain;
  const branches = snapshot?.branches.filter((one) => !one.is_remote && !one.worktree && !one.is_head).map((one) => one.name) ?? [];
  const answer = await ask({
    anchor, title: from ? t("worktree.newFrom", { from: from.name }) : t("worktree.new"), confirmLabel: t("common.create"),
    fields: [
      { id: "branch", label: t("worktree.branch"), options: branches, initial: from ? (branches.includes(from.name) ? from.name : fromRemote) : "", check: branchName },
      { id: "path", label: t("worktree.path"), initial: `${main}-` },
    ],
  });
  if (!answer) return;
  const { branch, path: target } = answer.values;
  const exists = snapshot?.branches.some((one) => !one.is_remote && one.name === branch) ?? false;
  if (await doing(path, "worktree", () => git.addWorktree(path, target, branch, !exists, exists ? null : (from?.rev ?? null))))
    pushSuccessToast(t("worktree.made", { path: target }), { label: t("common.open"), run: () => void useUiStore.getState().openRepo(target) });
}

export async function removeWorktree(path: string, worktree: WorktreeInfo): Promise<void> {
  if (!(await confirmAction(t("worktree.removeAsk", { path: worktree.path }), t("worktree.remove")))) return;
  await doing(path, "worktree", () => git.removeWorktree(path, worktree.path, false), (code, error) => {
    if (code !== "worktree_dirty") return false;
    void confirmAction(t("worktree.dirtyAsk", { path: worktree.path, what: errorCode(error).rest }), t("worktree.removeAnyway")).then((yes) => {
      if (yes) void doing(path, "worktree", () => git.removeWorktree(path, worktree.path, true));
    });
    return true;
  });
}

/** Forgets the worktrees whose folder is gone. No folder is touched: there is none. */
export async function pruneWorktrees(path: string): Promise<void> {
  if (await doing(path, "worktree", () => git.pruneWorktrees(path))) pushSuccessToast(t("worktree.pruned"));
}

/** Only what its upstream has: the branch stays where it is. */
export const fetchBranch = (path: string, branch: string) => doing(path, "fetch", () => git.gitFetchBranch(path, branch));

export const updateSubmodule = (path: string, name: string | null) => doing(path, "submodule", () => git.gitSubmoduleUpdate(path, name, false));

// ---- what is under way

export async function step(path: string, action: SequencerAction, message: string | null = null): Promise<void> {
  if (action !== "continue") {
    const operation = snapshotOf(path)?.operation;
    if (!operation?.kind) return;
    const kind = t(`op.${operation.kind}`);
    if (!(await confirmAction(t(action === "abort" ? "op.abortAsk" : "op.skipAsk", { op: kind }), t(action === "abort" ? "op.abort" : "op.skip", { op: kind })))) return;
  }
  const kind = snapshotOf(path)?.operation.kind;
  const done = await doing(path, action, () => git.stepOperation(path, action, message));
  if (!done || !kind || snapshotOf(path)?.operation.kind) return;
  const said = t(action === "abort" ? "op.aborted" : "op.finished", { op: t(`op.${kind}`) });
  if (kind === "rebase" && action !== "abort") await rewritten(path, said, here(snapshotOf(path)));
  else pushSuccessToast(said);
}

export async function undo(path: string, redo = false): Promise<void> {
  // Pressed twice in a row, the second is about what the first one leaves.
  await settled(path, ["undo", "redo"]);
  const snapshot = snapshotOf(path);
  const plan = redo ? snapshot?.redo : snapshot?.undo;
  if (!plan) return void blocked(redo ? "undo.nothingToRedo" : "undo.nothing");
  if (plan.blocked) return void pushInfoToast(t(`undo.blocked.${plan.blocked}` as "undo.blocked.head"));
  const what = `${t(`activity.op.${plan.op}` as "activity.op.commit")}${plan.message ? `: ${plan.message}` : ""}`;
  const key = `undo.${plan.strategy}` as const;
  const effect = t(key, { oid: short(plan.target_oid), to: plan.checkout_to ?? short(plan.target_oid), branch: plan.branch ?? "HEAD" });
  const along = plan.also.length ? `\n${t("undo.also", { n: plan.also.length, names: named(plan.also) })}` : "";
  if (!(await confirmAction(`${t(redo ? "undo.redoAsk" : "undo.ask", { what })}\n${effect}${along}\n${t("undo.backup")}`, t(redo ? "undo.redo" : "undo.go"), false))) return;
  await doing(path, redo ? "redo" : "undo", () => (redo ? git.redoLastOperation(path, plan.head_oid) : git.undoLastOperation(path, plan.head_oid)));
}

export async function bisectStart(path: string, bad: { id: string; summary: string }, anchor: Anchor): Promise<void> {
  const good = await askName(t("bisect.goodName"), { anchor, confirmLabel: t("bisect.start") });
  if (!good) return;
  const start = (verdict: string, rev: string) => git.bisect(path, { kind: "start", verdict, rev });
  await doing(path, "bisect", async () => {
    await start("bad", bad.id);
    await git.bisect(path, { kind: "mark", verdict: "good", rev: good });
  });
  await showCandidate(path);
}

export async function bisectMark(path: string, verdict: "good" | "bad" | "skip", rev: string | null = null): Promise<void> {
  if (await doing(path, "bisect", () => git.bisect(path, { kind: "mark", verdict, rev }))) await showCandidate(path);
}

export const bisectReset = (path: string) => doing(path, "bisect", () => git.bisect(path, { kind: "reset" }));

async function showCandidate(path: string): Promise<void> {
  const bisect = snapshotOf(path)?.bisect;
  const oid = bisect?.first_bad ?? bisect?.candidate;
  if (oid) await reveal(path, oid);
}

// ---- files

export const stage = (path: string, files: string[]) => doing(path, "stage", () => git.stageFiles(path, files));
export const unstage = (path: string, files: string[]) => doing(path, "stage", () => git.unstageFiles(path, files));
export const stageAll = (path: string) => doing(path, "stage", () => git.stageAll(path));
export const unstageAll = (path: string) => doing(path, "stage", () => git.unstageAll(path));

/** Throws changes away. Before it, what there will be no copy of is said by name. */
export async function discard(path: string, files: string[]): Promise<void> {
  let kept;
  try {
    kept = await git.previewDiscard(path, files, false);
  } catch (error) {
    return complain(path, error);
  }
  if (kept.length === 0) return;
  const copies = keepsCopy();
  const lost = copies ? kept.filter((one) => one.missing) : kept;
  const news = kept.filter((one) => one.kind === "new").length;
  showPlan({
    title: kept.length === 1 ? t("discard.ask", { file: kept[0].path }) : t("discard.askMany", { n: kept.length }),
    confirmLabel: t("discard.go"),
    danger: true,
    view: () => ({
      steps: [{ text: t("discard.step"), detail: news ? t("discard.new", { n: news }) : undefined }],
      notes: lost.length === 0 ? [{ tone: "info", text: t("discard.copy") }] : [{ tone: "bad", text: copies ? t("discard.partCopy", { n: lost.length }) : t("discard.noCopy") }],
      items: [{ label: t("discard.files", { n: kept.length }), lines: kept.map((one) => ({ text: one.path, note: one.missing ? t(`discard.missing.${one.missing}` as "discard.missing.secret") : undefined })) }],
      mustRead: lost.length ? t("discard.read", { n: lost.length }) : undefined,
    }),
    run: async () => {
      let copy: Awaited<ReturnType<typeof git.discardChanges>> = null;
      if (await doing(path, "discard", async () => (copy = await git.discardChanges(path, files, copies)))) offerCopy(path, copy);
    },
  });
}

export function offerCopy(path: string, copy: { id: string } | null): void {
  if (copy) pushInfoToast(t("discard.done"), { label: t("recovery.restore"), run: () => void restoreCopy(path, copy.id, []) });
}

export async function restoreCopy(path: string, id: string, files: string[]): Promise<void> {
  await doing(path, "recover", async () => {
    const { written, beside } = await git.restoreRecovery(path, id, files);
    if (beside.length) pushWarningToast(t("recovery.beside", { files: beside.join(", ") }));
    else pushSuccessToast(t("recovery.restored", { n: written.length }));
  });
}

export async function ignore(path: string, pattern: string, shared: boolean): Promise<void> {
  let preview;
  try {
    preview = await git.previewIgnore(path, pattern, shared);
  } catch (error) {
    return complain(path, error);
  }
  if (preview.before === preview.after) return void blocked("ignore.already", { pattern });
  showPlan({
    title: t("ignore.title", { pattern }),
    confirmLabel: t("ignore.go"),
    view: () => ({
      steps: [{ text: t("ignore.step", { pattern, file: preview.file }), detail: t(shared ? "ignore.shared" : "ignore.local") }],
      notes: preview.tracked.length ? [{ tone: "warn", text: t("ignore.tracked", { n: preview.tracked.length }) }] : [],
      items: [
        { label: t("ignore.hides", { n: preview.hides.length }), lines: preview.hides.map((text) => ({ text })) },
        { label: t("ignore.result", { file: preview.file }), lines: preview.after.trimEnd().split("\n").slice(-12).map((text) => ({ text })) },
      ],
    }),
    run: () => doing(path, "ignore", () => git.addIgnoreRule(path, pattern, shared, preview.before)),
  });
}

export async function savePatch(path: string, oid: string): Promise<void> {
  try {
    const file = await git.savePatch(path, oid);
    if (file) pushSuccessToast(t("patch.saved", { file }));
  } catch (error) {
    pushErrorToast(error);
  }
}

export async function openWeb(path: string, what: { oid?: string; branch?: string }): Promise<void> {
  const remotes = snapshotOf(path)?.remotes ?? [];
  const remote = remotes.find((one) => what.branch?.startsWith(`${one.name}/`)) ?? remotes.find((one) => one.name === "origin") ?? remotes[0];
  if (!remote) return void blocked("error.no_remote", { it: "" });
  const branch = what.branch?.startsWith(`${remote.name}/`) ? what.branch.slice(remote.name.length + 1) : what.branch;
  await git.openOnWeb(path, remote.name, what.oid ?? null, branch ?? null).catch(pushErrorToast);
}

/** The page that begins it on the site, with the branch already chosen: the rest is written there. */
export async function pullRequest(path: string, name: string): Promise<void> {
  const snapshot = snapshotOf(path);
  const branch = snapshot?.branches.find((one) => !one.is_remote && one.name === name);
  const remote = snapshot?.remotes.find((one) => branch?.upstream?.startsWith(`${one.name}/`));
  if (!branch?.upstream || branch.upstream_gone || !remote) return void blocked("web.pullRequestFirst");
  await git.openPullRequest(path, remote.name, branch.upstream.slice(remote.name.length + 1)).catch(pushErrorToast);
}

export async function copyPatch(path: string, oid: string): Promise<void> {
  try {
    await copyText(await git.patchText(path, oid));
  } catch (error) {
    pushErrorToast(error);
  }
}

/** One that was copied somewhere else: it is pasted where it can be read before anything is done. */
export async function askPatch(path: string, anchor: Anchor): Promise<void> {
  const answer = await ask({ anchor, title: t("patch.pasteTitle"), confirmLabel: t("patch.see"), fields: [{ id: "text", label: t("patch.pasteHere"), long: true, raw: true }] });
  if (answer) await applyPatch(path, answer.values.text);
}

/** The patch of a file that is asked for, or the one in `text`. */
export async function applyPatch(path: string, text: string | null = null): Promise<void> {
  let patch;
  try {
    patch = await (text === null ? git.pickPatch(path) : git.pastePatch(path, text));
  } catch (error) {
    return complain(path, error);
  }
  if (!patch) return;
  const { file, stamp, files, refused, commits, noCommits } = patch;
  const n = commits.length;
  const branch = here(snapshotOf(path));
  const said = (why: string) => t("patch.refused", { why: why.split("\n")[0].replace(/^error: /, "") });
  const codes: Record<string, string> = { staged: t("patch.no.staged"), locked: t("error.branch_locked", { it: branch }), operation: t("why.operation"), empty: t("patch.no.empty") };
  const change = { label: t("files.title"), lines: files.map((one) => ({ text: one.additions === null ? one.path : `${one.path}  +${one.additions} −${one.deletions}` })) };
  showPlan({
    title: text === null ? t("patch.title", { file: baseName(file) }) : t("patch.pastedTitle"),
    confirmLabel: t("patch.go"),
    mode: n && (!noCommits || refused) ? "commits" : "files",
    modes: n ? [
      { value: "commits", label: t("patch.asCommits", { n }), hint: t("patch.asCommitsHint", { n }) },
      { value: "files", label: t("patch.asFiles"), hint: t("patch.asFilesHint") },
    ] : undefined,
    view: ({ mode }) => mode === "commits" ? {
      steps: [
        ...commits.slice(0, MAILS).map((one) => ({ text: one.subject, detail: t("patch.by", { author: one.author }) })),
        ...(n > MAILS ? [{ text: t("common.more", { n: n - MAILS }) }] : []),
      ],
      notes: [{ tone: "info", text: t("patch.commitsHint", { n, branch }) }],
      items: [change],
      blocked: noCommits && (codes[noCommits] ?? said(noCommits)),
    } : {
      steps: [{ text: t("patch.step", { n: files.length }), detail: t("patch.stepHint") }],
      items: [change],
      blocked: refused && said(refused),
    },
    run: async ({ mode }) => {
      const made = mode === "commits";
      if (await doing(path, "patch", () => (made ? git.commitPatch : git.applyPatch)(path, file, stamp))) pushSuccessToast(made ? t("patch.committed", { n, branch }) : t("patch.done", { n: files.length }));
    },
  });
}

/** How many commits of a patch are told one by one. */
const MAILS = 6;

/** The files as they were at a commit, over the ones in the folder. */
export async function restoreFiles(path: string, rev: string, files: string[]): Promise<void> {
  const names = { n: files.length, rev: short(rev) };
  const news = new Set(snapshotOf(path)?.status.untracked.map((one) => one.path));
  const changed = [...(snapshotOf(path)?.status.unstaged ?? []), ...(snapshotOf(path)?.status.staged ?? [])].filter((one) => files.includes(one.path)).length + files.filter((one) => news.has(one)).length;
  showPlan({
    title: t("file.restoreTitle", names),
    confirmLabel: t("file.restoreGo"),
    view: () => ({
      steps: [{ text: t("file.restoreStep", names), detail: t("file.restoreHint") }],
      notes: changed ? [{ tone: keepsCopy() ? "info" : "bad", text: t(keepsCopy() ? "discard.copy" : "discard.noCopy") }] : [],
      items: [{ label: t("files.title"), lines: files.map((text) => ({ text })) }],
    }),
    run: async () => {
      if (await doing(path, "discard", () => git.restoreFilesAt(path, rev, files, keepsCopy() && changed > 0))) pushSuccessToast(t("file.restored", names));
    },
  });
}

export async function saveFileAt(path: string, rev: string, file: string): Promise<void> {
  try {
    const to = await git.saveFileAt(path, rev, file);
    if (to) pushSuccessToast(t("file.saved", { file: to }));
  } catch (error) {
    complain(path, error);
  }
}

/** Deletes several branches here, having said which have something that is nowhere else. */
export function deleteBranches(path: string, branches: { name: string; oid: string; joined: string; worktree: string | null }[], onDone: () => void): void {
  const n = branches.length;
  const folders = branches.filter((one) => one.worktree);
  const lost = branches.filter((one) => one.joined === "none").length;
  showPlan({
    title: t("tidy.go", { n }), confirmLabel: t("tidy.go", { n }), danger: true,
    view: () => ({
      steps: [{ text: t("tidy.step", { n }) }],
      notes: [
        ...(lost ? [{ tone: "warn" as const, text: t("tidy.lost", { n: lost }) }] : []),
        ...(folders.length ? [{ tone: "warn" as const, text: t("tidy.folders", { n: folders.length }) }] : []),
      ],
      items: [{ label: t("tidy.list"), lines: branches.map((one) => ({ text: one.worktree ? `${one.name} — ${one.worktree}` : one.name })) }],
    }),
    run: async () => {
      const gone: typeof branches = [];
      const busy: typeof branches = [];
      await doing(path, "branch", async () => {
        for (const one of branches) {
          try {
            if (one.worktree) await git.removeWorktree(path, one.worktree, false);
          } catch (error) {
            // What is in it is in no commit: that is decided one by one.
            if (errorCode(error).code !== "worktree_dirty") throw error;
            busy.push(one);
            continue;
          }
          await git.deleteBranch(path, one.name, false);
          gone.push(one);
        }
      });
      onDone();
      if (busy.length) pushWarningToast(t("tidy.busy", { n: busy.length, names: named(busy) }));
      if (gone.length) pushSuccessToast(t("tidy.deleted", { n: gone.length }), { label: t("common.undo"), run: () => void doing(path, "branch", async () => {
        for (const one of gone) {
          await git.createBranch(path, one.name, one.oid, false);
          if (one.worktree) await git.addWorktree(path, one.worktree, one.name, false);
        }
      }).then(onDone) });
    },
  });
}
