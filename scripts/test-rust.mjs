// cargo test with a home, an identity and a git configuration of its own: nothing of the person's git
// is read or changed, whatever a test does.
//   node scripts/test-rust.mjs test [what cargo takes]
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [verb = "test", ...rest] = process.argv.slice(2);
const place = realpathSync(mkdtempSync(join(tmpdir(), "gitflow-cargo-")));
const [home, temp] = [join(place, "home"), join(place, "tmp")];
for (const dir of [home, temp]) mkdirSync(dir);
const config = join(home, ".gitconfig");
writeFileSync(config, "[user]\n\tname = Ana Rojas\n\temail = ana@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n");
try {
  const done = spawnSync("cargo", [verb, "--locked", ...rest], {
    cwd: join(root, "src-tauri"),
    stdio: "inherit",
    env: {
      ...process.env,
      // The tools stay where they are; only the home changes.
      CARGO_HOME: process.env.CARGO_HOME ?? join(homedir(), ".cargo"),
      RUSTUP_HOME: process.env.RUSTUP_HOME ?? join(homedir(), ".rustup"),
      HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"),
      TMPDIR: temp, TMP: temp, TEMP: temp,
      GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GITFLOW_DATA_DIR: join(place, "data"),
    },
  });
  if (done.error) console.error(done.error.message);
  process.exitCode = done.status ?? 1;
} finally {
  rmSync(place, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
