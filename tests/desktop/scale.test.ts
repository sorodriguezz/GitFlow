import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { cpus, release, totalmem } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeAll, launch, newProfile, type App } from "./driver";
import { openRepo, pause } from "./ui";

/**
 * Measures, not opinions, on the optimised build: `pnpm perf` makes the repository, builds and runs this.
 * The limits it checks are wide: they catch a hang or a leak, not a slow day.
 */
const place = JSON.parse(process.env.GITFLOW_SCALE ?? "null") as { path: string; small: string; commits: number; refs: number; env: Record<string, string>; out: string } | null;
const REPEAT = 5;
const mac = process.platform === "darwin";
const webs = () => { try { return execFileSync("pgrep", ["-f", "com.apple.WebKit"]).toString().trim().split("\n"); } catch { return []; } };
/** Memory of the application and of the web processes it started, in MiB. Only macOS lets us ask. */
const memory = (app: App, web: string[]) =>
  [String(app.pid), ...web].reduce((sum, pid) => {
    const found = /phys_footprint: (\d+(?:\.\d+)?) ([KMG])B/.exec(execFileSync("footprint", ["-p", pid], { stdio: ["ignore", "pipe", "ignore"] }).toString());
    return sum + (found ? Number(found[1]) * { K: 1 / 1024, M: 1, G: 1024 }[found[2] as "K" | "M" | "G"] : 0);
  }, 0);
const middle = (all: number[]) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];
const said: string[] = [];
const say = (what: string, value: string) => said.push(`| ${what} | ${value} |`);
const list = (all: number[]) => `${Math.round(middle(all))} ms | ${all.map(Math.round).join(", ")}`;
const timed = async (work: () => Promise<unknown>) => { const from = performance.now(); await work(); return performance.now() - from; };

describe.runIf(place)("at scale", () => {
  let app: App;
  let web: string[] = [];
  const profile = newProfile();
  const rows = (text: string) => app.until(`a row with ${text}`, (text) => [...document.querySelectorAll("[data-graph-scroll] [data-row]")].some((one) => one.textContent?.includes(text)), text, 30_000);
  /** Measured by the page itself, frame by frame: what crosses to Node and back is not the app's. */
  const inPage = (act: string, seen: string) => app.eval(`async () => { const from = performance.now(); ${act}; while (!(${seen})) { if (performance.now() - from > 30000) throw new Error("30 s"); await new Promise(requestAnimationFrame); } await new Promise(requestAnimationFrame); return performance.now() - from; }` as unknown as () => Promise<number>);

  beforeAll(() => {
    const git = execFileSync("git", ["--version"]).toString().trim();
    say("Equipo", `${cpus()[0].model}, ${Math.round(totalmem() / 2 ** 30)} GB, ${process.platform} ${release()} | binario ${process.env.GITFLOW_PROFILE ?? "debug"}, ${git}`);
    say("Repositorio", `${place!.commits} commits, ${place!.refs} referencias | 1000 archivos cambiados y uno de 20 000 líneas`);
  });
  afterAll(async () => {
    await closeAll();
    writeFileSync(place!.out, `| Medida | Mediana | Repeticiones |\n|---|---|---|\n${said.join("\n")}\n`);
  });

  it("starts", { timeout: 120_000 }, async () => {
    const first: number[] = [];
    for (let i = 0; i < REPEAT; i++) {
      let one!: App;
      first.push(await timed(async () => (one = await launch(newProfile(), place!.env))));
      await one.quit();
    }
    say("Inicio con perfil nuevo", list(first));
    const again: number[] = [];
    for (let i = 0; i < REPEAT; i++) {
      let one!: App;
      again.push(await timed(async () => (one = await launch(profile, place!.env))));
      await one.quit();
    }
    say("Inicio siguiente", list(again));
  });

  it("opens, moves and finds", { timeout: 240_000 }, async () => {
    const before = new Set(mac ? webs() : []);
    app = await launch(profile, place!.env);
    await app.resize(1440, 900);
    if (mac) web = webs().filter((pid) => !before.has(pid));
    await pause(1_500);
    if (mac) say("Memoria sin repositorio", `${Math.round(memory(app, web))} MiB | aplicación y ${web.length} procesos web`);

    const first: number[] = [];
    for (let i = 0; i < REPEAT; i++) {
      if (i) {
        await app.menu("close-tab");
        await app.until("the tab to close", () => !document.querySelector("[data-graph-scroll]"));
      }
      first.push(await timed(async () => { await openRepo(app, place!.path); await rows("Merge"); }));
    }
    say("Abrir el repositorio grande hasta ver el grafo", list(first));
    await app.until("the changes", () => /1[.,\s]?001/.test(document.querySelector("[data-graph-scroll]")?.textContent ?? ""), undefined, 30_000);
    await openRepo(app, place!.small);
    // A tab is left and taken up again.
    const change: number[] = [];
    for (let i = 0; i < REPEAT; i++) {
      for (const [name, path] of [["grande", place!.path], ["chico", place!.small]]) {
        const took = await inPage(`[...document.querySelectorAll('[role="tab"]')].find((one) => one.textContent.includes(${JSON.stringify(name)})).click()`, `document.querySelector('[data-repo="' + CSS.escape(${JSON.stringify(path)}) + '"] [data-row]')`);
        if (name === "grande") change.push(took);
      }
    }
    say("Cambiar de pestaña al repositorio grande", list(change));
    await app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((one) => one.textContent!.includes("grande"))!.click());
    await rows("Merge");
    await pause(1_000);

    const jump: number[] = [];
    for (let i = 0; i < REPEAT; i++) {
      const part = 0.5 + i * 0.1;
      jump.push(await inPage(`const s = document.querySelector("[data-graph-scroll]"); s.scrollTop = s.scrollHeight * ${part}`, `[...document.querySelectorAll("[data-graph-scroll] [data-row]")].some((one) => Math.abs(Number(one.dataset.row) - ${place!.commits} * ${part}) < 60 && /Cambio|Merge/.test(one.textContent))`));
    }
    say("Saltar a una parte lejana del historial", list(jump));

    const frames = await app.eval(async () => {
      const box = document.querySelector<HTMLElement>("[data-graph-scroll]")!;
      box.scrollTop = 0;
      await new Promise((done) => setTimeout(done, 500));
      const gaps: number[] = [];
      let last = performance.now();
      const end = last + 6_000;
      let empty = 0;
      while (performance.now() < end) {
        box.scrollTop += 90;
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        gaps.push(now - last);
        last = now;
        // A row on screen with nothing in it: the page had not come.
        if (![...box.querySelectorAll("[data-row]")].some((one) => one.textContent)) empty++;
      }
      gaps.sort((a, b) => a - b);
      return { n: gaps.length, p50: gaps[Math.floor(gaps.length / 2)], p95: gaps[Math.floor(gaps.length * 0.95)], max: gaps.at(-1)!, slow: gaps.filter((one) => one > 34).length, empty };
    });
    say("Desplazar el grafo seis segundos", `${frames.p50.toFixed(1)} ms por cuadro | p95 ${frames.p95.toFixed(1)}, máximo ${frames.max.toFixed(0)}, ${frames.slow} de ${frames.n} cuadros por encima de 34 ms, ${frames.empty} sin filas`);
    expect(frames.p95).toBeLessThan(100);

    if (mac) {
      const start = memory(app, web);
      await app.eval(async () => {
        const box = document.querySelector<HTMLElement>("[data-graph-scroll]")!;
        for (let i = 0; i <= 200; i++) {
          box.scrollTop = (box.scrollHeight * i) / 200;
          await new Promise((done) => setTimeout(done, 40));
        }
      });
      await pause(2_000);
      const end = memory(app, web);
      say("Memoria tras recorrer los 100 000 commits", `${Math.round(end)} MiB | justo antes, ${Math.round(start)}`);
      expect(end - start).toBeLessThan(600);
    }

    const find: number[] = [];
    for (let i = 0; i < REPEAT; i++) find.push(await timed(() => app.invoke("search_commits", { repoPath: place!.path, view: { currentOnly: false, firstParent: false, hidden: [], solo: [], noStashes: false }, filter: { text: `nadie dice esto ${i}`, hash: null, path: null, author: null, since: null, until: null }, limit: 500, id: `t${i}`, within: null })));
    say("Buscar un texto en todos los mensajes", list(find));

    await app.menu("commit");
    const edit: number[] = [];
    for (let i = 0; i < REPEAT; i++) {
      const name = `nuevo-${i}.txt`;
      edit.push(await timed(async () => {
        appendFileSync(join(place!.path, name), "x\n");
        await app.until(name, (i) => [...document.querySelectorAll('[role="tab"]')].some((one) => one.textContent!.replace(/\D/g, "").includes(String(1002 + i))), i, 15_000);
      }));
      await pause(700);
    }
    say("Ver un archivo creado desde otro programa", list(edit));

    const long = await timed(async () => {
      await app.until("the long file", () => { const box = [...document.querySelectorAll<HTMLElement>('[data-inspector] [data-zone="pending"] [data-file]')].find((one) => one.dataset.file === "largo.txt"); box?.click(); return !!box; }, undefined, 10_000).catch(async () => {
        await app.fill('[data-inspector] input[type="search"], [data-inspector] input[placeholder]', "largo");
        await app.until("the long file", () => { const box = [...document.querySelectorAll<HTMLElement>("[data-inspector] [data-file]")].find((one) => one.dataset.file === "largo.txt"); box?.click(); return !!box; });
      });
      await app.until("its changes", () => document.querySelector("[data-diff] [data-n]"), undefined, 30_000);
    });
    say("Abrir un cambio de 20 000 líneas", `${Math.round(long)} ms | 1 vez`);
  });
});
