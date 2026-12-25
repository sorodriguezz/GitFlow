import { expect, it } from "vitest";
import { monograms } from "./monogram";

it("tells apart the workspaces that begin alike", () => {
  expect(monograms(["Local", "Logística", "Banco Norte", "test"])).toEqual(["LO", "LG", "BN", "TE"]);
  expect(monograms(["Local", "Loco", "Local"])).toEqual(["LO", "LC", "LA"]);
  expect(monograms(["A", "A", ""])).toEqual(["A", "A", "?"]);
});
