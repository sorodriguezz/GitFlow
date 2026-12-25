import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { incompatible, journey, PAYMENTS } from "../fixtures/worlds.mjs";
import { closeAll, launch, newProfile, type App } from "./driver";
import { dialog, drag, inSpanish, openChange, pause, pickLines } from "./ui";

/**
 * The demonstration the product is asked for, in the real window and against git: two lines of a file
 * are committed while the rest waits, the branch is published, `main` goes another way from another
 * clone, and the branch is rebased by dragging it. git itself says, after each step, what there is.
 */
const PICTURES = process.env.GITFLOW_PICTURES;
const worlds: { remove: () => void }[] = [];

afterEach(async () => {
  await closeAll();
  worlds.splice(0).forEach((world) => world.remove());
});
afterAll(closeAll);

const text = (lines: string[]) => `${lines.join("\n")}\n`;
const DISCOUNT = "    sum += item.price - (item.discount ?? 0);";
const RECEIPT = "  return `Pedido ${order.id}: ${total(order.items)}`;";

async function published() {
  const it = journey();
  worlds.push(it.world);
  const git = (args: string | string[], at = "tienda") => it.world.git(at, args) as string;
  const app = await launch(newProfile(), it.world.env);
  await app.resize(1440, 900);
  const shot = async (name: string) => {
    if (!PICTURES) return;
    mkdirSync(PICTURES, { recursive: true });
    await pause(400);
    await app.snapshot(join(PICTURES, `journey-${name}.png`));
  };
  await inSpanish(app);
  await app.choose(it.mine);
  await app.menu("open");
  await app.click("Confiar en este repositorio");
  await app.click("Confiar en este repositorio", { within: '[role="dialog"], [role="alertdialog"]' });

  // `feature/pagos`, from `main`.
  await app.menu("branch");
  await app.fill('[role="dialog"] input', "feature/pagos");
  await app.click("Crear");
  await app.until("the branch", () => document.querySelector("[data-graph-scroll]")?.textContent?.includes("feature/pagos"));
  expect(git("branch --show-current")).toBe("feature/pagos");

  // The file has two things in it. Only the first goes in the commit.
  const lines = [...PAYMENTS];
  lines[5] = DISCOUNT;
  lines[11] = RECEIPT;
  it.world.write("tienda", { "src/pagos.js": text(lines), "notas.txt": "Preguntar por los plazos.\n" });
  await openChange(app, "src/pagos.js");
  await pickLines(app, "sum += item.price;", "item.discount");
  await shot("01-lines");
  await app.click("Preparar 2 líneas");
  await app.until("the file on both sides", () => document.querySelectorAll('[data-inspector] [data-file="src/pagos.js"]').length === 2);
  await shot("02-partial");
  const only = [...PAYMENTS];
  only[5] = DISCOUNT;
  expect(git("show :src/pagos.js")).toBe(text(only).trimEnd());
  expect(git("status --porcelain=v1")).toBe("MM src/pagos.js\n?? notas.txt");

  await app.fill("[data-commit-subject]", "Descontar las rebajas del total");
  await app.click("Confirmar 1 archivo en feature/pagos");
  await app.until("the commit", () => document.querySelector("[data-graph-scroll]")?.textContent?.includes("Descontar las rebajas"));
  expect(git("show HEAD:src/pagos.js")).toBe(text(only).trimEnd());
  expect(git("status --porcelain=v1")).toBe("M src/pagos.js\n?? notas.txt".replace(/^/, " "));

  // It goes to the remote after saying where.
  await app.click(/^Push/);
  await app.until("the plan", () => document.querySelector('[role="dialog"]')?.textContent?.includes("refs/heads/feature/pagos"));
  expect(await dialog(app)).toContain("Crear refs/heads/feature/pagos en origin");
  expect(git("for-each-ref refs/heads/feature", "remoto.git")).toBe("");
  await app.click("Publicar feature/pagos", { within: '[role="dialog"]' });
  await app.until("the push", () => document.body.innerText.includes("refs/heads/feature/pagos está en origin"));
  expect(git("rev-parse feature/pagos", "remoto.git")).toBe(git("rev-parse HEAD"));

  // The colleague changes the same line on `main`.
  incompatible(it);
  await app.click("Fetch");
  await app.until("what came", () => document.querySelector("[data-graph-scroll]")?.textContent?.includes("Contar la cantidad"));
  // `main` is brought up to date without leaving the branch.
  await drag(app, "remote:origin/main", "branch:main");
  await app.click(/^Avanzar main/, { within: '[role="menu"]' });
  await app.until("main to advance", () => document.body.innerText.includes("main está al día"));
  expect(git("rev-parse main")).toBe(git("rev-parse main", "remoto.git"));
  return { ...it, git, app, shot };
}

/** Compares, drags the branch on `main`, looks at the plan and begins. It stops at the conflict. */
async function rebase(app: App, git: (args: string | string[]) => string, shot: (name: string) => Promise<void>) {
  await drag(app, "branch:feature/pagos", "branch:main");
  const offered = await app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((one) => one.innerText.replace(/\s+/g, " ").trim()));
  expect(offered).toContain("Rebasar feature/pagos sobre main");
  expect(offered).toContain("Fusionar feature/pagos en main");
  await shot("03-menu");
  await app.click(/^Comparar /, { within: '[role="menu"]' });
  await app.until("the comparison", () => document.querySelector("[data-inspector]")?.textContent?.includes("Solo en"));
  await shot("04-compare");

  const before = git("for-each-ref");
  await drag(app, "branch:feature/pagos", "branch:main");
  await app.click("Rebasar feature/pagos sobre main", { within: '[role="menu"]' });
  await app.until("the plan", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Rebasar feature/pagos sobre main"));
  const plan = await dialog(app);
  expect(plan).toContain("Guardar en un stash el trabajo sin confirmar");
  expect(plan).toContain("Descontar las rebajas del total");
  await shot("05-plan");
  // Looking changed nothing.
  expect(git("for-each-ref")).toBe(before);
  await app.click(/^Rebasar feature\/pagos$/, { within: '[role="dialog"]' });
  await app.until("the conflict", () => document.body.innerText.includes("1 archivo con conflictos por resolver"), undefined, 15_000);
  expect(git("stash list")).toContain("Antes de: Rebasar feature/pagos sobre main");
  expect(git("ls-files --others")).toBe("");
  expect(git("diff --name-only --diff-filter=U")).toBe("src/pagos.js");
}

describe("the demonstration", () => {
  it("rebases with a conflict and gives the work back", { timeout: 90_000 }, async () => {
    const { app, git, shot } = await published();
    const tip = git("rev-parse HEAD");
    await rebase(app, git, shot);

    await app.click("Resolver");
    await app.until("the two sides", () => document.querySelector('[data-centre="conflict"]')?.textContent?.includes("tu commit que se repite"));
    const sides = await app.eval(() => document.querySelector<HTMLElement>('[data-centre="conflict"]')!.innerText.replace(/\s+/g, " "));
    expect(sides).toContain("lo que ya está en la nueva base");
    await shot("06-conflict");
    // Neither side is enough: the result is written by hand.
    await app.click("Usar B");
    const value = await app.eval(() => document.querySelector<HTMLTextAreaElement>('[data-centre="conflict"] textarea')!.value);
    expect(value).not.toContain("<<<<<<<");
    const both = "    sum += (item.price - (item.discount ?? 0)) * item.quantity;";
    await app.fill('[data-centre="conflict"] textarea', value.replace(DISCOUNT, both));
    await shot("07-result");
    await app.click("Guardar como resuelto");
    await app.until("nothing left", () => document.body.innerText.includes("Está todo resuelto"));
    await app.click("Continuar");
    await app.until("the end", () => document.body.innerText.includes("El rebase terminó"), undefined, 15_000);

    // The graph is a line: the branch is over `main`, one commit ahead.
    expect(git("rev-parse HEAD~1")).toBe(git("rev-parse main"));
    expect(git("show HEAD:src/pagos.js")).toContain(both);
    expect(git("log -1 --format=%s")).toBe("Descontar las rebajas del total");
    const rows = await app.eval(() => [...document.querySelectorAll<HTMLElement>("[data-graph-scroll] [data-row]")].slice(0, 6).map((one) => one.innerText.replace(/\s+/g, " ")));
    expect(rows.findIndex((row) => row.includes("Descontar las rebajas"))).toBeLessThan(rows.findIndex((row) => row.includes("Documentar cómo")));

    // What was put away comes back, and only that.
    await app.click("Devolverlo");
    await app.until("the work back", () => document.body.innerText.includes("Stash aplicado y quitado de la lista"));
    await shot("08-done");
    expect(git("stash list")).toBe("");
    expect(git("status --porcelain=v1").split("\n").map((one) => one.trim()).sort()).toEqual(["?? notas.txt", "M src/pagos.js"]);
    expect(git("diff")).toContain(`+${RECEIPT}`);
    // Where the branch was is kept, for itself and in nobody's way.
    expect(git("for-each-ref --format=%(objectname) refs/gitflow/backups")).toContain(tip);
  });

  it("aborting the rebase leaves everything as it was", { timeout: 90_000 }, async () => {
    const { app, git, shot } = await published();
    const [tip, refs, diff] = [git("rev-parse HEAD"), git("for-each-ref refs/heads refs/remotes"), git("diff")];
    await rebase(app, git, async () => {});
    await app.click("Abortar");
    await app.click("Abortar el rebase", { within: '[role="dialog"], [role="alertdialog"]' });
    await app.until("the abort", () => document.body.innerText.includes("Se abortó el rebase"));
    expect(git("rev-parse HEAD")).toBe(tip);
    expect(git("branch --show-current")).toBe("feature/pagos");
    expect(git("for-each-ref refs/heads refs/remotes")).toBe(refs);
    await app.click("Devolverlo");
    await app.until("the work back", () => document.body.innerText.includes("Stash aplicado y quitado de la lista"));
    expect(git("diff")).toBe(diff);
    expect(git("status --porcelain=v1")).toContain("?? notas.txt");
    await shot("09-aborted");
  });

  it("does not write over a remote that moved after it was looked at", { timeout: 90_000 }, async () => {
    const { app, git, world, shot } = await published();
    await rebase(app, git, async () => {});
    await app.click("Resolver");
    await app.click("Usar B");
    await app.click("Guardar como resuelto");
    await app.click("Continuar");
    await app.until("the end", () => document.body.innerText.includes("El rebase terminó"), undefined, 15_000);

    // The branch is rewritten: publishing it means replacing the remote's, so it is looked at first.
    await app.click(/^Push/);
    await app.click("Reemplazar la rama remota…", { within: '[role="dialog"], [role="alertdialog"]' });
    await app.until("the review", () => document.querySelector('[role="dialog"]')?.textContent?.includes("refs/heads/feature/pagos"));
    await shot("10-force");

    // Meanwhile, somebody else publishes on the same branch.
    world.git("colega", "fetch -q");
    world.git("colega", "checkout -q feature/pagos");
    const theirs = world.commit("colega", "Añadir la moneda", { "src/moneda.js": "export const currency = 'CLP';\n" });
    world.git("colega", "push -q origin feature/pagos");
    await app.eval(() => document.querySelectorAll<HTMLElement>('[role="dialog"] [role="checkbox"][aria-checked="false"], [role="dialog"] input[type="checkbox"]:not(:checked)').forEach((one) => one.click()));
    await app.eval(() => document.querySelector<HTMLButtonElement>('[data-act="plan-go"]')!.click());
    await app.until("the refusal", () => document.querySelector('[role="alert"]')?.textContent?.length, undefined, 15_000);
    expect(git("rev-parse feature/pagos", "remoto.git")).toBe(theirs);
    await shot("11-moved");

    // Comparing again brings the commit that would have been lost, by name.
    await app.click("Comparar de nuevo");
    await app.until("the new review", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Añadir la moneda"), undefined, 15_000);
    expect(git("rev-parse feature/pagos", "remoto.git")).toBe(theirs);
    await shot("12-again");
  });
});
