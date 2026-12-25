import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, it } from "vitest";
import { project } from "../fixtures/worlds.mjs";
import { closeAll, launch, newProfile } from "./driver";
import { drag, letGo, openRepo, pause } from "./ui";

/** Pictures of the main states: `GITFLOW_PICTURES=<folder> pnpm test:desktop look`. */
const OUT = process.env.GITFLOW_PICTURES;

describe.runIf(OUT)("what it looks like", () => {
  afterAll(closeAll);
  it("the project", async () => {
    mkdirSync(OUT!, { recursive: true });
    const { world, mine } = project();
    const app = await launch(newProfile(), world.env);
    const shot = async (name: string) => {
      await pause(450);
      await app.snapshot(join(OUT!, `${name}.png`));
    };
    await app.resize(1440, 900);
    await openRepo(app, mine);
    await shot("01-graph");
    await app.click(/pagos\.js/, { within: "[data-inspector]" }).catch(() => app.eval(() => document.querySelector<HTMLElement>('[data-inspector] [data-zone="pending"] [role=option]:last-child')!.click()));
    await shot("02-diff");
    await app.press("Escape");
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [data-row='12']")!.click());
    await shot("03-commit");
    await drag(app, 'branch:feature/pagos', 'remote:origin/main', false);
    await shot("04-drag");
    await letGo(app);
    await shot("05-drop");
    await app.click(/^(Rebase|Rebasar) feature\/pagos/);
    await shot("06-plan");
    await app.click(/^(Cancel|Cancelar)$/);
    await app.menu("palette");
    await shot("07-palette");
    await app.press("Escape");
    await app.menu("settings");
    await shot("08-settings");
    await app.press("Escape");
    await app.menu("toggle-theme");
    await app.menu("reflog");
    await shot("09-recovery-dark");
    await app.press("Escape");
    await app.resize(1024, 700);
    await shot("10-narrow-dark");
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [data-row='3']")!.click());
    await shot("11-narrow-inspector");
  }, 120_000);
});
