import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { World } from "../fixtures/git.mjs";
import { PAYMENTS, project } from "../fixtures/worlds.mjs";
import { closeAll, launch, newProfile, type App } from "./driver";
import { dialog, inSpanish, openChange, openRepo, pause } from "./ui";

/** What other clients are chosen for: the history edited in place, conflicts said beforehand, branches
 *  cleaned up, any file as it was. With `GITFLOW_PICTURES=<folder>`, it leaves a picture of each. */
const OUT = process.env.GITFLOW_PICTURES;
let app: App, world: World, line: string, shop: { world: World; mine: string };

const shot = async (name: string) => {
  if (!OUT) return;
  await pause(450);
  await app.snapshot(join(OUT, `${name}.png`));
};
const git = (args: string | string[], at = line) => world.git(at, args) as string;
const subjects = (at = line) => git("log --reverse --format=%s", at).split("\n");
/** The menu of what `selector` finds with that text. */
const menuAt = (selector: string, text = "") =>
  app.until(`«${text}» in ${selector}`, ({ selector, text }) => {
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find((one) => one.getClientRects().length > 0 && one.innerText.includes(text));
    if (!el) return false;
    const box = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.x + Math.min(400, box.width / 2), clientY: box.y + 10 }));
    return true;
  }, { selector, text });
const pick = async (...path: (string | RegExp)[]) => {
  for (const item of path) await app.click(item, { within: '[role="menu"]:not(:has([aria-expanded="true"]))' });
};
const ROW = "[data-repo]:not([hidden]) [data-graph-scroll] [data-oid]";
const edit = async (commit: string, what: string | RegExp) => {
  await menuAt(ROW, commit);
  await pick("Editar la historia", what);
};
const section = async (name: string, what: string | RegExp) => {
  await menuAt('[data-refs] [role="treeitem"]', name);
  await pick(what);
};
const said = (text: string) => app.until(`it to say «${text}»`, (text) => [...document.querySelectorAll('[role="status"], [role="alert"]')].some((one) => one.textContent?.includes(text)), text, 15_000);
const asked = () => app.until("the question", () => document.querySelector('form[role="dialog"]'));
const planned = (text: string) => app.until(`the plan «${text}»`, (text) => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].at(-1)?.textContent?.includes(text), text);
const agree = (name: string | RegExp) => app.click(name, { within: '[role="dialog"], [role="alertdialog"]' });
const clear = () => app.until("the last one to go", () => !document.querySelector('[role="dialog"], [role="alertdialog"]'));

beforeAll(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true });
  shop = project();
  world = shop.world;
  line = world.init("linea");
  for (const [name, files] of [
    ["Inicio", { "leeme.txt": "hola\n" }], ["Uno", { "uno.txt": "1\n" }], ["Dos", { "dos.txt": "2\n" }], ["Tres", { "tres.txt": "3\n" }],
    ["Cuatro", { "leeme.txt": "hola a todos\n" }], ["Cinco", { "leeme.txt": "hola a todas las personas\n" }], ["Seis", { "seis.txt": "6\n" }],
  ] as const) world.commit("linea", name, files);
  app = await launch(newProfile(), world.env);
  await app.resize(1280, 820);
  await openRepo(app, line, { trust: true });
  await inSpanish(app);
}, 60_000);
afterAll(async () => {
  await closeAll();
  world.remove();
});

describe("the history, edited in place", () => {
  it("changes the message of a commit that is not the last", async () => {
    await edit("Dos", "Cambiar el mensaje…");
    await asked();
    await shot("01-reword");
    await app.fill('form[role="dialog"] textarea', "Dos, bien dicho\n\nCon su porqué.");
    await agree("Cambiar el mensaje");
    await said("main escrita de nuevo");
    expect(subjects()).toEqual(["Inicio", "Uno", "Dos, bien dicho", "Tres", "Cuatro", "Cinco", "Seis"]);
    expect(git(["log", "-1", "--format=%b", "HEAD~4"])).toBe("Con su porqué.");
    expect(git("status --porcelain")).toBe("");
    // What is on show is the commit as it is now.
    await app.until("the new one on show", (oid) => document.querySelector("[data-inspector]")?.textContent?.includes(oid), git("rev-parse HEAD~4").slice(0, 7));
  });

  it("joins one with the one before, with both messages at hand", async () => {
    await edit("Cinco", "Unir con el anterior…");
    await asked();
    expect(await app.eval(() => document.querySelector<HTMLTextAreaElement>('form[role="dialog"] textarea')!.value)).toBe("Cuatro\n\nCinco");
    await app.fill('form[role="dialog"] textarea', "Saludar a todas las personas");
    await agree("Unir 2 commits");
    await app.until("one commit", () => !document.querySelector("[data-graph-scroll]")!.textContent!.includes("Cuatro"), undefined, 15_000);
    expect(subjects()).toEqual(["Inicio", "Uno", "Dos, bien dicho", "Tres", "Saludar a todas las personas", "Seis"]);
    expect(git("show HEAD~1:leeme.txt")).toBe("hola a todas las personas");
  });

  it("moves one, and puts in another what was forgotten", async () => {
    await edit("Tres", "Mover antes del anterior");
    await app.until("the new order", () => {
      const text = document.querySelector("[data-graph-scroll]")!.textContent!;
      return text.indexOf("Dos, bien") < text.indexOf("Tres");
    }, undefined, 15_000);
    expect(subjects().slice(1, 4)).toEqual(["Uno", "Tres", "Dos, bien dicho"]);

    world.write("linea", { "uno.txt": "1\nuno\n", "suelto.txt": "sin preparar\n" });
    git("add uno.txt");
    await app.until("what is staged", () => document.querySelector("[data-graph-scroll]")!.textContent!.includes("cambio"), undefined, 10_000).catch(() => {});
    await app.menu("refresh").catch(() => {});
    await pause(900);
    await edit("Uno", "Añadir lo preparado a este commit");
    await planned("Añadir lo preparado a");
    await shot("02-fixup");
    await agree("Añadir al commit");
    await app.until("it to end", () => !document.querySelector('[role="dialog"]'), undefined, 15_000);
    // What was not staged comes back last of all.
    await expect.poll(() => [git("show HEAD~4:uno.txt"), git("status --porcelain"), git("stash list")], { timeout: 15_000 }).toEqual(["1\nuno", "?? suelto.txt", ""]);
    expect(subjects()).toHaveLength(6);
    await app.until("it on show", (oid) => !!document.querySelector(`[data-repo]:not([hidden]) [data-graph-scroll] [data-oid="${oid}"]`), git("rev-parse HEAD"), 15_000);
  });

  it("says that a commit left out would be missed, and leaves out one that is not", async () => {
    world.commit("linea", "Saludar en voz alta", { "leeme.txt": "HOLA A TODAS LAS PERSONAS\n" });
    await app.until("the new commit", () => document.querySelector("[data-graph-scroll]")!.textContent!.includes("en voz alta"), undefined, 15_000);
    const before = git("rev-parse HEAD");
    await edit("Saludar a todas", "Dejar fuera de la rama…");
    await planned("Se esperan conflictos en 1 archivo");
    expect(await dialog(app)).toContain("leeme.txt");
    await shot("03-drop-conflict");
    await app.press("Escape");
    await clear();
    expect(git("rev-parse HEAD")).toBe(before);

    await edit("Seis", "Dejar fuera de la rama…");
    await planned("Dejar 1 commit fuera de main");
    expect(await dialog(app)).toContain("No se esperan conflictos");
    await agree("Dejar fuera 1 commit");
    await app.until("it to be out", () => !document.querySelector("[data-graph-scroll]")!.textContent!.includes("Seis"), undefined, 15_000);
    expect(subjects()).not.toContain("Seis");
    expect(git("for-each-ref --format=%(objectname) refs/gitflow/backups")).toContain(before);
  });
});

describe("the branches of git-flow", () => {
  it("sets it up, starts a release and finishes it", async () => {
    await section("Ramas", "Configurar git-flow…");
    await asked();
    await shot("04-flow-setup");
    await agree("Guardar");
    await said("Git-flow configurado: main y develop");
    expect(git("config gitflow.branch.develop")).toBe("develop");

    await section("Ramas", "Empezar una release…");
    await asked();
    await app.fill('form[role="dialog"] input', "1.0.0");
    await agree("Crear");
    await app.until("the branch", () => document.querySelector("[data-refs]")!.textContent!.includes("1.0.0"), undefined, 10_000);
    expect(git("branch --show-current")).toBe("release/1.0.0");
    world.commit("linea", "Preparar la versión", { "version.txt": "1.0.0\n" });
    await app.until("the commit", () => document.querySelector("[data-graph-scroll]")!.textContent!.includes("Preparar la versión"), undefined, 15_000);

    await section("Ramas", "Terminar release/1.0.0…");
    await planned("Crear el tag 1.0.0 en main");
    await shot("05-flow-finish");
    await agree("Terminar release/1.0.0");
    await said("release/1.0.0 terminada");
    expect(git("tag")).toBe("1.0.0");
    expect(git("branch --format=%(refname:short)").split("\n").sort()).toEqual(["develop", "main"]);
    for (const branch of ["main", "develop"]) expect(git(`show ${branch}:version.txt`)).toBe("1.0.0");
    expect(git("branch --show-current")).toBe("develop");
  });
});

describe("a part of the work, put away or brought in", () => {
  it("keeps what is staged, or a copy of everything", async () => {
    world.write("linea", { "uno.txt": "preparado\n", "dos.txt": "sin preparar\n" });
    git("add uno.txt");
    await pause(1500);
    // With no stash yet there is no list of them: it is beside the button.
    await app.click("Más formas de guardar");
    await pick("Guardar solo lo preparado en un stash…");
    await asked();
    await app.fill('form[role="dialog"] input', "Solo uno");
    await agree(/^Guardar/);
    await app.until("the stash", () => document.querySelector("[data-refs]")!.textContent!.includes("Solo uno"), undefined, 10_000);
    expect(git("stash show --name-only stash@{0}")).toBe("uno.txt");
    expect(git("diff --name-only HEAD")).toBe("dos.txt");

    await section("Stashes", "Guardar una copia sin tocar nada…");
    await asked();
    await agree(/^Guardar/);
    await said("Tus cambios siguen donde estaban");
    expect(git("stash list").split("\n")).toHaveLength(2);
    expect(git("diff --name-only HEAD")).toBe("dos.txt");
  });

  it("applies a patch whole, after saying what it changes", async () => {
    const patch = join(world.dir, "cambio.patch");
    writeFileSync(patch, `${git("diff")}\n`);
    git("checkout -q -- dos.txt");
    await pause(1500);
    await app.choose(patch);
    await app.menu("patch");
    await planned("Aplicar cambio.patch");
    await shot("06-patch");
    await agree("Aplicar el parche");
    await said("Parche aplicado a 1 archivo");
    expect(readFileSync(join(line, "dos.txt"), "utf8")).toBe("sin preparar\n");
    // Again it does not fit, and it says so before.
    await app.choose(patch);
    await app.menu("patch");
    await planned("No encaja en estos archivos");
    await app.press("Escape");
    await clear();
  });
});

describe("what there was", () => {
  it("shows every file of a commit and puts one back", async () => {
    git("checkout -q -- .");
    await pause(1200);
    await app.eval((s) => [...document.querySelectorAll<HTMLElement>(s)].find((one) => one.innerText.includes("Tres"))!.click(), ROW);
    await app.click("Todos", { within: "[data-inspector]" });
    await app.until("all of them", () => !!document.querySelector('[data-inspector] [data-file="leeme.txt"]'));
    await app.eval(() => document.querySelector<HTMLElement>('[data-inspector] [data-file="leeme.txt"]')!.click());
    await app.until("the file then", () => document.querySelector('[data-centre="then"]')?.textContent?.includes("hola"));
    await shot("07-then");
    await menuAt('[data-inspector] [data-file="leeme.txt"]');
    await pick(/^Volver a dejarlo como aquí…/);
    await planned("Dejar 1 archivo como en");
    await agree("Dejar como entonces");
    await said("1 archivo como en");
    expect(readFileSync(join(line, "leeme.txt"), "utf8")).toBe("hola\n");
    expect(git("status --porcelain").split("\n").map((one) => one.trim())).toContain("M leeme.txt");
  });
});

describe("a project with some months behind it", () => {
  beforeAll(async () => {
    const at = shop.mine;
    // One joined by squash, whose commits are nowhere else, and one that was not joined.
    git("branch -q arreglo main", at);
    git(["worktree", "add", "-q", world.path("aparte"), "arreglo"], at);
    world.commit("aparte", "Cambiar el pie", { "src/pie.js": "export const footer = '2027';\n" });
    world.commit("aparte", "Cambiar el pie otra vez", { "src/pie.js": "export const footer = '2028';\n" });
    git("checkout -q --detach", "aparte");
    git("checkout -q -B unir main", "aparte");
    git("merge -q --squash arreglo", "aparte");
    git(["commit", "-q", "-m", "Pie de página (#12)"], "aparte");
    git("checkout -q --detach", "aparte");
    git("branch -q -f main unir", at);
    git("branch -q -D unir", at);
    git(["worktree", "remove", "--force", world.path("aparte")], at);
    await openRepo(app, at, { trust: false });
    await app.click("Confiar en este repositorio");
    await agree("Confiar en este repositorio");
    await app.until("it to be trusted", () => !document.body.innerText.includes("aún no es de confianza") && !document.querySelector('[role="dialog"], [role="alertdialog"]'));
  }, 60_000);

  it("reads the code with the colours of its language", async () => {
    await openChange(app, "src/pagos.js");
    const kinds = () => app.eval(() => new Set([...document.querySelectorAll<HTMLElement>("[data-diff] [role=option] span")].map((one) => one.style.color || one.className).filter((one) => /code/.test(one))).size);
    await app.until("the colours", () => [...document.querySelectorAll<HTMLElement>("[data-diff] [role=option] span")].some((one) => /code/.test(one.className + one.style.color)));
    expect(await kinds()).toBeGreaterThanOrEqual(3);
    // The name of the file is whole, and nothing is over anything else.
    expect(await app.eval(() => {
      const parts = [...document.querySelectorAll<HTMLElement>('[data-centre="diff"] > header > *')].map((one) => one.getBoundingClientRect());
      const name = document.querySelector<HTMLElement>('[data-centre="diff"] header bdi')!;
      return { apart: parts.every((one, i) => i === 0 || one.left >= parts[i - 1].right - 0.5), whole: name.parentElement!.scrollWidth <= name.parentElement!.clientWidth, name: name.textContent };
    })).toEqual({ apart: true, whole: true, name: "src/pagos.js" });
    expect(await app.eval(() => document.querySelector("[data-diff]")!.textContent)).toContain(PAYMENTS[2]);
    await shot("08-colours");
    await app.menu("toggle-theme");
    await shot("09-colours-dark");
    await app.menu("toggle-theme");
    await app.press("Escape");
  });

  it("cleans up what is already joined, also by squash", async () => {
    const at = shop.mine;
    const [fix, tip] = [git("rev-parse fix/acentos", at), git("rev-parse arreglo", at)];
    await section("Ramas", "Limpiar ramas…");
    await app.until("the branches", () => document.querySelector('[data-tidy="arreglo"]') && document.querySelector('[data-tidy="fix/acentos"]'), undefined, 10_000);
    const seen = await app.eval(() => document.querySelector<HTMLElement>('[data-centre="tidy"]')!.innerText);
    expect(seen).toContain("Sus cambios están en main, como otros commits");
    expect(seen).not.toContain("feature/pagos");
    await app.click("Elegir todas estas");
    await shot("10-tidy");
    await app.click("Eliminar 2 ramas");
    await planned("Eliminar 2 ramas");
    await shot("11-tidy-plan");
    await agree("Eliminar 2 ramas");
    await said("2 ramas eliminadas");
    expect(git("branch --format=%(refname:short)", at).split("\n")).not.toContain("arreglo");
    await app.click("Deshacer", { within: '[role="status"]' });
    await app.until("them back", () => !!document.querySelector('[data-tidy="arreglo"]') && !!document.querySelector('[data-tidy="fix/acentos"]'), undefined, 10_000);
    expect([git("rev-parse fix/acentos", at), git("rev-parse arreglo", at)]).toEqual([fix, tip]);
    await app.press("Escape");
  });

  it("opens again the tab that was closed", async () => {
    const tabs = () => app.eval(() => document.querySelectorAll('[role="tab"]').length);
    const before = await tabs();
    await app.menu("close-tab");
    await app.until("one less", (n) => document.querySelectorAll('[role="tab"]').length === n - 1, before);
    await app.menu("reopen-tab");
    await app.until("it again", (path) => !!document.querySelector(`[data-repo="${CSS.escape(path)}"] [data-graph-scroll]`), shop.mine, 10_000);
    expect(await tabs()).toBe(before);
  });
});
