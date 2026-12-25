import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, it } from "vitest";
import type { World } from "../fixtures/git.mjs";
import { incompatible, journey, PAYMENTS, project } from "../fixtures/worlds.mjs";
import { closeAll, launch, newProfile } from "./driver";
import { drag, inSpanish, openChange, openRepo, pause, pickLines } from "./ui";

/** The pictures of the README, in both languages: `GITFLOW_README=docs/img pnpm test:desktop readme`. */
const OUT = process.env.GITFLOW_README;

describe.runIf(OUT)("the pictures of the README", () => {
  const worlds: World[] = [];
  afterAll(async () => {
    await closeAll();
    worlds.forEach((world) => world.remove());
  });

  it.each(["en", "es"])("in %s", { timeout: 120_000 }, async (language) => {
    const out = join(OUT!, language);
    mkdirSync(out, { recursive: true });
    const { world, mine } = project();
    const other = journey();
    worlds.push(world, other.world);
    const app = await launch(newProfile(), world.env);
    const shot = async (name: string) => {
      await pause(500);
      await app.snapshot(join(out, `${name}.png`));
    };
    await app.resize(1440, 900);
    if (language === "es") await inSpanish(app);

    const trust = async () => {
      const name = /^(Trust this repository|Confiar en este repositorio)$/;
      await app.click(name);
      await app.click(name, { within: '[role="dialog"], [role="alertdialog"]' });
      await app.until("the repository to be trusted", () => !/not trusted yet|Todavía no confías/.test(document.body.innerText));
      await pause(4_000);
    };
    await openRepo(app, mine);
    await trust();
    await shot("graph");
    await openChange(app, "src/pagos.js");
    await pickLines(app, "export const isFree");
    await shot("partial");
    await app.press("Escape");
    await app.press("Escape");

    // The rest is shown with nothing pending, which is when a plan has nothing else to say.
    world.git(mine, "checkout -q -f HEAD");
    world.git(mine, "clean -fdq");
    await app.until("the work to be gone", () => !document.querySelector('[data-inspector] [data-zone="pending"] [data-file]'));
    await drag(app, "branch:feature/pagos", "remote:origin/main");
    await shot("drop");
    await app.click(/^(Rebase|Rebasar) feature\/pagos/, { within: '[role="menu"]' });
    await app.until("the plan", () => !!document.querySelector('[data-act="plan-go"]'));
    await shot("rebase");
    await app.click(/^(Choose what to do with each commit|Elegir qué hacer con cada commit)/);
    await pause(300);
    await shot("plan");
    await app.press("Escape");
    await app.menu("toggle-theme");
    await shot("dark");
    await app.menu("reflog");
    await shot("recovery");
    await app.press("Escape");
    await app.resize(1024, 700);
    await shot("narrow");
    await app.resize(1440, 900);
    await app.menu("toggle-theme");

    // Two people changed the same line.
    const lines = [...PAYMENTS];
    lines[5] = "    sum += item.price - (item.discount ?? 0);";
    other.world.git("tienda", "checkout -q -b feature/pagos");
    other.world.commit("tienda", "Descontar las rebajas del total", { "src/pagos.js": `${lines.join("\n")}\n` });
    incompatible(other);
    other.world.git("tienda", "fetch -q");
    other.world.git("tienda", "rebase origin/main", { allow: true });
    await openRepo(app, other.mine);
    await trust();
    await app.click(/^(Resolve|Resolver)$/);
    await app.until("the two sides", () => !!document.querySelector('[data-centre="conflict"] textarea'));
    await shot("conflict");
  });
});
