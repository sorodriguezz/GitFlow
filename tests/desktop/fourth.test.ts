import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { World } from "../fixtures/git.mjs";
import { closeAll, launch, newProfile, type App } from "./driver";
import { inGraph, dialog, inSpanish, openRepo, pause } from "./ui";

/** A branch whose lower half was joined by squash, and patches that are commits. With
 *  `GITFLOW_PICTURES=<folder>`, it leaves a picture of each. */
const OUT = process.env.GITFLOW_PICTURES;
let app: App, world: World, mine: string;

const shot = async (name: string) => {
  if (!OUT) return;
  await pause(450);
  await app.snapshot(join(OUT, `${name}.png`));
};
const git = (args: string | string[]) => world.git(mine, args) as string;
const log = (rev: string) => git(`log --format=%s ${rev}`).split("\n");
const at = (rev: string) => git(`rev-parse ${rev}`);
const branch = async (name: string, what: string | RegExp) => {
  await app.menuOf('[data-refs] [role="treeitem"]', name, "line");
  await app.click(what, { within: '[role="menu"]:not(:has([aria-expanded="true"]))' });
};
const said = (text: string) => app.until(`it to say «${text}»`, (text) => [...document.querySelectorAll('[role="status"], [role="alert"]')].some((one) => one.textContent?.includes(text)), text, 15_000);
const planned = (text: string) => app.until(`the plan «${text}»`, (text) => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].at(-1)?.innerText.replace(/\s+/g, " ").includes(text), text, 10_000);
const agree = async (name: string | RegExp) => {
  await app.click(name, { within: '[role="dialog"], [role="alertdialog"]' });
  await app.until("the question to go", () => !document.querySelector('[role="dialog"], [role="alertdialog"]'));
};
const mode = (value: string) => app.eval((value) => document.querySelector<HTMLInputElement>(`[role="dialog"] input[name="mode"][value="${value}"]`)!.click(), value);
const paste = async (text: string) => {
  await app.eval((text) => {
    (document.activeElement as HTMLElement | null)?.blur();
    const data = new DataTransfer();
    data.setData("text/plain", text);
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
};

beforeAll(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true });
  world = new World();
  mine = world.init("web");
  world.commit("web", "Inicio", { "acceso.txt": "uno\ndos\ntres\n" });
  git("switch -q -c acceso");
  world.commit("web", "Formulario de acceso", { "acceso.txt": "uno\nformulario\ntres\n" });
  world.commit("web", "Validar la clave", { "acceso.txt": "uno\nformulario\nclave\n" });
  git("switch -q -c acceso-google");
  world.commit("web", "Entrar con Google", { "acceso.txt": "uno\nformulario\ngoogle\n" });
  world.commit("web", "Botón de Google", { "boton.txt": "1\n" });
  git("switch -q main");
  world.commit("web", "Portada nueva", { "portada.txt": "1\n" });
  git("merge -q --squash acceso");
  git(["commit", "-q", "-m", "Acceso (#12)"]);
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

describe("a branch over another that was joined by squash", () => {
  it("only replays what is missing", async () => {
    await branch("main", /^Rebasar acceso-google/);
    await planned("Solo lo que falta");
    await planned("main ya tiene los 2 primeros commits de acceso-google");
    await planned("Tomar 2 commits de acceso-google");
    await planned("No se esperan conflictos");
    await planned("Ya en main: 2 commits que no se repiten");
    await shot("01-missing");
    await mode("every");
    await planned("Tomar 4 commits de acceso-google");
    await planned("Se esperan conflictos");
    await shot("02-every");
    await mode("missing");
    const was = at("acceso-google");
    await agree("Rebasar acceso-google");
    await said("acceso-google está encima de main");
    expect(log("acceso-google")).toEqual(["Botón de Google", "Entrar con Google", "Acceso (#12)", "Portada nueva", "Inicio"]);
    const now = at("acceso-google");
    await inGraph(app, now);
    await app.menu("undo-git");
    await agree("Deshacerlo");
    await expect.poll(() => at("acceso-google")).toBe(was);
    await inGraph(app, now, false);
  });

  it("goes on when what it was going to put away is no longer there", async () => {
    const was = at("acceso-google");
    const file = git("ls-files").split("\n")[0];
    world.append(mine, file, "sin confirmar\n");
    await app.until("the change", () => document.querySelector("[data-graph-scroll]")!.textContent!.includes("sin confirmar"), undefined, 10_000);
    await branch("main", /^Rebasar acceso-google/);
    await planned("Guardar");
    git(["checkout", "-q", "--", file]);
    await agree("Rebasar acceso-google");
    // The same was said of the one before.
    await expect.poll(() => at("acceso-google"), { timeout: 15_000 }).not.toBe(was);
    expect([git("stash list"), git("status --porcelain")]).toEqual(["", ""]);
    const now = at("acceso-google");
    await inGraph(app, now);
    await app.menu("undo-git");
    await agree("Deshacerlo");
    await expect.poll(() => at("acceso-google")).toBe(was);
    await inGraph(app, now, false);
  });

  it("hands the step by step plan only what is missing", async () => {
    await branch("main", /^Rebasar acceso-google/);
    await planned("Solo lo que falta");
    await agree("Elegir qué hacer con cada commit…");
    await app.until("the plan", () => document.body.innerText.includes("Plan de rebase de acceso-google") && document.body.innerText.includes("Quedan 2 commits"));
    await shot("03-steps");
    await app.click("Rebasar acceso-google");
    await expect.poll(() => log("acceso-google")).toEqual(["Botón de Google", "Entrar con Google", "Acceso (#12)", "Portada nueva", "Inicio"]);
  });

  it("goes to where the other is when nothing is left", async () => {
    git("switch -q acceso");
    await pause(700);
    await branch("main", /^Rebasar acceso(?!-)/);
    await planned("Dejar acceso donde está main");
    await shot("04-nothing");
    await agree("Rebasar acceso");
    await said("acceso está donde está main");
    await expect.poll(() => at("acceso")).toBe(at("main"));
  });
});

describe("a branch over another that was touched up when it was joined", () => {
  it("offers to leave out what is almost there, and says what is not", async () => {
    git("switch -q main");
    git("switch -q -c pagos");
    world.commit("web", "Formulario de pago", { "pago.txt": "nombre del titular\nnumero de tarjeta\nfecha de caducidad\ncodigo de seguridad\n" });
    world.commit("web", "Resumen del pago", { "resumen.txt": "total a pagar\nimpuestos incluidos\n" });
    git("switch -q -c pagos-cuotas");
    world.commit("web", "Pagar en cuotas", { "pago.txt": "nombre del titular\nnumero de tarjeta\nfecha de caducidad\ncodigo de seguridad\nnumero de cuotas\n" });
    git("switch -q main");
    git("merge -q --squash pagos");
    world.write("web", { "pago.txt": "nombre del titular\nnumero de la tarjeta\nfecha de caducidad\ncodigo de seguridad\n" });
    git("add -A");
    git(["commit", "-q", "-m", "Pagos (#15)"]);
    git("switch -q pagos-cuotas");
    await pause(700);
    await branch("main", /^Rebasar pagos-cuotas/);
    await planned("Dejar fuera los 2 primeros, que ya parecen estar");
    await planned("«Pagos (#15)», en main, es casi lo mismo, con retoques");
    await planned("1 de tus líneas no está en «Pagos (#15)» como la dejaste");
    await planned("pago.txt 1");
    await planned("No se esperan conflictos");
    await shot("05-looks");
    await mode("every");
    await planned("Se esperan conflictos");
    await mode("looks");
    await agree("Rebasar pagos-cuotas");
    await said("pagos-cuotas está encima de main");
    expect(log("pagos-cuotas").slice(0, 2)).toEqual(["Pagar en cuotas", "Pagos (#15)"]);
    expect(git("show pagos-cuotas:pago.txt")).toContain("numero de la tarjeta");
    git("switch -q main");
    git("reset -q --hard HEAD~1");
  });
});

describe("⌘V over the window", () => {
  const PATCH = "diff --git a/portada.txt b/portada.txt\n--- a/portada.txt\n+++ b/portada.txt\n@@ -1 +1 @@\n-1\n+Hola\n";
  it.runIf(process.platform === "darwin")("reads the patch that was copied, and leaves any other text alone", async () => {
    await pause(700);
    expect(await app.paste("una lista\n- dos\n")).toEqual({ key: "⌘v", enabled: true });
    await pause(500);
    expect(await dialog(app)).toBe("");
    expect(await app.paste(PATCH)).toEqual({ key: "⌘v", enabled: true });
    await planned("Aplicar el parche copiado");
    await planned("portada.txt +1");
    await agree("Aplicar el parche");
    await said("Parche aplicado a 1 archivo");
    expect(git("diff --stat")).toContain("portada.txt");
    git("checkout -q -- portada.txt");
  });
});

describe("a patch that is made of commits", () => {
  let series: string;
  it("makes them, with who wrote them", async () => {
    git("switch -q main");
    world.commit("web", "Textos de la portada", { "portada.txt": "Hola\n" });
    git(["commit", "-q", "--amend", "--no-edit", "--author", "Zoë <zoe@example.invalid>"]);
    world.commit("web", "Añadir el pie", { "pie.txt": "1\n" });
    series = `${git("format-patch -2 --stdout")}\n`;
    git("reset -q --hard HEAD~2");
    await pause(700);
    await paste(series);
    await planned("Crear los 2 commits");
    await planned("Textos de la portada De Zoë");
    await shot("06-commits");
    await agree("Aplicar el parche");
    await said("2 commits del parche en main");
    expect(git("log -2 --format=%an:%s").split("\n")[1]).toBe("Zoë:Textos de la portada");
    const tip = at("main");
    await inGraph(app, tip);
    await app.menu("undo-git");
    await planned("Textos de la portada · Añadir el pie");
    await shot("07-undo");
    await agree("Deshacerlo");
    await expect.poll(() => log("main")[0]).toBe("Acceso (#12)");
    expect(git("status --short")).toBe("");
    await inGraph(app, tip, false);
    await app.menu("redo-git");
    await agree("Rehacerlo");
    await expect.poll(() => log("main").slice(0, 2)).toEqual(["Añadir el pie", "Textos de la portada"]);
    git("reset -q --hard HEAD~2");
  });

  it("or only changes the files, when that is what is wanted or what can be done", async () => {
    await pause(700);
    await paste(series);
    await planned("Crear los 2 commits");
    await mode("files");
    await planned("Cambiar 2 archivos de la carpeta");
    await agree("Aplicar el parche");
    await said("Parche aplicado a 2 archivos");
    expect(git("status --short").split("\n")).toHaveLength(2);
    expect(log("main")[0]).toBe("Acceso (#12)");
    git("reset -q --hard");
    git("clean -fdq");
    world.write("web", { "otro.txt": "1\n" });
    git("add otro.txt");
    await pause(700);
    await paste(series);
    await planned("Cambiar 2 archivos de la carpeta");
    await mode("commits");
    await planned("Hay cambios preparados que se mezclarían con estos");
    await shot("08-staged");
    expect(await dialog(app)).not.toContain("De Zoë");
    await agree("Cancelar");
  });
});
