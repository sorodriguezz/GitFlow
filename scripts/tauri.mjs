// `pnpm tauri …`, with one thing more when it packages: Rust writes in the executable where each source
// was, and that is somebody's home folder. What is given to others says `cargo/…` and `gitflow/…`.
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const env = { ...process.env };
if (args[0] === "build") {
  const own = env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") ?? env.RUSTFLAGS?.split(/\s+/) ?? [];
  const places = [[env.CARGO_HOME ?? join(homedir(), ".cargo"), "cargo"], [join(root, "src-tauri"), "gitflow"]];
  env.CARGO_ENCODED_RUSTFLAGS = [...own.filter(Boolean), ...places.map(([from, to]) => `--remap-path-prefix=${from}=${to}`)].join("\x1f");
}
const done = spawnSync(process.execPath, [join(root, "node_modules/@tauri-apps/cli/tauri.js"), ...args], { stdio: "inherit", env });
process.exit(done.status ?? 1);
