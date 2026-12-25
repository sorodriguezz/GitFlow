import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { World } from "../fixtures/git.mjs";
import { closeAll, launch, newProfile, type App } from "./driver";
import { dialog, inSpanish, openRepo, pause } from "./ui";

/** Branches one over another, a branch with its worktree, and patches that were copied. With
 *  `GITFLOW_PICTURES=<folder>`, it leaves a picture of each. */
const OUT = process.env.GITFLOW_PICTURES;
let app: App, world: World, mine: string, folder: string;

const shot = async (name: string) => {
  if (!OUT) return;
  await pause(450);
  await app.snapshot(join(OUT, `${name}.png`));
};
const git = (args: string | string[], at = mine) => world.git(at, args) as string;
const log = (rev: string) => git(`log --format=%s ${rev}`).split("\n");
const at = (rev: string) => git(`rev-parse ${rev}`);
const menuAt = (selector: string, text: string) =>
  app.until(`«${text}» in ${selector}`, ({ selector, text }) => {
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find((one) => one.getClientRects().length > 0 && one.innerText.split("\n").some((line) => line.trim() === text));
    if (!el) return false;
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.x + Math.min(200, box.width / 2), clientY: box.y + 10 }));
    return true;
  }, { selector, text }, 10_000);
/** The window learns of what git did a moment later: until then, a row is still the commit it was. */
const shown = (rev: string) => app.until(`${rev} as it is now`, (oid) => !!document.querySelector(`[data-repo]:not([hidden]) [data-graph-scroll] [data-oid="${oid}"]`), at(rev), 10_000);
const pick = async (...path: (string | RegExp)[]) => {
  for (const item of path) await app.click(item, { within: '[role="menu"]:not(:has([aria-expanded="true"]))' });
};
const branch = async (name: string, what: string | RegExp) => {
  await menuAt('[data-refs] [role="treeitem"]', name);
  await pick(what);
};
const said = (text: string) => app.until(`it to say «${text}»`, (text) => [...document.querySelectorAll('[role="status"], [role="alert"]')].some((one) => one.textContent?.includes(text)), text, 15_000);
const planned = (text: string) => app.until(`the plan «${text}»`, (text) => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].at(-1)?.innerText.replace(/\s+/g, " ").includes(text), text, 10_000);
const agree = async (name: string | RegExp) => {
  await app.click(name, { within: '[role="dialog"], [role="alertdialog"]' });
  await app.until("the question to go", () => !document.querySelector('[role="dialog"], [role="alertdialog"]'));
};
const patchOf = (text: string) => `diff --git a/base.txt b/base.txt\n--- a/base.txt\n+++ b/base.txt\n@@ -1,3 +1,3 @@\n uno\n-dos\n+${text}\n \n`;

beforeAll(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true });
  world = new World();
  mine = world.init("pila");
  world.commit("pila", "Inicio", { "base.txt": "uno\ndos\n\n" });
  git("switch -q -c acceso");
  world.commit("pila", "Formulario de acceso", { "acceso.txt": "1\n" });
  git("branch manual");
  world.commit("pila", "Validar la clave", { "clave.txt": "1\n" });
  git("switch -q -c acceso-google");
  world.commit("pila", "Entrar con Google", { "google.txt": "1\n" });
  world.commit("pila", "Botón de Google", { "boton.txt": "1\n" });
  git("switch -q manual");
  world.commit("pila", "Escribir el manual", { "manual.txt": "1\n" });
  git("switch -q main");
  world.commit("pila", "Cambios en main", { "main.txt": "1\n" });
  git("switch -q acceso-google");
  app = await launch(newProfile(), world.env);
  await app.resize(1280, 820);
  await openRepo(app, mine, { trust: true });
  await inSpanish(app);
}, 60_000);
afterAll(async () => {
  await closeAll();
  world.remove();
});

describe("branches one over another", () => {
  it("go along with the rebase of the one on top, and the one beside is offered", async () => {
    await branch("main", /^Rebasar acceso-google/);
    await planned("Mover también acceso");
    await shot("01-carry");
    const was = [at("acceso"), at("acceso-google")];
    await agree("Rebasar acceso-google");
    await said("acceso fue con ella");
    expect(log("acceso-google")).toEqual(["Botón de Google", "Entrar con Google", "Validar la clave", "Formulario de acceso", "Cambios en main", "Inicio"]);
    expect(at("acceso")).toBe(at("acceso-google~2"));
    await said("manual sigue encima de lo que había antes");
    await shot("02-left");
    await app.click("Traer 1 rama");
    await planned("Poner manual encima de «Formulario de acceso»: 1 commit");
    await shot("03-bring");
    await agree("Traer 1 rama");
    await said("manual movida con acceso-google");
    expect(log("manual")).toEqual(["Escribir el manual", "Formulario de acceso", "Cambios en main", "Inicio"]);
    expect(at("manual~1")).toBe(at("acceso~1"));
    const now = [at("acceso"), at("acceso-google")];
    await shown("manual");
    await app.menu("undo-git");
    await planned("acceso va con ella");
    await agree("Deshacerlo");
    await expect.poll(() => [at("acceso"), at("acceso-google")]).toEqual(was);
    await shown("acceso");
    await app.menu("redo-git");
    await planned("acceso va con ella");
    await agree("Rehacerlo");
    await expect.poll(() => [at("acceso"), at("acceso-google")]).toEqual(now);
  });

  it("go along with a change of message without being asked", async () => {
    await shown("acceso");
    await menuAt("[data-repo]:not([hidden]) [data-graph-scroll] [data-oid]", "Validar la clave");
    await pick("Editar la historia", "Cambiar el mensaje…");
    await app.until("the question", () => document.querySelector('form[role="dialog"]'));
    await app.fill('form[role="dialog"] textarea', "Validar la clave en el servidor");
    await agree("Cambiar el mensaje");
    await said("acceso fue con ella");
    expect(log("acceso")[0]).toBe("Validar la clave en el servidor");
    expect(at("acceso")).toBe(at("acceso-google~2"));
    const now = at("acceso-google");
    await shown("acceso");
    await app.menu("undo-git");
    await agree("Deshacerlo");
    await expect.poll(() => log("acceso-google")).toHaveLength(6);
    expect(log("acceso")[0]).toBe("Validar la clave");
    await shown("acceso");
    await app.menu("redo-git");
    await agree("Rehacerlo");
    await expect.poll(() => at("acceso-google")).toBe(now);
  });

  it("are found when something else rewrote it, and one with a conflict stays", async () => {
    git("switch -q acceso");
    world.write("pila", { "clave.txt": "2\n", "google.txt": "otra cosa\n" });
    git("add -A");
    git("commit -q --amend --no-edit");
    git(["branch", "ayuda", "acceso-google~1"]);
    git("switch -q main");
    await app.until("the new branch", () => document.querySelector("[data-refs]")!.textContent!.includes("ayuda"), undefined, 10_000);
    await shown("acceso");
    await pause(400);
    await branch("acceso", /^Traer las ramas que estaban encima/);
    await planned("se detendría en un conflicto en google.txt");
    expect(await dialog(app)).toContain("Rebasar ayuda paso a paso…");
    await shot("04-conflict");
    await agree("Cancelar");
    git("switch -q acceso");
    world.write("pila", { "google.txt": "" });
    git("rm -q -f google.txt");
    git("commit -q --amend --no-edit");
    await shown("acceso");
    await pause(600);
    await branch("acceso", /^Traer las ramas que estaban encima/);
    await planned("Poner ayuda encima de «Validar la clave en el servidor»: 1 commit");
    const was = at("ayuda");
    await agree("Traer 2 ramas");
    await said("movidas con acceso");
    expect(at("ayuda")).toBe(at("acceso-google~1"));
    expect(at("ayuda~1")).toBe(at("acceso"));
    await app.click(/^Deshacer$/);
    await expect.poll(() => at("ayuda")).toBe(was);
    await branch("manual", /^Traer las ramas que estaban encima/);
    await said("Ninguna rama quedó encima de una versión anterior de manual");
  });
});

describe("a branch open in a worktree", () => {
  it("is deleted with its folder, and both come back", async () => {
    folder = join(world.dir, "pila-ayuda");
    git(["worktree", "add", "-q", folder, "ayuda"]);
    writeFileSync(join(folder, "suelto.txt"), "sin confirmar\n");
    await app.until("the worktree", () => document.querySelector("[data-refs]")!.textContent!.includes("pila-ayuda"), undefined, 10_000);
    await branch("ayuda", "Eliminar la rama y su worktree");
    await planned("También se borra su carpeta");
    await shot("05-worktree");
    await app.click("Eliminar ambos", { within: '[role="dialog"], [role="alertdialog"]' });
    await planned("tiene trabajo sin confirmar");
    await agree("Cancelar");
    expect(existsSync(join(folder, "suelto.txt"))).toBe(true);
    git("clean -q -f", folder);
    await branch("ayuda", "Eliminar la rama y su worktree");
    await agree("Eliminar ambos");
    await said("ayuda eliminada, con su worktree");
    expect([existsSync(folder), git("branch --list ayuda")]).toEqual([false, ""]);
    await app.click(/^Deshacer$/);
    await expect.poll(() => existsSync(join(folder, "base.txt")), { timeout: 10_000 }).toBe(true);
    expect(git("branch --show-current", folder)).toBe("ayuda");
  });

  it("can be cleaned up with others", async () => {
    git(["branch", "-f", "vieja", "main"]);
    git(["worktree", "add", "-q", join(world.dir, "pila-vieja"), "vieja"]);
    await app.until("the other worktree", () => document.querySelector("[data-refs]")!.textContent!.includes("pila-vieja"), undefined, 10_000);
    await app.menu("tidy");
    await app.until("its row", () => document.querySelector('[data-tidy="vieja"]')?.textContent?.includes("con su worktree"), undefined, 10_000);
    await app.eval(() => document.querySelector<HTMLElement>('[data-tidy="vieja"] label')!.click());
    await app.click("Eliminar 1 rama", { within: '[data-centre="tidy"]' });
    await planned("también se borra su carpeta");
    await shot("06-tidy");
    await agree("Eliminar 1 rama");
    await said("1 rama eliminada");
    expect([existsSync(join(world.dir, "pila-vieja")), git("branch --list vieja")]).toEqual([false, ""]);
    await app.menu("tidy");
  });
});

describe("a patch that was copied", () => {
  const base = () => readFileSync(join(mine, "base.txt"), "utf8");
  it("is pasted, read and applied", async () => {
    await app.menu("paste-patch");
    await app.until("where to paste", () => document.querySelector('form[role="dialog"] textarea'));
    await app.fill('form[role="dialog"] textarea', patchOf("DOS").trimEnd() + "\n ");
    await shot("07-paste");
    await app.click("Ver qué cambia", { within: "form" });
    await planned("Aplicar el parche copiado");
    expect(await dialog(app)).toContain("base.txt +1 −1");
    await shot("08-patch");
    await agree("Aplicar el parche");
    await expect.poll(base).toBe("uno\nDOS\n\n");
    git("checkout -q -- base.txt");
  });

  it("is also taken where there is nothing to write in, and no other text is", async () => {
    const paste = (text: string) => app.eval((text) => {
      (document.activeElement as HTMLElement | null)?.blur();
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      document.body.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
    }, text);
    await paste("--- una lista\n- dos");
    await pause(300);
    expect(await dialog(app)).toBe("");
    await paste(patchOf("2"));
    await planned("Aplicar el parche copiado");
    await agree("Cancelar");
    expect(base()).toBe("uno\ndos\n\n");
  });
});
