import {
  Archive, ArchiveRestore, ArrowDown, ArrowUp, ArrowUpFromLine, Ban, Brush, Bug, Camera, Check, Combine, Copy, CopyPlus, Download, Eye, EyeOff, Focus, FolderOpen, FolderTree, GitBranchPlus, GitCommitHorizontal, GitMerge,
  GitPullRequestArrow, GitPullRequestCreate, Globe, Layers, Link, Lock, LockOpen, LogIn, PackagePlus, Pencil, PencilLine, RotateCcw, Scissors, Settings2, Star, StarOff, Tag, Trash2, Undo2,
} from "lucide-react";
import type { MenuItem } from "../components/common/ContextMenu";
import { offerItems } from "../components/graph/DragLayer";
import {
  addRemote, canRemove, copyPatch, bisectMark, bisectStart, bringStash, checkout, checkoutRemote, compare, currentPlace, deleteBranch, deleteRemoteBranch, deleteRemoteTag, deleteTag, detach, dropStash,
  editRemote, fetchAll, fetchBranch, pruneWorktrees, newBranch, newStash, newStashPart, newTag, pullRequest, newWorktree, openRebase, openWeb, planForce, planPick, planReset, planRevert, publish, push, pushTag, removeRemote, removeWorktree, renameBranch,
  renameRemote, renameStash, reviewPush, savePatch, setLocked, setUpstream, updateSubmodule, whyNotHere,
} from "../state/actions";
import { dropCommits, fixupInto, moveCommit, rewordCommit, squashCommits } from "../state/editHistory";
import { finishFlow, KINDS, kindOf, setUpFlow, startFlow } from "../state/flow";
import type { Translate } from "../state/languageStore";
import type { Anchor } from "../state/promptStore";
import { patch, repoState, setPrefs } from "../state/repoStore";
import { pushErrorToast } from "../state/toastStore";
import { planAbove } from "../state/stack";
import { useUiStore } from "../state/uiStore";
import type { BranchInfo, CommitInfo, RemoteInfo, Snapshot, StashInfo, SubmoduleInfo, TagInfo, WorktreeInfo } from "../types/domain";
import { copyText } from "./clipboard";
import { offers, type Place } from "./offers";
import * as git from "./tauri/commands";

/** The menus of what the graph and the panel of refs show: one per kind of thing, wherever it is pressed. */

interface Asked {
  path: string;
  snapshot: Snapshot;
  /** Where to ask for a name, if one is needed. */
  anchor: Anchor;
  t: Translate;
}

export const placeOf = {
  branch: (one: BranchInfo): Place => ({ kind: one.is_remote ? "remote" : "branch", name: one.name, full: one.full_ref, oid: one.target ?? "" }),
  tag: (one: TagInfo): Place => ({ kind: "tag", name: one.name, full: `refs/tags/${one.name}`, oid: one.target_oid }),
  stash: (one: StashInfo): Place => ({ kind: "stash", name: one.message, oid: one.oid }),
  commit: (one: Pick<CommitInfo, "id" | "short_id">): Place => ({ kind: "commit", name: one.short_id, oid: one.id }),
};

const copy = (text: string) => () => void copyText(text);

/** What it can do with the branch one is on: the same as dragging one on the other, both ways. */
function withCurrent({ path, snapshot, t }: Asked, place: Place, commits: CommitInfo[] = []): MenuItem[] {
  const current = currentPlace(snapshot);
  if (!current) return [];
  const list = [...offers(snapshot, current, place).filter((one) => one.id !== "publish"), ...offers(snapshot, place, current)];
  const seen = new Set<string>();
  return offerItems(path, list.filter((one) => {
    const key = one.id === "compare" ? "compare" : `${one.id}\n${one.from.name}\n${one.to.name}`;
    return !seen.has(key) && !!seen.add(key);
  }), t, commits);
}

/** Hiding and isolating: only what is seen changes, and it is undone in the same place. */
export function seeing({ path, t }: Asked, full: string, folder = false): MenuItem[] {
  const prefs = repoState(path)?.prefs;
  if (!prefs) return [];
  const { hidden, solo, favorites } = prefs;
  const flip = (list: string[]) => (list.includes(full) ? list.filter((one) => one !== full) : [...list, full]);
  return [
    { label: t(solo.includes(full) ? "refs.unsolo" : "refs.solo"), icon: Focus, separated: true, onClick: () => void setPrefs(path, { solo: flip(solo) }).catch(pushErrorToast) },
    { label: t(hidden.includes(full) ? "refs.show" : "refs.hide"), icon: hidden.includes(full) ? Eye : EyeOff, onClick: () => void setPrefs(path, { hidden: flip(hidden) }).catch(pushErrorToast) },
    ...(folder ? [] : [{ label: t(favorites.includes(full) ? "refs.unstar" : "refs.star"), icon: favorites.includes(full) ? StarOff : Star, onClick: () => void setPrefs(path, { favorites: flip(favorites) }).catch(pushErrorToast) }]),
  ];
}

export function branchMenu(asked: Asked, branch: BranchInfo): MenuItem[] {
  const { path, snapshot, anchor, t } = asked;
  const place = placeOf.branch(branch);
  const from = { rev: branch.full_ref, name: branch.name };
  if (branch.is_remote) {
    return [
      { label: t("branch.checkoutRemote"), icon: LogIn, onClick: () => void checkoutRemote(path, branch.name) },
      { label: t("branch.newFrom", { from: branch.name }), icon: GitBranchPlus, onClick: () => void newBranch(path, anchor, from) },
      { label: t("worktree.newFrom", { from: branch.name }), icon: FolderTree, onClick: () => void newWorktree(path, anchor, from) },
      ...withCurrent(asked, place).map((one, i) => ({ ...one, separated: i === 0 || one.separated })),
      ...seeing(asked, branch.full_ref),
      { label: t("common.copyName"), icon: Copy, separated: true, onClick: copy(branch.name) },
      { label: t("web.open"), icon: Globe, onClick: () => void openWeb(path, { branch: branch.name }) },
      { label: t("branch.deleteRemote"), icon: Trash2, danger: true, separated: true, onClick: () => void deleteRemoteBranch(path, branch.name) },
    ];
  }
  const locked = branch.is_locked;
  const folder = snapshot.worktrees.find((one) => one.branch === branch.name && !one.is_current);
  const removable = !branch.worktree || (!!folder && canRemove(folder));
  return [
    ...(branch.is_head ? [] : [{ label: t("branch.checkout", { branch: branch.name }), icon: Check, onClick: () => void checkout(path, branch.name) }]),
    // From the one it is on, the toolbar does it.
    ...(branch.is_head ? [] : [{ label: t("branch.newFrom", { from: branch.name }), icon: GitBranchPlus, onClick: () => void newBranch(path, anchor, from) }]),
    { label: t("worktree.newFrom", { from: branch.name }), icon: FolderTree, disabled: branch.is_head || !!branch.worktree, onClick: () => void newWorktree(path, anchor, from) },
    ...(kindOf(snapshot.flow, branch.name) ? [{ label: t("flow.finish", { branch: branch.name }), icon: GitMerge, separated: true, onClick: () => void finishFlow(path, branch.name) }] : []),
    ...withCurrent(asked, place).map((one, i) => ({ ...one, separated: i === 0 || one.separated })),
    { label: t("stack.menu"), icon: Layers, onClick: () => void planAbove(path, branch.name) },
    { label: branch.upstream ? t("push.normal", { branch: branch.name }) : t("push.publish", { branch: branch.name }), icon: ArrowUpFromLine, separated: true, disabled: snapshot.remotes.length === 0, onClick: () => void push(path, branch.name) },
    { label: t("push.review"), icon: Eye, disabled: snapshot.remotes.length === 0, onClick: () => void reviewPush(path, branch.name) },
    ...(branch.upstream ? [{ label: t("push.replace"), icon: RotateCcw, danger: true, onClick: () => void planForce(path, branch.name) }] : [{ label: t("push.elsewhere"), icon: ArrowUpFromLine, disabled: snapshot.remotes.length === 0, onClick: () => void publish(path, branch.name) }]),
    ...(branch.upstream && !branch.upstream_gone ? [{ label: t("fetch.of", { remote: branch.upstream }), icon: Download, onClick: () => void fetchBranch(path, branch.name) }] : []),
    { label: t("branch.upstream"), icon: Link, onClick: () => void setUpstream(path, branch.name, anchor) },
    ...seeing(asked, branch.full_ref),
    { label: t("common.copyName"), icon: Copy, separated: true, onClick: copy(branch.name) },
    { label: t("web.pullRequest"), icon: GitPullRequestCreate, disabled: !branch.upstream || branch.upstream_gone, note: branch.upstream ? undefined : t("web.pullRequestFirst"), onClick: () => void pullRequest(path, branch.name) },
    { label: t("web.open"), icon: Globe, disabled: !branch.upstream, onClick: () => void openWeb(path, { branch: branch.upstream ?? undefined }) },
    { label: t("branch.rename"), icon: Pencil, disabled: locked, onClick: () => void renameBranch(path, branch.name, anchor) },
    { label: t(locked ? "branch.unlock" : "branch.lock"), icon: locked ? LockOpen : Lock, disabled: locked && branch.lock_source === "rule", note: locked && branch.lock_source === "rule" ? t("branch.byRule") : undefined, onClick: () => void setLocked(path, branch.name, !locked) },
    { label: t(folder ? "branch.deleteBoth" : "branch.delete"), icon: Trash2, danger: true, separated: true, disabled: branch.is_head || locked || !removable, note: branch.is_head ? t("branch.deleteHere") : undefined, onClick: () => void deleteBranch(path, branch.name) },
  ];
}

export function tagMenu(asked: Asked, tag: TagInfo): MenuItem[] {
  const { path, snapshot, anchor, t } = asked;
  const full = `refs/tags/${tag.name}`;
  return [
    { label: t("branch.newFrom", { from: tag.name }), icon: GitBranchPlus, onClick: () => void newBranch(path, anchor, { rev: full, name: tag.name }) },
    { label: t("head.detachTo", { to: tag.name }), icon: GitCommitHorizontal, onClick: () => void detach(path, full, tag.name) },
    ...withCurrent(asked, placeOf.tag(tag)).map((one, i) => ({ ...one, separated: i === 0 || one.separated })),
    { label: t("tag.push"), icon: ArrowUpFromLine, separated: true, disabled: snapshot.remotes.length === 0, onClick: () => void pushTag(path, tag.name) },
    ...seeing(asked, full),
    { label: t("common.copyName"), icon: Copy, separated: true, onClick: copy(tag.name) },
    { label: t("tag.delete"), icon: Trash2, danger: true, separated: true, onClick: () => void deleteTag(path, tag.name) },
    { label: t("tag.deleteRemote"), icon: Trash2, danger: true, disabled: snapshot.remotes.length === 0, onClick: () => void deleteRemoteTag(path, tag.name) },
  ];
}

export function stashMenu({ path, snapshot, anchor, t }: Asked, stash: StashInfo): MenuItem[] {
  const why = whyNotHere(snapshot);
  const note = why ? t(why.text, why.params) : undefined;
  return [
    { label: t("stash.apply"), icon: ArchiveRestore, disabled: !!why, note, onClick: () => void bringStash(path, stash.oid, "apply") },
    { label: t("stash.pop"), icon: ArchiveRestore, disabled: !!why, onClick: () => void bringStash(path, stash.oid, "pop") },
    { label: t("branch.fromStash"), icon: GitBranchPlus, disabled: !stash.base_id, onClick: () => void newBranch(path, anchor, { rev: stash.base_id!, name: stash.base_id!.slice(0, 7) }) },
    { label: t("common.rename"), icon: Pencil, separated: true, onClick: () => void renameStash(path, stash, anchor) },
    { label: t("patch.save"), icon: Download, onClick: () => void savePatch(path, stash.oid) },
    { label: t("common.copyHash"), icon: Copy, onClick: copy(stash.oid) },
    { label: t("stash.drop"), icon: Trash2, danger: true, separated: true, onClick: () => void dropStash(path, stash) },
  ];
}

/** One commit, or several picked together: what is applied goes from the oldest to the newest. */
export function commitMenu(asked: Asked, commits: CommitInfo[]): MenuItem[] {
  const { path, snapshot, anchor, t } = asked;
  const current = currentPlace(snapshot);
  const many = commits.length > 1;
  const [one] = commits;
  const oldestFirst = [...commits].reverse();
  const place: Place = many ? { kind: "commits", name: t("commit.many", { n: commits.length }), oids: oldestFirst.map((c) => c.id) } : placeOf.commit(one);
  const branch = snapshot.status.current_branch ?? "HEAD";
  const why = whyNotHere(snapshot);
  const cannot = { disabled: !!why, note: why ? t(why.text, why.params) : undefined };
  const pick: MenuItem = { label: t("pick.on", { n: commits.length, branch }), icon: CopyPlus, ...cannot, onClick: () => current && void planPick(path, place.kind === "commits" ? place.oids : [one.id], current, oldestFirst) };
  const revert: MenuItem = { label: t("revert.these", { n: commits.length }), icon: Undo2, disabled: !!why, onClick: () => void planRevert(path, commits) };
  if (!current) pick.disabled = true;
  if (many) {
    return [
      ...(commits.length > 2 && inARow(commits) ? [{ label: t("compare.together"), icon: Eye, onClick: () => compare(path, commits[commits.length - 1].parent_ids[0], commits[0].id) }] : []),
      ...(commits.length === 2 ? [{ label: t("compare.two"), icon: Eye, onClick: () => compare(path, commits[1].id, commits[0].id) }] : []),
      pick, revert,
      { label: t("edit.squashMany", { n: commits.length }), icon: Combine, separated: true, ...cannot, onClick: () => void squashCommits(path, commits, anchor) },
      { label: t("edit.dropGo", { n: commits.length }), icon: Scissors, danger: true, ...cannot, onClick: () => void dropCommits(path, commits) },
      { label: t("common.copyHashes"), icon: Copy, separated: true, onClick: copy(commits.map((c) => c.id).join("\n")) },
    ];
  }
  const { bisect } = snapshot;
  return [
    { label: t("branch.newHere"), icon: GitBranchPlus, onClick: () => void newBranch(path, anchor, { rev: one.id, name: one.short_id }) },
    { label: t("tag.newHere"), icon: Tag, onClick: () => void newTag(path, anchor, { oid: one.id, name: one.short_id }) },
    { label: t("head.detachTo", { to: one.short_id }), icon: GitCommitHorizontal, onClick: () => void detach(path, one.id, one.short_id) },
    { ...pick, separated: true },
    revert,
    ...(current ? offerItems(path, offers(snapshot, current, place).filter((o) => o.id === "rebase"), t) : []),
    {
      label: t("edit.title"), icon: PencilLine, ...cannot, onClick: () => {},
      children: [
        { label: t("edit.reword"), icon: Pencil, onClick: () => void rewordCommit(path, one, anchor) },
        { label: t("edit.fixup"), icon: PackagePlus, disabled: snapshot.status.staged.length === 0, note: snapshot.status.staged.length === 0 ? t("edit.nothingStaged") : undefined, onClick: () => void fixupInto(path, one) },
        { label: t("edit.squash"), icon: Combine, onClick: () => void squashCommits(path, [one], anchor) },
        { label: t("edit.up"), icon: ArrowUp, separated: true, disabled: snapshot.status.head_oid === one.id, onClick: () => void moveCommit(path, one, 1) },
        { label: t("edit.down"), icon: ArrowDown, onClick: () => void moveCommit(path, one, -1) },
        { label: t("edit.drop"), icon: Scissors, danger: true, onClick: () => void dropCommits(path, [one]) },
        { label: t("rebase.interactive"), icon: GitPullRequestArrow, separated: true, onClick: () => openRebase(path, one.id) },
      ],
    },
    { label: t("reset.here", { branch }), icon: RotateCcw, danger: true, disabled: !!why || snapshot.status.head_oid === one.id, onClick: () => void planReset(path, one) },
    { label: t("compare.withHead", { branch }), icon: Eye, separated: true, disabled: snapshot.status.head_oid === one.id, onClick: () => compare(path, one.id, snapshot.status.head_oid ?? "HEAD") },
    ...(bisect.active
      ? (["good", "bad", "skip"] as const).map((verdict, i): MenuItem => ({ label: t(`bisect.mark.${verdict}`), icon: verdict === "skip" ? Ban : Bug, separated: i === 0, onClick: () => void bisectMark(path, verdict, one.id) }))
      : [{ label: t("bisect.from"), icon: Bug, separated: true, disabled: !!snapshot.operation.kind, onClick: () => void bisectStart(path, one, anchor) }]),
    { label: t("common.copyHash"), icon: Copy, separated: true, onClick: copy(one.id) },
    { label: t("common.copyMessage"), icon: Copy, onClick: copy(one.summary) },
    { label: t("patch.save"), icon: Download, onClick: () => void savePatch(path, one.id) },
    { label: t("patch.copy"), icon: Copy, disabled: one.parent_ids.length > 1, onClick: () => void copyPatch(path, one.id) },
    { label: t("web.open"), icon: Globe, disabled: snapshot.remotes.length === 0, onClick: () => void openWeb(path, { oid: one.id }) },
  ];
}

/** Each one is the parent of the one over it: together they are one change. */
const inARow = (commits: CommitInfo[]) => commits.every((one, i) => i === commits.length - 1 ? one.parent_ids.length > 0 : one.parent_ids[0] === commits[i + 1].id);

/** What is about the local branches as a whole. */
export function branchesMenu({ path, snapshot, anchor, t }: Asked): MenuItem[] {
  const { flow } = snapshot;
  const current = snapshot.status.current_branch;
  const setUp: MenuItem = { label: t("flow.setUp"), icon: Settings2, separated: true, onClick: () => void setUpFlow(path, anchor) };
  return [
    { label: t("tidy.menu"), icon: Brush, onClick: () => patch(path, { centre: { kind: "tidy" } }) },
    ...(flow ? [
      ...KINDS.map((kind, i): MenuItem => ({ label: t(`flow.start.${kind}`), icon: GitBranchPlus, separated: i === 0, onClick: () => void startFlow(path, kind, anchor) })),
      ...(current && kindOf(flow, current) ? [{ label: t("flow.finish", { branch: current }), icon: GitMerge, onClick: () => void finishFlow(path, current) }] : []),
    ] : []),
    setUp,
  ];
}

export function stashesMenu({ path, snapshot, anchor, t }: Asked): MenuItem[] {
  const { staged, unstaged, untracked } = snapshot.status;
  return [
    { label: t("stash.new"), icon: Archive, disabled: staged.length + unstaged.length + untracked.length === 0, onClick: () => void newStash(path, anchor) },
    { label: t("stash.staged"), icon: PackagePlus, disabled: staged.length === 0, onClick: () => void newStashPart(path, anchor, "staged") },
    { label: t("stash.snapshot"), icon: Camera, disabled: staged.length + unstaged.length === 0, onClick: () => void newStashPart(path, anchor, "snapshot") },
  ];
}

export function remoteMenu(asked: Asked, remote: RemoteInfo): MenuItem[] {
  const { path, anchor, t } = asked;
  return [
    { label: t("fetch.of", { remote: remote.name }), icon: Download, onClick: () => void fetchAll(path, remote.name) },
    { label: t("remote.url"), icon: Link, onClick: () => void editRemote(path, remote, anchor) },
    { label: t("common.rename"), icon: Pencil, onClick: () => void renameRemote(path, remote, anchor) },
    { label: t("remote.copy"), icon: Copy, onClick: copy(remote.url) },
    { label: t("remote.add"), icon: GitBranchPlus, onClick: () => void addRemote(path, anchor) },
    ...seeing(asked, `refs/remotes/${remote.name}/`, true),
    { label: t("remote.remove"), icon: Trash2, danger: true, separated: true, onClick: () => void removeRemote(path, remote) },
  ];
}

export function worktreeMenu({ path, t }: Asked, worktree: WorktreeInfo): MenuItem[] {
  return [
    { label: t("common.open"), icon: FolderOpen, disabled: worktree.is_current || worktree.prunable, onClick: () => void useUiStore.getState().openRepo(worktree.path) },
    { label: t("repo.window"), icon: FolderTree, disabled: worktree.prunable, onClick: () => void git.openWindow(worktree.path).catch(pushErrorToast) },
    { label: t("repo.reveal"), icon: FolderOpen, disabled: worktree.prunable, onClick: () => void git.revealPath(worktree.path).catch(pushErrorToast) },
    { label: t("repo.copyPath"), icon: Copy, onClick: copy(worktree.path) },
    ...(worktree.prunable ? [{ label: t("worktree.prune"), icon: Trash2, separated: true, onClick: () => void pruneWorktrees(path) }] : []),
    { label: t("worktree.remove"), icon: Trash2, danger: true, separated: true, disabled: worktree.is_main || worktree.is_current || worktree.locked || worktree.prunable, note: worktree.locked ? t("worktree.locked") : undefined, onClick: () => void removeWorktree(path, worktree) },
    ...(worktree.branch && canRemove(worktree) ? [{ label: t("branch.deleteBoth"), icon: Trash2, danger: true, onClick: () => void deleteBranch(path, worktree.branch!) }] : []),
  ];
}

export function submoduleMenu({ path, t }: Asked, submodule: SubmoduleInfo): MenuItem[] {
  return [
    { label: t("common.open"), icon: FolderOpen, disabled: !submodule.initialized, onClick: () => void useUiStore.getState().openRepo(submodule.abs_path) },
    { label: t(submodule.initialized ? "submodule.update" : "submodule.init"), icon: Download, onClick: () => void updateSubmodule(path, submodule.path) },
    { label: t("repo.copyPath"), icon: Copy, onClick: copy(submodule.abs_path) },
  ];
}

export function stashOf(snapshot: Snapshot, oid: string): StashInfo | undefined {
  return snapshot.stashes.find((one) => one.oid === oid);
}

