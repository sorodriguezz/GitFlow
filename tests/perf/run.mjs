// pnpm perf: makes a repository of 100,000 commits, builds the window with every optimisation and
// measures it. What it finds goes to the screen and to the file that is named, if one is.
//   node tests/perf/run.mjs [results.md] [--built]
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { big } from "./big.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const run = (command, args, env = {}) => {
  const done = spawnSync(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env }, shell: process.platform === "win32" });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${done.status ?? done.error}`);
};
if (!args.includes("--built")) {
  run("pnpm", ["exec", "vite", "build"]);
  run("cargo", ["build", "--release", "--manifest-path", "src-tauri/Cargo.toml", "--features", "test-bridge", "--target-dir", "src-tauri/target/bridge"]);
}
const from = Date.now();
const { world, path, small, commits, refs } = await big();
console.log(`${commits} commits, ${refs} referencias, en ${((Date.now() - from) / 1000).toFixed(0)} s`);
const own = join(world.dir, "resultados.md");
try {
  run("pnpm", ["exec", "vitest", "run", "--config", "vitest.desktop.config.ts", "scale"], { GITFLOW_PROFILE: "release", GITFLOW_SCALE: JSON.stringify({ path, small, commits, refs, env: world.env, out: args.find((one) => !one.startsWith("--")) ?? own }) });
} finally {
  try { console.log(readFileSync(args.find((one) => !one.startsWith("--")) ?? own, "utf8")); } catch { /* It did not get that far. */ }
  world.remove();
  rmSync(own, { force: true });
}
