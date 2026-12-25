import type { BranchInfo, Snapshot } from "../types/domain";
import type { TextKey } from "./i18n/texts";

/** A place in the history with a name: what is dragged, dropped on, and acted upon. */
export type Place =
  | { kind: "branch"; name: string; full: string; oid: string }
  | { kind: "remote"; name: string; full: string; oid: string }
  | { kind: "tag"; name: string; full: string; oid: string }
  | { kind: "commit"; name: string; oid: string }
  | { kind: "commits"; name: string; oids: string[] }
  | { kind: "stash"; name: string; oid: string };

export type OfferId = "rebase" | "merge" | "advance" | "publish" | "cherry-pick" | "stash-apply" | "compare";

export interface Offer {
  id: OfferId;
  from: Place;
  to: Place;
  /** What it would do, in full: «Rebasar feature/pagos sobre main». */
  text: TextKey;
  params: Record<string, string | number>;
  /** Why it cannot be done now, and what to do about it. */
  blocked: { text: TextKey; params: Record<string, string> } | null;
}

export const branchOf = (snapshot: Snapshot, place: Place): BranchInfo | null =>
  place.kind === "branch" ? (snapshot.branches.find((one) => !one.is_remote && one.name === place.name) ?? null) : null;

/** The revision that names it to git, with no room for another of the same name. */
export const revOf = (place: Place): string => ("full" in place ? place.full : place.kind === "commits" ? place.oids[0] : place.oid);

type Why = Offer["blocked"];

/** What stops a branch from being written to. */
export function whyNot(snapshot: Snapshot, branch: BranchInfo | null): Why {
  if (snapshot.operation.kind) return { text: "why.operation", params: {} };
  if (!branch) return null;
  if (branch.is_locked) return { text: branch.lock_source === "rule" ? "why.rule" : "why.locked", params: { branch: branch.name } };
  if (branch.worktree && !branch.is_head) return { text: "why.worktree", params: { branch: branch.name, path: branch.worktree } };
  return null;
}

const samePlace = (a: Place, b: Place) => ("full" in a && "full" in b ? a.full === b.full : a.kind === b.kind && revOf(a) === revOf(b));

/**
 * What may be done by leaving `from` on `to`. Only a list: nothing is done by dropping. What makes no
 * sense at all is left out; what does and cannot be done now is there, saying why.
 */
export function offers(snapshot: Snapshot, from: Place, to: Place): Offer[] {
  if (samePlace(from, to)) return [];
  const list: Offer[] = [];
  const add = (id: OfferId, text: TextKey, params: Offer["params"], blocked: Why) => list.push({ id, from, to, text, params, blocked });
  const target = branchOf(snapshot, to);
  const names = { from: from.name, to: to.name };

  if (from.kind === "stash") {
    if (to.kind === "branch" || to.kind === "commit") {
      const here = snapshot.status.current_branch;
      const onHead = to.kind === "branch" ? target?.is_head : to.oid === snapshot.status.head_oid;
      add("stash-apply", "offer.stash", { from: from.name, to: here ?? "HEAD" }, onHead ? whyNot(snapshot, null) : { text: "why.stashHere", params: { branch: here ?? "HEAD" } });
    }
    return list;
  }
  if (from.kind === "commit" || from.kind === "commits") {
    const count = from.kind === "commits" ? from.oids.length : 1;
    if (to.kind === "branch") add("cherry-pick", "offer.cherryPick", { ...names, n: count }, whyNot(snapshot, target));
    else if (to.kind === "remote") add("cherry-pick", "offer.cherryPick", { ...names, n: count }, { text: "why.remote", params: { branch: to.name } });
    if (count === 1 && to.kind !== "commits" && to.kind !== "stash") add("compare", "offer.compare", names, null);
    return list;
  }

  const source = branchOf(snapshot, from);
  if (from.kind === "branch" && to.kind !== "stash" && to.kind !== "commits") {
    add("rebase", "offer.rebase", names, whyNot(snapshot, source) ?? (from.oid === revOid(to) ? { text: "why.same", params: { from: from.name, to: to.name } } : null));
  }
  if (to.kind === "branch") {
    const same: Why = from.oid === to.oid ? { text: "why.same", params: { from: from.name, to: to.name } } : null;
    if (target?.upstream === from.name && target.behind > 0 && target.ahead === 0) {
      add("advance", "offer.advance", { ...names, n: target.behind }, whyNot(snapshot, target));
    }
    add("merge", "offer.merge", names, whyNot(snapshot, target) ?? same);
  } else if (to.kind === "remote") {
    if (source && (source.upstream === to.name || to.name.endsWith(`/${source.name}`))) {
      add("publish", "offer.publish", names, source.ahead === 0 && source.upstream ? { text: "why.nothingToPush", params: { branch: source.name } } : null);
    } else {
      add("merge", "offer.merge", names, { text: "why.remote", params: { branch: to.name } });
    }
  }
  if (to.kind !== "stash" && to.kind !== "commits") add("compare", "offer.compare", names, null);
  return list;
}

const revOid = (place: Place) => (place.kind === "commits" ? place.oids[0] : place.oid);
