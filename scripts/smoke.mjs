// Opens a built or installed GitFlow twice on a profile of its own, says whether it started, kept its
// data and closed, and then asks that same executable to do its work on repositories it makes for it.
// No network, no account, nothing of the person's.
// GITFLOW_SMOKE_PATH: a folder where to look for git first.
//   node scripts/smoke.mjs "/Applications/GitFlow.app/Contents/MacOS/gitflow-desktop"
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [executable, ...args] = process.argv.slice(2);
if (!executable || !existsSync(executable)) {
  console.error("Uso: node scripts/smoke.mjs <ejecutable> [argumentos]");
  process.exit(2);
}
const place = realpathSync(mkdtempSync(join(tmpdir(), "gitflow-smoke-")));
const [profile, home] = [join(place, "perfil"), join(place, "home")];
mkdirSync(home);
const database = join(profile, "gitflow.db");
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
// Only what a desktop gives an application: no Node, pnpm or cargo on the way.
const env = { ...process.env, GITFLOW_DATA_DIR: profile };
if (process.platform !== "win32") Object.assign(env, { HOME: home, PATH: `${process.env.GITFLOW_SMOKE_PATH ? `${process.env.GITFLOW_SMOKE_PATH}:` : ""}/usr/bin:/bin:/usr/sbin:/sbin` });

/** The workspaces the application itself created: its page asks for them, so they mean it is up. */
const workspaces = () => {
  if (!existsSync(database)) return [];
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    return db.prepare("SELECT id FROM workspaces").all().map((one) => one.id);
  } catch {
    return [];
  } finally {
    db.close();
  }
};
async function open(label) {
  const started = Date.now();
  // An AppImage starts the application and stays in front of it: they are closed together.
  const apart = process.platform !== "win32";
  const child = spawn(executable, args, { env, stdio: ["ignore", "ignore", "pipe"], detached: apart });
  const close = (signal) => (apart ? process.kill(-child.pid, signal) : child.kill(signal));
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  const gone = new Promise((done) => child.on("exit", (code, signal) => done({ code, signal })));
  while (workspaces().length === 0) {
    if (child.exitCode !== null) throw new Error(`${label}: se cerró sola (${child.exitCode})\n${errors}`);
    if (Date.now() - started > 40_000) {
      close("SIGKILL");
      throw new Error(`${label}: no llegó a abrir\n${errors}`);
    }
    await pause(25);
  }
  const ms = Date.now() - started;
  await pause(2_000);
  if (child.exitCode !== null) throw new Error(`${label}: se cerró sola (${child.exitCode})\n${errors}`);
  close("SIGTERM");
  await gone;
  // The second time the data is already there, so it says nothing of when the window was up.
  console.log(`${label}: abierta${label.startsWith("primera") ? ` (${ms} ms)` : ""} y cerrada`);
  return workspaces().join();
}
try {
  const first = await open("primera apertura");
  const second = await open("segunda apertura");
  if (first !== second) throw new Error("los datos no son los mismos al volver a abrir");
  console.log("datos conservados");
  const folder = join(place, "comprobación");
  const check = spawnSync(executable, [...args, "--self-check", folder], { env, encoding: "utf8", timeout: 120_000 });
  const report = join(folder, "self-check.txt");
  console.log(existsSync(report) ? readFileSync(report, "utf8").replaceAll(place, "…").trimEnd() : `${check.stdout}${check.stderr}`);
  if (check.status !== 0) throw new Error(`--self-check terminó con ${check.status ?? check.signal}`);
} finally {
  rmSync(place, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
