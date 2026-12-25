import { mkdirSync, readdirSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import * as worlds from "./worlds.mjs";

/** `pnpm fixtures <project|journey> <empty folder>`: leaves one to look at by hand. */
const [name = "project", folder] = process.argv.slice(2);
if (!(name in worlds) || !folder) {
  console.error("pnpm fixtures <project|journey> <empty folder>");
  process.exit(2);
}
mkdirSync(folder, { recursive: true });
if (readdirSync(folder).length) {
  console.error(`${folder} is not empty`);
  process.exit(2);
}
const { world, ...places } = worlds[name](realpathSync(resolve(folder)));
console.log(JSON.stringify({ home: world.home, ...places }, null, 2));
