import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { project } from "../fixtures/worlds.mjs";
import { closeAll, launch, newProfile, type App } from "./driver";
import { inSpanish, openRepo, pause } from "./ui";

/** What the window answers with: names, alerts, labels and what it says when something is copied. With
 *  `GITFLOW_PICTURES=<folder>`, it leaves a picture of each. */
const OUT = process.env.GITFLOW_PICTURES;
let app: App, mine: string, git: (args: string[]) => void;
/** A server that asks who one is, as a private one does. */
const server = createServer((_, answer) => answer.writeHead(401, { "WWW-Authenticate": 'Basic realm="x"' }).end());

const shot = async (name: string) => {
  if (!OUT) return;
  await pause(450);
  await app.snapshot(join(OUT, `${name}.png`));
};
const rest = (selector: string) =>
  app.eval((selector) => {
    const el = document.querySelector<HTMLElement>(selector)!;
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: box.x + 4, clientY: box.y + 4 }));
  }, selector);
/** What the labels in sight say: one that is being placed is not yet. */
const tips = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="tooltip"]')].map((one) => one.innerText).filter(Boolean));
const menuOf = (selector: string) =>
  app.eval((selector) => {
    const box = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
    document.querySelector<HTMLElement>(selector)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.x + 30, clientY: box.y + 10 }));
  }, selector);
/** Nothing of what it shows is cut: the field has room for all of its text, and all of it is in the window. */
const roomy = () =>
  app.eval(() => {
    const form = document.querySelector<HTMLElement>('form[role="dialog"]')!;
    const field = form.querySelector("input")!;
    const go = form.querySelector("button[type=submit]")!.getBoundingClientRect();
    const [box, at] = [form.getBoundingClientRect(), field.getBoundingClientRect()];
    return {
      whole: field.scrollWidth <= field.clientWidth,
      apart: at.right <= go.left || at.bottom <= go.top,
      inside: box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight,
      under: box.top,
      focused: document.activeElement === field,
    };
  });

beforeAll(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const made = project();
  mine = made.mine;
  git = (args) => void made.world.git(mine, args);
  app = await launch(newProfile(), made.world.env);
  await app.resize(1280, 820);
  await openRepo(app, mine, { trust: true });
  await inSpanish(app);
  // What is copied here is not for the clipboard of whoever runs this.
  await app.eval(() => void Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (text: string) => void Object.assign(window, { __copied: text }) }));
}, 60_000);
afterAll(async () => {
  server.close();
  await closeAll();
});

const copied = () => app.eval(() => (window as unknown as { __copied?: string }).__copied);

describe("what the window answers with", () => {
  it("draws the labels itself, and gives the page its title back", async () => {
    const button = '[aria-label="Más condiciones"]';
    await rest(button);
    await expect.poll(tips, { timeout: 6_000 }).toEqual(["Más condiciones"]);
    expect(await app.eval((s) => document.querySelector(s)!.hasAttribute("title"), button)).toBe(false);
    await shot("01-tooltip");
    await app.eval(() => void document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
    await app.until("it to go", () => !document.querySelector('[role="tooltip"]'));
    expect(await app.eval((s) => document.querySelector(s)!.getAttribute("title"), button)).toBe("Más condiciones");
  });

  it("does not repeat in a label what is there to read", async () => {
    await rest('[data-refs] [data-key*="v1.0.0"]');
    await pause(400);
    expect(await tips()).toEqual([]);
  });

  it("starts a branch from one place of the window", async () => {
    await app.click(/^Rama actual|^Rama: /).catch(() => app.eval(() => document.querySelector<HTMLElement>('[data-act="current-branch"]')!.click()));
    await app.until("the branches", () => document.querySelector('[role="menu"]'));
    await shot("02-branches");
    expect(await app.eval(() => document.querySelector<HTMLElement>('[role="menu"]')!.innerText)).not.toContain("Nueva rama");
    await app.press("Escape");
    expect(await app.eval(() => [...document.querySelectorAll("button")].filter((one) => /rama/i.test(one.getAttribute("aria-label") ?? "") && /nueva|crear/i.test(one.getAttribute("aria-label") ?? "")).length)).toBe(0);
    await app.menu("branch");
    await app.until("the question", () => document.querySelector('form[role="dialog"]'));
    await app.fill('form[role="dialog"] input', "feature/un-nombre-de-rama-bastante-largo-para-que-se-vea-entero");
    await shot("03-new-branch");
    expect(await roomy()).toMatchObject({ whole: true, apart: true, inside: true, focused: true });
    await app.press("Escape");
  });

  it("asks for a name with room for it, under the tab", async () => {
    await menuOf('[role="tab"][aria-selected="true"]');
    await app.click("Cambiar el nombre", { within: '[role="menu"]' });
    await app.until("the question", () => document.querySelector('form[role="dialog"]'));
    await app.fill('form[role="dialog"] input', "Dev.Agenda.Node.Core");
    await shot("04-rename");
    const bottom = await app.eval(() => document.querySelector('[role="tab"][aria-selected="true"]')!.getBoundingClientRect().bottom);
    const seen = await roomy();
    expect(seen).toMatchObject({ whole: true, apart: true, inside: true, focused: true });
    expect(seen.under).toBeGreaterThanOrEqual(bottom);
    await app.press("Escape");
  });

  it("says that it copied, on the button and from a menu", async () => {
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [data-row='3']")!.click());
    await app.until("the commit", () => document.querySelector('[aria-label="Copiar el hash"]'));
    await app.click("Copiar el hash");
    await app.until("the button to say it", () => document.querySelector('[data-copied][aria-label="Copiado"]'));
    await expect.poll(tips).toEqual(["Copiado"]);
    expect(await copied()).toMatch(/^[0-9a-f]{40}$/);
    await shot("05-copied");
    await app.until("the button to be itself again", () => !document.querySelector("[data-copied]") && !document.querySelector('[role="tooltip"]'));
    for (let i = 0; i < 2; i++) {
      await menuOf("[data-graph-scroll] [data-row='4']");
      await app.click("Copiar el hash", { within: '[role="menu"]' });
      await app.until("the news", () => [...document.querySelectorAll('[role="status"]')].some((one) => /^Copiado: [0-9a-f]{7}$/.test(one.textContent ?? "")));
      expect(await copied()).toMatch(/^[0-9a-f]{40}$/);
    }
    expect(await app.eval(() => [...document.querySelectorAll('[role="status"]')].filter((one) => one.textContent?.startsWith("Copiado:")).length)).toBe(1);
    await shot("06-copied-menu");
  });

  it("explains a server that asks who one is, and gives the way out", async () => {
    git(["remote", "set-url", "origin", `http://127.0.0.1:${(server.address() as AddressInfo).port}/privado.git`]);
    await app.menu("fetch");
    await app.until("the alert", () => document.querySelector('[role="alert"]')?.textContent?.includes("pide usuario y contraseña"), undefined, 15_000);
    await shot("07-alert");
    await app.click("Lo que dijo git", { within: '[role="alert"]' });
    await shot("08-alert-open");
    const text = await app.eval(() => document.querySelector('[role="alert"] pre')!.textContent!);
    expect(text).toContain("could not read Username");
    await app.click("Copiar lo que dijo git", { within: '[role="alert"]' });
    await app.until("it to say so", () => document.querySelector('[role="alert"] [data-copied]'));
    expect(await copied()).toBe(text);
    await app.click("Copiar el comando", { within: '[role="alert"]' });
    await app.until("the alert to go", () => !document.querySelector('[role="alert"]'));
    expect(await copied()).toBe(process.platform === "win32" ? `git -C "${mine}" fetch` : `git -C '${mine}' fetch`);
  }, 40_000);

  it("shows the repositories once when none is open", async () => {
    await app.menu("toggle-theme");
    await shot("09-dark");
    await app.menu("close-tab");
    await app.until("the start", () => document.querySelector("[data-home]"));
    await shot("10-start");
    if (OUT) await openRepo(app, `${mine}-carrito`);
    if (OUT) await app.click("Abrir otro repositorio");
    await shot("11-add");
    if (OUT) await app.press("Escape");
    if (OUT) await app.menu("close-tab");
    expect(await app.eval(() => [document.querySelectorAll('[data-act="open"]').length, document.querySelector("[data-home] h2")?.textContent])).toEqual([0, "Repositorios"]);
  });
});
