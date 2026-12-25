import { firstTouched, move, toRows, toSteps, type PlanRow } from "../lib/rebasePlan";
import * as git from "../lib/tauri/commands";
import type { CommitInfo, PlanCommit } from "../types/domain";
import { blocked, bringParked, complain, doing, foresee, headBranch, here, keepsCopy, park, parkStep, snapshotOf, stashNote, tracked, whyNotHere } from "./actions";
import { translate as t } from "./languageStore";
import { patch, repoState } from "./repoStore";
import { carrying, inside, named, rewritten } from "./stack";
import { showPlan, type PlanAnswers, type PlanNote } from "./planStore";
import { ask, type Anchor } from "./promptStore";

/** Changing what is already written without going through the whole plan: one thing, said in one go. */

/** As many as the comparison of two commits tells one by one. */
const FAR = 300;

interface Change {
  /** Those it is about. The oldest says where the rewriting begins. */
  commits: CommitInfo[];
  /** How many before the oldest one it needs too. */
  before?: number;
  title: string;
  go: string;
  step: string;
  danger?: boolean;
  arrange: (rows: PlanRow[]) => PlanRow[] | null;
}

/** The commits from the parent of the oldest to where the branch is, oldest first; or nothing, having said why. */
async function range(path: string, commits: CommitInfo[], before: number): Promise<{ base: string; list: CommitInfo[]; head: string } | null> {
  const snapshot = snapshotOf(path);
  const head = snapshot?.status.head_oid;
  if (!snapshot || !head) return null;
  const why = whyNotHere(snapshot);
  if (why) return blocked(why.text, why.params) || null;
  let base = commits[commits.length - 1].parent_ids[0];
  for (let i = 0; i < before && base; i++) base = (await git.getCommit(path, base)).parents[0]?.oid;
  if (!base) return blocked("edit.first") || null;
  const relation = await git.compareRefs(path, base, head);
  if (relation.fromCount > 0) return blocked("edit.notHere") || null;
  if (relation.toCount > FAR) return blocked("edit.far", { n: String(FAR) }) || null;
  const list = [...relation.onlyTo].reverse();
  if (list.some((one) => one.parent_ids.length > 1)) return blocked("error.rebase_merges") || null;
  if (!commits.every((one) => list.some((other) => other.id === one.id))) return blocked("edit.notHere") || null;
  return { base, list, head };
}

const asPlan = (commits: CommitInfo[]) => toRows(commits.map((one): PlanCommit => ({ ...one, message: one.summary })));

/** What the one chosen has become, among those written again, oldest first; or nothing, if it was left out. */
export function landed(rows: PlanRow[], id: string, after: string[]): string | null {
  let at = -1;
  for (const row of rows) {
    if (row.action === "pick" || row.action === "reword") at++;
    if (row.commit.id === id) return row.action === "drop" ? null : (after[at] ?? null);
  }
  return null;
}

/** The commit on show goes on being shown, as it is now. */
async function follow(path: string, base: string, rows: PlanRow[]): Promise<void> {
  const selection = repoState(path)?.selection;
  if (selection?.kind !== "commit" || !rows.some((one) => one.commit.id === selection.oid)) return;
  const after = await git.compareRefs(path, base, "HEAD").then((now) => now.onlyTo.map((one) => one.id).reverse(), () => null);
  const oid = after && landed(rows, selection.oid, after);
  patch(path, { selection: oid ? { kind: "commit", oid } : { kind: "working" }, picked: oid ? [oid] : [] });
}

async function rewrite(path: string, change: Change): Promise<void> {
  let found;
  let local: Set<string> | null = null;
  try {
    found = await range(path, change.commits, change.before ?? 0);
    if (found && headBranch(path)?.upstream) local = new Set((await git.listUnpushedCommits(path)).map((one) => one.id));
  } catch (error) {
    return complain(path, error);
  }
  if (!found) return;
  const { base, list, head } = found;
  const rows = change.arrange(asPlan(list));
  if (!rows) return void blocked("edit.edge");
  const branch = here(snapshotOf(path));
  const touched = firstTouched(rows);
  const again = rows.length - touched;
  const published = local ? rows.slice(touched).filter((one) => !local.has(one.commit.id)).length : 0;
  // Only when they are in another order, or some are not there, can they get in each other's way.
  const kept = rows.filter((one) => one.action !== "drop");
  const same = kept.length === rows.length && kept.every((one, i) => one.was === i + 1);
  const foreseen = same ? { notes: [], items: [], bad: false } : await foresee(path, base, kept.map((one) => one.commit.id), "pick");
  // The branches on what is written again are of the same work: they go with it.
  const along = inside(snapshotOf(path), list.slice(touched), branch);
  const carried = carrying(along);
  const run = async ({ stash, carry }: Pick<PlanAnswers, "stash" | "carry">) => {
    const go = carry && kept.length ? along.go : [];
    const done = await doing(path, "rebase", async () => {
      if (stash) await park(path, t("stash.before", { op: change.title }));
      // With none left there is nothing to write again: the branch goes back to where they began.
      if (kept.length === 0) return git.resetToCommit(path, base, "hard", head, keepsCopy());
      const real = change.arrange(toRows(await git.rebasePlan(path, base)));
      if (real) await git.rebaseInteractive(path, base, toSteps(real), head, null, go.map((one) => one.name));
    });
    if (!done) return;
    await follow(path, base, rows);
    if (stash) await bringParked(path);
    await rewritten(path, `${t("edit.done", { branch })}${go.length ? `. ${t("stack.along", { n: go.length, names: named(go) })}` : ""}`, branch);
  };
  const stash = stashNote(path, t("rebase.stashWhy"));
  // Nobody else has it, nothing is in the way and it can be undone: it was already asked for.
  if (!change.danger && !published && !stash && !foreseen.bad && carried.notes.length === 0) return run({ stash: false, carry: true });
  const notes: PlanNote[] = [{ tone: "info", text: t("undo.backup") }, ...foreseen.notes, ...carried.notes];
  if (published) notes.push({ tone: "warn", text: t("rebase.published", { n: published }) });
  showPlan({
    title: change.title, confirmLabel: change.go, danger: change.danger, stash,
    view: (answers) => ({
      steps: [
        ...parkStep(answers.stash),
        { text: change.step, detail: t("edit.after", { n: again, branch }) },
        ...(answers.stash ? [{ text: t("edit.giveBack") }] : []),
      ],
      notes, items: foreseen.items, carry: kept.length ? carried.ask : undefined,
      lists: change.danger ? [{ label: t("edit.dropList", { n: change.commits.length }), commits: change.commits }] : [],
      blocked: tracked(snapshotOf(path)) && !answers.stash ? t("rebase.dirty") : null,
    }),
    run,
  });
}

export async function rewordCommit(path: string, commit: CommitInfo, anchor: Anchor): Promise<void> {
  let whole;
  try {
    if (!(await range(path, [commit], 0))) return;
    whole = await git.getCommit(path, commit.id);
  } catch (error) {
    return complain(path, error);
  }
  const before = whole.message.trim();
  const answer = await ask({ anchor, title: t("edit.rewordOf", { oid: commit.short_id }), confirmLabel: t("edit.rewordGo"), fields: [{ id: "message", label: t("edit.message"), initial: before, long: true }] });
  if (!answer || answer.values.message === before) return;
  await rewrite(path, {
    commits: [commit], title: t("edit.rewordOf", { oid: commit.short_id }), go: t("edit.rewordGo"), step: t("edit.rewordStep", { oid: commit.short_id }),
    arrange: (rows) => rows.map((one) => (one.commit.id === commit.id ? { ...one, action: "reword", message: answer.values.message } : one)),
  });
}

/** Makes one of several, newest first as they come; with only one, of it and the one before. */
export async function squashCommits(path: string, commits: CommitInfo[], anchor: Anchor): Promise<void> {
  const alone = commits.length === 1;
  let messages: string[];
  const chosen = new Set(commits.map((one) => one.id));
  try {
    const found = await range(path, commits, alone ? 1 : 0);
    if (!found) return;
    if (alone) chosen.add(found.list[0].id);
    messages = await Promise.all(found.list.filter((one) => chosen.has(one.id)).map(async (one) => (await git.getCommit(path, one.id)).message.trim()));
  } catch (error) {
    return complain(path, error);
  }
  const n = chosen.size;
  const answer = await ask({ anchor, title: t("edit.squashOf", { n }), confirmLabel: t("edit.squashGo", { n }), fields: [{ id: "message", label: t("edit.message"), initial: messages.join("\n\n"), long: true }] });
  if (!answer) return;
  await rewrite(path, {
    commits, before: alone ? 1 : 0, title: t("edit.squashOf", { n }), go: t("edit.squashGo", { n }), step: t("edit.squashStep", { n }),
    arrange: (rows) => joined(rows, chosen, answer.values.message),
  });
}

/** Those chosen, one after another where the first of them is; the last one says what all of them say. */
export function joined(rows: PlanRow[], chosen: ReadonlySet<string>, message: string): PlanRow[] {
  const mine = rows.filter((one) => chosen.has(one.commit.id));
  const at = rows.indexOf(mine[0]);
  const rest = rows.filter((one) => !chosen.has(one.commit.id));
  const group = mine.map((one, i): PlanRow => (i === 0 ? one : { ...one, action: "squash", message: i === mine.length - 1 ? message : one.commit.message }));
  return [...rest.slice(0, at), ...group, ...rest.slice(at)];
}

export async function moveCommit(path: string, commit: CommitInfo, by: 1 | -1): Promise<void> {
  await rewrite(path, {
    commits: [commit], before: by < 0 ? 1 : 0, title: t("edit.moveOf", { oid: commit.short_id }), go: t("edit.moveGo"), step: t(by > 0 ? "edit.upStep" : "edit.downStep", { oid: commit.short_id }),
    arrange: (rows) => {
      const at = rows.findIndex((one) => one.commit.id === commit.id);
      const next = move(rows, at, at + by);
      return next === rows ? null : next;
    },
  });
}

export async function dropCommits(path: string, commits: CommitInfo[]): Promise<void> {
  const chosen = new Set(commits.map((one) => one.id));
  const names = { n: commits.length, branch: here(snapshotOf(path)) };
  await rewrite(path, {
    commits, danger: true, title: t("edit.dropOf", names), go: t("edit.dropGo", names), step: t("edit.dropStep", names),
    arrange: (rows) => rows.map((one) => (chosen.has(one.commit.id) ? { ...one, action: "drop" } : one)),
  });
}

/** What is staged goes into a commit that is already written, as if it had been there from the start. */
export async function fixupInto(path: string, commit: CommitInfo): Promise<void> {
  const snapshot = snapshotOf(path);
  const files = snapshot?.status.staged.length ?? 0;
  if (!snapshot || !files) return void blocked("edit.nothingStaged");
  let found;
  let local: Set<string> | null = null;
  let whole;
  try {
    found = await range(path, [commit], 0);
    if (!found) return;
    whole = await git.getCommit(path, commit.id);
    if (headBranch(path)?.upstream) local = new Set((await git.listUnpushedCommits(path)).map((one) => one.id));
  } catch (error) {
    return complain(path, error);
  }
  const { base, list } = found;
  const branch = here(snapshot);
  const at = list.findIndex((one) => one.id === commit.id);
  const published = local ? list.slice(at).filter((one) => !local.has(one.id)).length : 0;
  const names = { oid: commit.short_id, n: files, name: commit.summary };
  const along = inside(snapshot, list.slice(at), branch);
  const carried = carrying(along);
  showPlan({
    title: t("edit.fixupOf", names), confirmLabel: t("edit.fixupGo"),
    view: () => ({
      carry: carried.ask,
      steps: [{ text: t("edit.fixupStep", names), detail: t("edit.after", { n: list.length - at, branch }) }],
      notes: [{ tone: "info", text: t("undo.backup") }, ...(published ? [{ tone: "warn" as const, text: t("rebase.published", { n: published }) }] : []), ...carried.notes],
    }),
    run: async ({ carry }) => {
      const go = carry ? along.go : [];
      let parked = false;
      let written: PlanRow[] = [];
      const done = await doing(path, "rebase", async () => {
        const now = await git.getRepoStatus(path);
        const target = { branch: now.current_branch, headOid: now.head_oid, indexVersion: now.index_version };
        // The message is the one of the commit it goes into: a hook that reads messages accepts it, and it is not kept.
        const made = await git.commit(path, { message: whole.message, target, amend: at === list.length - 1, accepted: null });
        if (at === list.length - 1) return;
        const left = await git.getRepoStatus(path);
        if (left.unstaged.length + left.untracked.length > 0) {
          await park(path, t("stash.before", { op: t("edit.fixupOf", names) }));
          parked = true;
        }
        const rows = toRows(await git.rebasePlan(path, base));
        const to = rows.findIndex((one) => one.commit.id === commit.id) + 1;
        const next = move(rows, rows.length - 1, to).map((one): PlanRow => (one.commit.id === made ? { ...one, action: "fixup" } : one));
        await git.rebaseInteractive(path, base, toSteps(next), made, null, go.map((one) => one.name));
        written = next;
      });
      if (!done) return;
      await follow(path, base, written.length ? written : toRows(list.map((one) => ({ ...one, message: one.summary }))));
      if (parked) await bringParked(path);
      await rewritten(path, t("edit.done", { branch }), branch);
    },
  });
}
