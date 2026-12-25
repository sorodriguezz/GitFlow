import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, it } from "vitest";
import { World } from "../fixtures/git.mjs";
import { project } from "../fixtures/worlds.mjs";
import { closeAll, launch, newProfile } from "./driver";
import { inSpanish, openChange, openRepo, pause } from "./ui";

/** Pictures of the states one gets to less often: `GITFLOW_PICTURES=<folder> pnpm test:desktop states`. */
const OUT = process.env.GITFLOW_PICTURES;

describe.runIf(OUT)("the other states", () => {
  const worlds: World[] = [];
  afterAll(async () => {
    await closeAll();
    worlds.forEach((world) => world.remove());
  });

  it("are looked at", { timeout: 120_000 }, async () => {
    mkdirSync(OUT!, { recursive: true });
    const { world, mine } = project();
    worlds.push(world);
    world.init("vacio");
    const app = await launch(newProfile(), world.env);
    const shot = async (name: string) => {
      await pause(450);
      await app.snapshot(join(OUT!, `${name}.png`));
    };
    await app.resize(1440, 900);
    await inSpanish(app);
    await shot("20-home-first");
    await app.menu("clone");
    await shot("21-clone");
    await app.press("Escape");
    await app.menu("import");
    await shot("22-import");
    await app.press("Escape");
    await openRepo(app, world.path("vacio"));
    await shot("23-empty");
    await openRepo(app, mine);
    await openChange(app, "src/pagos.js");
    await app.click("En paralelo");
    await shot("24-split");
    await app.click("Unificado");
    await app.press("Escape");
    await app.menu("search");
    await app.fill("input[data-graph-search]", "carrito");
    await app.click("Más condiciones");
    await pause(500);
    await shot("25-search");
    await app.click("Salir de la búsqueda");
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [data-row='7']")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 620, clientY: 400 })));
    await shot("26-commit-menu");
    await app.click("Elegir qué hacer con cada commit…", { within: '[role="menu"]' }).catch(() => {});
    await shot("27-rebase-plan");
    await app.press("Escape");
    await app.press("Escape");
    await app.menu("activity");
    await shot("28-activity");
    await app.menu("activity");
    await app.menu("settings");
    for (const [i, name] of ["general", "identity", "network", "git", "privacy", "shortcuts"].entries()) {
      const there = await app.eval((i) => {
        const tab = document.querySelectorAll<HTMLElement>('[role="dialog"] nav button, [role="dialog"] [role="tab"]')[i];
        tab?.click();
        return !!tab;
      }, i);
      if (there) await shot(`29-settings-${i}-${name}`);
    }
    await app.press("Escape");
    await app.menu("close-tab");
    await app.menu("close-tab");
    await shot("30-home-recents");
  });
});
