import { expect, it } from "vitest";
import type { PlanCommit } from "../types/domain";
import { firstTouched, move, outcome, toRows, toSteps } from "./rebasePlan";

const rows = toRows(["a", "b", "c"].map((id) => ({ id, message: `${id}\n` }) as PlanCommit));

it("moving only changes the order, and says from where", () => {
  const next = move(rows, 2, 0);
  expect(next.map((one) => [one.commit.id, one.was])).toEqual([["c", 3], ["a", 1], ["b", 2]]);
  expect(move(rows, 0, -1)).toBe(rows);
  expect(outcome(rows)).toMatchObject({ kept: 3, changed: false, wrong: null });
  expect(outcome(next)).toMatchObject({ kept: 3, moved: 3, changed: true });
});
it("counts what is left, and refuses a plan that joins nothing or leaves nothing", () => {
  const act = (...actions: string[]) => rows.map((one, i) => ({ ...one, action: actions[i] as "pick" }));
  expect(outcome(act("pick", "fixup", "drop"))).toMatchObject({ kept: 1, joined: 1, dropped: 1, wrong: null });
  expect(outcome(act("drop", "squash", "pick")).wrong).toBe("first");
  expect(outcome(act("drop", "drop", "drop")).wrong).toBe("all");
  expect(firstTouched(act("pick", "reword", "pick"))).toBe(1);
  expect(toSteps([{ ...rows[0], action: "reword", message: "new" }, { ...rows[1], action: "squash" }])).toEqual([
    { action: "reword", oid: "a", message: "new" }, { action: "squash", oid: "b", message: null },
  ]);
});
