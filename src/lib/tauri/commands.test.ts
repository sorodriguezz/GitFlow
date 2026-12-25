/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const DIR = fileURLToPath(new URL(".", import.meta.url));

/** A command that one side has and the other does not is one that does nothing when it is asked. */
it("are the same on both sides", () => {
  const root = join(DIR, "../../..");
  const page = [...readFileSync(join(DIR, "commands.ts"), "utf8").matchAll(/invoke\("(\w+)"/g)].map((one) => one[1]);
  const lib = readFileSync(join(root, "src-tauri/src/lib.rs"), "utf8");
  const registered = [...lib.slice(lib.indexOf("generate_handler!"), lib.indexOf("])", lib.indexOf("generate_handler!"))).matchAll(/^\s*(?:\w+::)+(\w+),?$/gm)].map((one) => one[1]);
  expect(page.toSorted()).toEqual(registered.toSorted());
});
