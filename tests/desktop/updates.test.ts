import { execFile, execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BINARY, closeAll, launch, newProfile, type App } from "./driver";
import { dialog, inSpanish, openRepo, pause } from "./ui";

/**
 * A new version, from the notice to the app that opens in the place of this one. The releases are a
 * server of ours, signed with keys made for the occasion: the real ones are never asked.
 */
const run = promisify(execFile);
const cli = fileURLToPath(new URL("../../node_modules/@tauri-apps/cli/tauri.js", import.meta.url));
const room = realpathSync(mkdtempSync(join(tmpdir(), "gitflow-updates-")));
const installed = join(room, "GitFlow.app");
const opened = join(room, "abierta.txt");
const plist = () => readFileSync(join(installed, "Contents/Info.plist"), "utf8");
const pictures = process.env.GITFLOW_PICTURES;

let server: Server;
let app: App;
let asked: string[] = [];
let release: { version: string; signature: string } | null = null;
let bytes: Buffer;
/** Lets the package go, when a test wants it to be a while coming. */
let hold: Promise<void> | null = null;

/** A bundle with that executable, which is all macOS needs to call it an application. */
function bundle(at: string, version: string, executable: (to: string) => void): void {
  mkdirSync(join(at, "Contents/MacOS"), { recursive: true });
  writeFileSync(
    join(at, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>gitflow-desktop</string><key>CFBundleIdentifier</key><string>dev.sorodriguezz.gitflow.prueba</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`,
  );
  executable(join(at, "Contents/MacOS/gitflow-desktop"));
}
const signer = (...args: string[]) => run(process.execPath, [cli, "signer", ...args]);
const key = async (name: string) => {
  await signer("generate", "-w", join(room, name), "-p", "", "--ci");
  return readFileSync(join(room, `${name}.pub`), "utf8").trim();
};
/** What the package is signed as: by whom, and for which version. */
const sign = async (name: string, version: string) => {
  const file = join(room, `${name}-${version}.tar.gz`);
  writeFileSync(file, bytes);
  await signer("sign", "-f", join(room, name), "-p", "", "--app-version", version, file);
  return readFileSync(`${file}.sig`, "utf8").trim();
};
const wait = async (what: string, is: () => boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; !is(); await pause(50)) if (Date.now() > end) throw new Error(`waited for ${what}`);
};
const offered = (version = "9.9.9") => app.until("the button", (text) => !!document.querySelector("header")?.textContent?.includes(text), `Actualizar a ${version}`, 12_000);
const says = (text: string) => app.until(text, (text) => document.body.innerText.includes(text), text, 10_000);
const install = async () => {
  await app.click(/^Actualizar a/, { within: "header" });
  await app.click("Actualizar", { within: '[role="alertdialog"]' });
};
const about = async () => {
  await app.menu("about");
  await says("Actualizaciones");
};
const closeSettings = async () => {
  await app.press("Escape");
  await app.until("the settings to close", () => !document.querySelector('[role="dialog"]'));
};
/** The page from the beginning, as it is when the app opens. */
const again = async () => {
  await app.eval(() => {
    Object.assign(window, { __before: true });
    setTimeout(() => window.location.reload());
  });
  await app.until("the window again", () => !("__before" in window) && "ready" in document.documentElement.dataset, undefined, 15_000);
};
const quiet = () => app.eval(() => document.querySelectorAll<HTMLElement>('[role="alert"] button[aria-label]').forEach((one) => one.click()));

// The rest of the systems replace the app through an installer of their own.
describe.runIf(process.platform === "darwin")("a new version", () => {
  const signed: Record<"good" | "stranger" | "older", string> = { good: "", stranger: "", older: "" };
  const repo = join(room, "taller");
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { env: { ...process.env, HOME: room, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });

  beforeAll(async () => {
    bundle(installed, "0.1.0", (to) => cpSync(BINARY, to, { mode: 2 }));
    bundle(join(room, "nueva/GitFlow.app"), "9.9.9", (to) => {
      writeFileSync(to, `#!/bin/sh\necho 9.9.9 > '${opened}'\n`);
      chmodSync(to, 0o755);
    });
    // Without the files macOS adds beside each one for its attributes: the bundler's package has none.
    await run("tar", ["-czf", join(room, "nueva.tar.gz"), "-C", join(room, "nueva"), "GitFlow.app"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
    bytes = readFileSync(join(room, "nueva.tar.gz"));
    const [ours] = await Promise.all([key("ours"), key("theirs")]);
    [signed.good, signed.stranger, signed.older] = await Promise.all([sign("ours", "9.9.9"), sign("theirs", "9.9.9"), sign("ours", "0.0.1")]);

    mkdirSync(repo);
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Ana Prueba");
    git("config", "user.email", "ana@example.com");
    for (const n of [1, 2, 3]) {
      writeFileSync(join(repo, "notas.txt"), `línea ${n}\n`);
      git("add", ".");
      git("commit", "-qm", `Nota ${n}`);
    }

    server = createServer(async (req, res) => {
      asked.push(req.url!);
      if (req.url === "/app.tar.gz") {
        await hold;
        return void res.writeHead(200, { "content-length": bytes.length }).end(bytes);
      }
      if (!release) return void res.writeHead(404).end();
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/app.tar.gz`;
      const target = `darwin-${process.arch === "arm64" ? "aarch64" : "x86_64"}`;
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ version: release.version, platforms: { [target]: { url, signature: release.signature } } }));
    });
    await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
    release = { version: "9.9.9", signature: signed.good };
    app = await launch(newProfile(), {
      GITFLOW_BINARY: join(installed, "Contents/MacOS/gitflow-desktop"),
      GITFLOW_UPDATES: `http://127.0.0.1:${(server.address() as AddressInfo).port}/latest.json ${ours}`,
    });
    await openRepo(app, repo, { trust: true });
    await inSpanish(app);
  });
  afterAll(async () => {
    await closeAll();
    await new Promise((down) => server.close(down));
    rmSync(room, { recursive: true, force: true });
  });

  it("is found by itself a while after opening, and nothing is downloaded", async () => {
    await offered();
    if (pictures) await app.snapshot(join(pictures, "u1-offered.png"));
    expect(asked).not.toContain("/app.tar.gz");
  });

  it("is not mentioned while there is none, and says why when it is asked for", async () => {
    release = { version: "0.0.1", signature: signed.older };
    await app.invoke("update_check");
    await again();
    await about();
    await app.click("Buscar una versión nueva");
    await says("Tienes la última versión");
    release = null;
    await app.click("Buscar una versión nueva");
    await says("Todavía no hay una versión publicada para este sistema");
    expect(await app.eval(() => document.querySelector("header")!.textContent)).not.toContain("Actualizar a");
    release = { version: "9.9.9", signature: signed.stranger };
    await app.click("Buscar una versión nueva");
    await says("Hay una versión nueva: 9.9.9");
    if (pictures) await app.snapshot(join(pictures, "u2-about.png"));
  });

  it("is not looked for once that is turned off", async () => {
    await app.click(/^Buscarla al abrir/);
    await pause(200);
    expect(await app.invoke<{ settings: Record<string, string> }>("load_profile")).toMatchObject({ settings: { updates_auto: "off" } });
    asked = [];
    await again();
    await pause(6_500);
    expect(asked).toEqual([]);
    await about();
    await app.click("Buscar una versión nueva");
    await says("Hay una versión nueva: 9.9.9");
    await closeSettings();
    await offered();
  });

  it("is not installed when somebody else signed it, or when it was signed as another version", async () => {
    for (const signature of [signed.stranger, signed.older]) {
      asked = [];
      release = { version: "9.9.9", signature };
      expect(await app.invoke("update_check")).toBe("9.9.9");
      await install();
      await wait("the download", () => asked.includes("/app.tar.gz"));
      await says("no lleva la firma de GitFlow");
      await offered();
      await quiet();
      await app.until("the notice to go", () => !document.body.innerText.includes("no lleva la firma"));
    }
    expect(plist()).toContain("0.1.0");
  });

  it("waits for git to end, and asks before losing a plan that was not applied", async () => {
    release = { version: "9.9.9", signature: signed.good };
    expect(await app.invoke("update_check")).toBe("9.9.9");
    // A hook that takes its time: a commit that is still going on.
    writeFileSync(join(repo, ".git/hooks/pre-commit"), "#!/bin/sh\nsleep 4\n", { mode: 0o755 });
    writeFileSync(join(repo, "otra.txt"), "x\n");
    git("add", "otra.txt");
    const before = git("rev-parse", "HEAD").toString();
    const now = await app.invoke<{ current_branch: string; head_oid: string; index_version: string }>("get_repo_status", { repoPath: repo });
    const target = { branch: now.current_branch, headOid: now.head_oid, indexVersion: now.index_version };
    const committed = app.invoke("commit", { repoPath: repo, request: { message: "Mientras", target, amend: false, accepted: null } }).then(() => null, (e) => e);
    await pause(600);
    expect(await app.invoke("update_download")).toBeNull();
    await expect(app.invoke("update_install", { lose: false })).rejects.toThrow("UPDATE_BUSY");
    expect(await committed).toBeNull();
    expect(git("rev-parse", "HEAD~1").toString()).toBe(before);

    await app.invoke("hold_open", { unfinished: true });
    await install();
    await says("¿Actualizar y perder lo que está a medias?");
    if (pictures) await app.snapshot(join(pictures, "u3-unfinished.png"));
    await app.click("Cancelar", { within: '[role="alertdialog"]' });
    await offered();
    expect(plist()).toContain("0.1.0");
    // It was only put off: the window goes on working.
    await app.invoke("stage_all", { repoPath: repo });
    await app.invoke("hold_open", { unfinished: false });
  });

  it("takes the place of this one and opens", async () => {
    let go = () => {};
    hold = new Promise((done) => (go = done));
    // Forgets the one that is already here.
    release = { version: "0.0.1", signature: signed.good };
    await app.invoke("update_check");
    release = { version: "9.9.9", signature: signed.good };
    await app.invoke("update_check");
    await install();
    await says("Descargando");
    if (pictures) await app.snapshot(join(pictures, "u4-coming.png"));
    go();
    await wait("the new one to open", () => existsSync(opened), 20_000);
    expect(plist()).toContain("9.9.9");
    expect(await dialog(app).catch(() => "closed")).toBe("closed");
  });
});
