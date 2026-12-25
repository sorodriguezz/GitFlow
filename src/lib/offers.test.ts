import { expect, it } from "vitest";
import { render } from "../state/languageStore";
import type { BranchInfo, Snapshot } from "../types/domain";
import { offers, type Place } from "./offers";

const branch = (name: string, target: string, more: Partial<BranchInfo> = {}): BranchInfo =>
  ({ name, full_ref: more.is_remote ? `refs/remotes/${name}` : `refs/heads/${name}`, target, is_head: false, is_remote: false, upstream: null, upstream_gone: false, ahead: 0, behind: 0, is_locked: false, lock_source: null, worktree: null, ...more }) as BranchInfo;
const place = (one: BranchInfo): Place => ({ kind: one.is_remote ? "remote" : "branch", name: one.name, full: one.full_ref, oid: one.target! });
const main = branch("main", "a".repeat(40));
const pay = branch("feature/pagos", "b".repeat(40), { is_head: true, upstream: "origin/feature/pagos", ahead: 1 });
const origin = branch("origin/feature/pagos", "c".repeat(40), { is_remote: true });
const snapshot = (branches: BranchInfo[], operation: string | null = null) => ({ branches, tags: [], stashes: [], operation: { kind: operation } }) as unknown as Snapshot;
const said = (list: ReturnType<typeof offers>) => list.map((one) => render("es", one.text, one.params));

it("a branch on another offers what the two can do, by its name", () => {
  const list = offers(snapshot([main, pay, origin]), place(pay), place(main));
  expect(said(list)).toEqual(["Rebasar feature/pagos sobre main", "Fusionar feature/pagos en main", "Comparar feature/pagos con main"]);
  expect(list.every((one) => one.blocked === null)).toBe(true);
});

it("its own upstream is where it is pushed", () => {
  expect(said(offers(snapshot([main, pay, origin]), place(pay), place(origin)))).toContain("Enviar feature/pagos a origin/feature/pagos");
});

it("what cannot be done is there and says why", () => {
  const locked = { ...main, is_locked: true };
  const list = offers(snapshot([locked, pay]), place(pay), place(locked));
  expect(list.find((one) => one.id === "merge")?.blocked?.text).toMatch(/^why\./);
  expect(list.find((one) => one.id === "compare")?.blocked).toBeNull();
  const busy = offers(snapshot([main, pay], "rebase"), place(pay), place(main));
  expect(busy.filter((one) => one.id !== "compare").every((one) => one.blocked?.text === "why.operation")).toBe(true);
});
