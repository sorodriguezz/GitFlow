import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { World } from "../fixtures/git.mjs";

export const COMMITS = 100_000;
export const BRANCHES = 150;
export const TAGS = 50;
export const FILES = 2_000;
export const CHANGED = 1_000;
export const LONG = 20_000;

/** The same numbers every time: a history that is not a straight line, and is the same for everybody. */
function dice(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/** A repository of 100,000 commits and 200 refs written with `git fast-import`, with 1,000 files changed and a long one. */
export async function big(dir) {
  const world = new World(dir);
  const path = world.init("grande");
  const random = dice(7);
  const child = spawn("git", ["fast-import", "--quiet", "--done"], { cwd: path, env: { ...process.env, ...world.env }, stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((resolve, reject) => child.on("exit", (code) => (code ? reject(new Error(`fast-import: ${code}`)) : resolve())));
  const parts = [];
  const flush = async () => {
    const text = parts.splice(0).join("");
    if (!child.stdin.write(text)) await new Promise((next) => child.stdin.once("drain", next));
  };
  const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const who = [["Ana Rojas", "ana@example.test"], ["Luis Vera", "luis@example.test"], ["Marta Gil", "marta@example.test"], ["Íñigo Peña", "inigo@example.test"]];
  const file = (n) => `src/m${n % 40}/f${n}.txt`;
  let when = Date.UTC(2015, 0, 5) / 1000;
  // Up to a dozen lines of work open at once, that leave `main` and come back to it. They share one
  // ref, which is only a way to write them and is gone at the end.
  const open = [];
  let main = 1;
  for (let mark = 1; mark <= COMMITS; mark++) {
    when += 60 + Math.floor(random() * 6000);
    const line = mark > 10 && open.length && random() < 0.7 ? open[Math.floor(random() * open.length)] : null;
    const merge = line && line.length > 2 && random() < 0.25;
    const [name, email] = who[Math.floor(random() * who.length)];
    parts.push(`commit refs/heads/${merge || !line ? "main" : "lineas"}\nmark :${mark}\ncommitter ${name} <${email}> ${when} -0300\n`);
    parts.push(data(merge ? `Merge branch 'trabajo/${line.n}'` : `Cambio ${mark}: ${["corrige", "agrega", "mueve", "documenta"][mark % 4]} el módulo ${mark % 40}\n\nDetalle del cambio ${mark}.`));
    if (mark > 1) parts.push(`from :${merge || !line ? main : line.tip}\n`);
    if (merge) parts.push(`merge :${line.tip}\n`);
    if (mark === 1) for (let n = 0; n < FILES; n++) parts.push(`M 100644 inline ${file(n)}\n${data(`archivo ${n}\n${"línea\n".repeat(20)}`)}`);
    if (mark === 1) parts.push(`M 100644 inline largo.txt\n${data(Array.from({ length: LONG }, (_, i) => `fila ${i} del archivo largo`).join("\n") + "\n")}`);
    else if (!merge) parts.push(`M 100644 inline ${file(Math.floor(random() * FILES))}\n${data(`archivo\n${"línea\n".repeat(20)}cambio ${mark}\n`)}`);
    parts.push("\n");
    if (merge) {
      main = mark;
      open.splice(open.indexOf(line), 1);
    } else if (line) {
      line.tip = mark;
      line.length++;
    } else {
      main = mark;
      if (open.length < 12 && random() < 0.5) open.push({ n: mark, tip: mark, length: 0 });
    }
    if (mark % 2_000 === 0) await flush();
  }
  // What is still open comes back too, or it would be out of sight.
  for (const line of open.filter((one) => one.length)) parts.push(`commit refs/heads/main\ncommitter Ana Rojas <ana@example.test> ${(when += 60)} -0300\n${data(`Merge branch 'trabajo/${line.n}'`)}merge :${line.tip}\n\n`);
  for (let i = 0; i < BRANCHES - 1; i++) parts.push(`reset refs/heads/feature/${String(i).padStart(3, "0")}\nfrom :${COMMITS - i * 300 - 5}\n\n`);
  for (let i = 0; i < TAGS; i++) parts.push(`reset refs/tags/v${i}.0.0\nfrom :${(i + 1) * 1_900}\n\n`);
  parts.push("done\n");
  await flush();
  child.stdin.end();
  await done;
  world.git("grande", "update-ref -d refs/heads/lineas");
  world.git("grande", "reset -q --hard");
  world.git("grande", "pack-refs --all");
  world.git("grande", "commit-graph write --reachable");
  for (let n = 0; n < CHANGED; n++) writeFileSync(join(path, file(n)), `archivo ${n} cambiado\n${"línea\n".repeat(20)}`);
  writeFileSync(join(path, "largo.txt"), Array.from({ length: LONG }, (_, i) => (i % 2 ? `fila ${i} del archivo largo` : `fila ${i} cambiada`)).join("\n") + "\n");
  mkdirSync(world.path("chico"), { recursive: true });
  world.init("chico");
  for (let i = 0; i < 40; i++) world.commit("chico", `Cambio chico ${i}`, { "a.txt": `${i}\n` });
  return { world, path, small: world.path("chico"), commits: Number(world.git("grande", "rev-list --count --all")), refs: world.git("grande", "for-each-ref").split("\n").length };
}
