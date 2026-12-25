import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { World } from "../fixtures/git.mjs";
import { closeAll, launch, newProfile, type App } from "./driver";
import { inSpanish, openChange, openRepo, pause } from "./ui";

/** Long lines, the history of some lines, a copy cut short and the template of a message. With
 *  `GITFLOW_PICTURES=<folder>`, it leaves a picture of each. */
const OUT = process.env.GITFLOW_PICTURES;
let app: App, world: World, mine: string;
const LONG = `const texto = "${"palabra ".repeat(60)}fin";`;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`);

const shot = async (name: string) => {
  if (!OUT) return;
  await pause(450);
  await app.snapshot(join(OUT, `${name}.png`));
};
const git = (args: string | string[], at = mine) => world.git(at, args) as string;
const asked = () => app.until("the question", () => document.querySelector('form[role="dialog"]'));
const box = () => app.eval(() => ({ subject: document.querySelector<HTMLInputElement>("[data-commit-subject]")!.value, body: document.querySelector<HTMLTextAreaElement>("[data-inspector] textarea")!.value }));
/** Every row drawn begins where the one before ends, and none hides a part of what it says. */
const laid = () =>
  app.eval(() => {
    const rows = [...document.querySelectorAll<HTMLElement>("[data-diff] [role=option]")].map((one) => one.getBoundingClientRect());
    const texts = [...document.querySelectorAll<HTMLElement>("[data-diff] [role=option] .select-text")];
    return {
      joined: rows.every((one, i) => i === 0 || Math.abs(one.top - rows[i - 1].bottom) < 0.6),
      whole: texts.every((one) => one.scrollWidth <= one.clientWidth + 1),
      tall: rows.some((one) => one.height >= 40),
    };
  });

beforeAll(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true });
  world = new World();
  mine = world.init("textos");
  const base = lines(400);
  world.commit("textos", "Empezar", { "src/valores.js": `${base.join("\n")}\n`, ".plantilla": "# Qué cambia, en pocas palabras\n\n\nTarea: \n" });
  base[9] = "export const v9 = 'nueve';";
  world.commit("textos", "Escribir el nueve", { "src/valores.js": `${base.join("\n")}\n` });
  base[200] = "export const v200 = null;";
  world.commit("textos", "Quitar el doscientos", { "src/valores.js": `${base.join("\n")}\n` });
  base[9] = "export const v9 = 'IX';";
  world.commit("textos", "Escribir el nueve en romano", { "src/valores.js": `${base.join("\n")}\n` });
  git("config commit.template .plantilla");
  for (const i of [3, 100, 150, 380]) base[i] = LONG;
  world.write("textos", { "src/valores.js": `${base.join("\n")}\n` });
  app = await launch(newProfile(), world.env);
  await app.resize(1280, 820);
  await openRepo(app, mine);
  await inSpanish(app);
}, 60_000);
afterAll(async () => {
  await closeAll();
  world.remove();
});

describe("the template of a message", () => {
  it("is not read until the repository is trusted", async () => {
    await pause(500);
    expect(await box()).toEqual({ subject: "", body: "" });
    await app.click("Confiar en este repositorio");
    await app.click("Confiar en este repositorio", { within: '[role="dialog"], [role="alertdialog"]' });
    await app.until("the template", () => document.querySelector<HTMLTextAreaElement>("[data-inspector] textarea")?.value === "Tarea:");
    expect(await app.eval(() => document.querySelector<HTMLElement>("[data-inspector]")!.innerText)).toContain("Qué cambia, en pocas palabras");
    await shot("01-template");
  });

  it("begins each commit, and is not a message by itself", async () => {
    world.write("textos", { "otro.txt": "otro\n" });
    git("add otro.txt");
    await app.until("what is staged", () => document.querySelector('[data-inspector] [data-zone="staged"] [data-file="otro.txt"]'), undefined, 10_000);
    expect(await app.eval(() => document.querySelector<HTMLButtonElement>("[data-inspector] form button[type=submit]")!.disabled)).toBe(true);
    await app.fill("[data-commit-subject]", "Añadir otro");
    await app.click(/^Confirmar 1 archivo/);
    await app.until("the commit", () => document.querySelector("[data-graph-scroll]")!.textContent!.includes("Añadir otro"), undefined, 10_000);
    expect(git("log -1 --format=%B")).toBe("Añadir otro\n\nTarea:");
    await app.until("the template again", () => document.querySelector<HTMLTextAreaElement>("[data-inspector] textarea")?.value === "Tarea:");
    expect((await box()).subject).toBe("");
  });
});

describe("long lines", () => {
  const fold = async () => {
    await app.click("Opciones del visor").catch(() => app.eval(() => document.querySelector<HTMLElement>('[data-centre="diff"] header [aria-haspopup="menu"]')!.click()));
    await app.click("Ajustar las líneas largas", { within: '[role="menu"]' });
  };
  it("go on underneath, together and side by side, with nothing over anything", async () => {
    await openChange(app, "src/valores.js");
    expect((await laid()).tall).toBe(false);
    await fold();
    await app.until("a tall row", () => [...document.querySelectorAll("[data-diff] [role=option]")].some((one) => one.getBoundingClientRect().height >= 40));
    expect(await laid()).toEqual({ joined: true, whole: true, tall: true });
    await shot("02-wrap");
    // The last one is reached, and is where the list ends.
    await app.eval(() => void document.querySelector("[data-diff]")!.scrollTo(0, 1e6));
    await pause(300);
    await app.eval(() => void document.querySelector("[data-diff]")!.scrollTo(0, 1e6));
    await pause(300);
    expect(await laid()).toEqual({ joined: true, whole: true, tall: true });
    expect(await app.eval(() => {
      const list = document.querySelector("[data-diff]")!;
      const rows = [...list.querySelectorAll("[role=option]")];
      return Math.abs(rows.at(-1)!.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom);
    })).toBeLessThan(3);
    await app.eval(() => document.querySelector<HTMLElement>('[data-centre="diff"] header [aria-haspopup="menu"]')!.click());
    await app.click("En paralelo", { within: '[role="menu"]' });
    await app.until("two sides", () => document.querySelectorAll("[data-diff] [role=option] .select-text").length > 0);
    await pause(300);
    expect(await laid()).toEqual({ joined: true, whole: true, tall: true });
    await shot("03-wrap-split");
    await app.eval(() => document.querySelector<HTMLElement>('[data-centre="diff"] header [aria-haspopup="menu"]')!.click());
    await app.click("Unificado", { within: '[role="menu"]' });
    await app.press("Escape");
  });
});

describe("the history of some lines", () => {
  const past = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[data-centre="lines"] [role=option]')].filter((one) => /^[0-9a-f]{7}/.test(one.innerText)).map((one) => one.innerText.replace(/\s+/g, " ")));
  it("chooses them by their numbers and tells who changed them", async () => {
    await openChange(app, "src/valores.js");
    await app.eval(() => document.querySelector<HTMLElement>('[data-centre="diff"] header [aria-haspopup="menu"]')!.click());
    await app.click("Quién escribió cada línea", { within: '[role="menu"]' });
    await app.until("the numbers", () => document.querySelector('[data-line="10"]'), undefined, 10_000);
    await app.eval(() => {
      const [a, b] = [9, 11].map((n) => document.querySelector<HTMLElement>(`[data-line="${n}"]`)!);
      const at = b.getBoundingClientRect();
      a.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerId: 1 }));
      window.dispatchEvent(new PointerEvent("pointermove", { clientX: at.x + 5, clientY: at.y + 5, pointerId: 1 }));
      window.dispatchEvent(new PointerEvent("pointerup", { button: 0, pointerId: 1 }));
    });
    await app.until("what is chosen", () => document.querySelector('[data-centre="file"]')!.textContent!.includes("Líneas 9 a 11"));
    await shot("04-pick-lines");
    await app.click("Ver su historia");
    await app.until("the commits", () => document.querySelectorAll('[data-centre="lines"] [role=option]').length > 3, undefined, 15_000);
    const seen = await past();
    expect(seen).toHaveLength(3);
    expect(seen.map((one) => one.includes("doscientos"))).toEqual([false, false, false]);
    expect(await app.eval(() => document.querySelector<HTMLElement>('[data-centre="lines"] [data-diff]')!.innerText)).toContain("'IX'");
    await shot("05-lines-past");
  });

  it("also takes them written", async () => {
    await app.click("Quién escribió cada línea", { within: '[data-centre="lines"]' });
    await app.click("Historia de unas líneas…");
    await asked();
    await app.fill('form[role="dialog"] input[aria-label="Desde la línea"]', "201");
    await app.fill('form[role="dialog"] input[aria-label="Hasta la línea"]', "9999");
    await app.until("why not", () => document.querySelector('form[role="dialog"]')!.textContent!.includes("Un número del 1 al 400"));
    await app.fill('form[role="dialog"] input[aria-label="Hasta la línea"]', "201");
    await app.click("Ver su historia", { within: 'form[role="dialog"]' });
    await app.until("its commit", () => document.querySelector('[data-centre="lines"]')?.textContent?.includes("Quitar el doscientos"), undefined, 15_000);
    expect(await past()).toHaveLength(2);
    await app.press("Escape");
  });
});

describe("a copy cut short", () => {
  it("brings the last commits, and the rest when it is asked for", async () => {
    await app.menu("clone");
    await app.until("the page", () => document.querySelector('input[placeholder^="https://"]'));
    await app.fill('input[placeholder^="https://"]', `file://${mine}`);
    await app.eval(() => [...document.querySelectorAll<HTMLElement>("form button")].find((one) => one.textContent?.includes("Toda"))!.click());
    await app.click(/^Solo el último commit/);
    await shot("06-clone");
    const inputs = await app.eval(() => [...document.querySelectorAll<HTMLInputElement>("form input:not([type=checkbox])")].map((one) => one.value));
    expect(inputs).toHaveLength(3);
    const field = (n: number) => app.eval((n) => void [...document.querySelectorAll<HTMLInputElement>("form input:not([type=checkbox])")][n].setAttribute("data-n-field", String(n)), n);
    await field(1);
    await field(2);
    await app.fill('[data-n-field="1"]', world.dir);
    await app.fill('[data-n-field="2"]', "corta");
    await app.click("Clonar", { within: "form" });
    const copy = world.path("corta");
    await app.until("the copy", (path) => !!document.querySelector(`[data-repo="${CSS.escape(path)}"] [data-graph-scroll] [data-oid]`), copy, 20_000);
    expect(git("rev-list --count HEAD", copy)).toBe("1");
    await app.eval((path) => document.querySelector<HTMLElement>(`[data-repo="${CSS.escape(path)}"] [data-graph-scroll] [data-oid]`)!.click(), copy);
    await app.until("where it is cut", () => [...document.querySelectorAll<HTMLElement>("[data-inspector]")].some((one) => one.innerText.includes("Esta copia está cortada aquí")));
    expect(await app.text()).not.toContain("la historia empieza aquí");
    await shot("07-shallow");
    await app.click("Traer toda la historia");
    await app.until("the rest", (path) => document.querySelectorAll(`[data-repo="${CSS.escape(path)}"] [data-graph-scroll] [data-oid]`).length === 5, copy, 15_000);
    expect(git("rev-list --count HEAD", copy)).toBe("5");
    await shot("08-whole");
  });
});
