import { expect, it } from "vitest";
import { errorCode, explain } from "./errors";

it("a failure is known by its marker, and says what git said when it has none", () => {
  expect(errorCode("GIT_REMOTE: push_rejected\n! [rejected] main")).toEqual({ code: "push_rejected", rest: "! [rejected] main" });
  expect(errorCode(new Error("OPERATION_CONFLICTS: ")).code).toBe("operation_conflicts");
  expect(explain("BRANCH_LOCKED: main")).toMatchObject({ code: "branch_locked", detail: undefined });
  expect(explain("BRANCH_LOCKED: main").message).toContain("main");
  expect(explain("HOOK_FAILED: lint: 3 errors").detail).toBe("lint: 3 errors");
  expect(explain("Preparing…\nfatal: bad revision 'x'").message).toBe("bad revision 'x'");
});
