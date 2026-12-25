import { expect, it } from "vitest";
import { SHORTCUT_LIST, bindingsOf } from "./shortcuts";

it("no key does two things", () => {
  for (const mac of [true, false]) {
    const keys = SHORTCUT_LIST.flatMap((one) => bindingsOf(one.defaultChord, mac));
    expect(keys.filter((key, at) => keys.indexOf(key) !== at)).toEqual([]);
  }
});
