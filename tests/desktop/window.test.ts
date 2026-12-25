import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { incompatible, journey, project } from "../fixtures/worlds.mjs";
import { closeAll, launch, newProfile, type App } from "./driver";
import { dialog, drag, inSpanish, letGo, openRepo, pause } from "./ui";

/** The window: with the pointer, with the keyboard, and when something moves under it. git says what there is after each thing. */
const worlds: { remove: () => void }[] = [];
let app: App;
let it_: ReturnType<typeof project>;
const mac = process.platform === "darwin";
const MOD = mac ? { metaKey: true } : { ctrlKey: true };
const git = (args: string | string[], at = "tienda") => it_.world.git(at, args) as string;
const all = () => [git("for-each-ref"), git("status --porcelain=v1 -b"), git("config --local --list"), git("diff"), git("diff --cached"), git("rev-parse HEAD")].join("\n");
const menuText = () => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((one) => ({ text: one.innerText.replace(/\s+/g, " ").trim(), off: one.getAttribute("aria-disabled") === "true" || (one as HTMLButtonElement).disabled })));
const closed = () => app.until("nothing on top", () => !document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]'));
const sees = (text: string, ms?: number) => app.until(`«${text}» in the graph`, (text) => document.querySelector("[data-graph-scroll]")?.textContent?.includes(text), text, ms);
const escape = async () => { await app.press("Escape"); await closed(); };

beforeAll(async () => {
  it_ = project();
  worlds.push(it_.world);
  app = await launch(newProfile(), it_.world.env);
  await app.resize(1440, 900);
  await inSpanish(app);
  await openRepo(app, it_.mine);
  await app.click("Confiar en este repositorio");
  await app.click("Confiar en este repositorio", { within: '[role="dialog"], [role="alertdialog"]' });
  await pause(400);
}, 60_000);
afterAll(async () => {
  await closeAll();
  worlds.forEach((world) => world.remove());
});
beforeEach(() => app.eval(() => void (window as unknown as { __met?: Set<string> }).__met?.clear()));

describe("dragging", () => {
  it("does nothing until something is chosen, and leaving it is leaving it", { timeout: 40_000 }, async () => {
    const before = all();
    // Let go with Escape half-way.
    await drag(app, "branch:feature/pagos", "branch:main", false);
    await app.press("Escape");
    await letGo(app);
    await pause(80);
    expect(await menuText()).toEqual([]);
    // Dropped, and the menu closed.
    await drag(app, "branch:feature/pagos", "branch:main");
    expect((await menuText()).length).toBeGreaterThan(1);
    await escape();
    // Chosen, and the plan left.
    await drag(app, "branch:feature/pagos", "branch:main");
    await app.click("Rebasar feature/pagos sobre main", { within: '[role="menu"]' });
    await app.until("the plan", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Rebasar feature/pagos sobre main"));
    await escape();
    expect(all()).toBe(before);
  });

  it("says why something cannot be, and where it can", async () => {
    await drag(app, "branch:main", "branch:feature/carrito");
    const [merge] = (await menuText()).filter((one) => one.text.startsWith("Fusionar main en feature/carrito"));
    expect(merge).toMatchObject({ off: true });
    expect(merge.text).toContain("está abierta en");
    await escape();
    await drag(app, "branch:fix/acentos", "remote:origin/main");
    expect((await menuText()).find((one) => one.text.startsWith("Fusionar"))).toMatchObject({ off: true, text: expect.stringContaining("está en el remoto") });
    await escape();
  });

  it("gives the same plan as the menu, the keyboard and the search", { timeout: 40_000 }, async () => {
    const before = all();
    const plans: string[] = [];
    const read = async () => {
      await app.until("the plan", () => document.querySelector('[role="dialog"]')?.textContent?.includes("Rebasar feature/pagos sobre main"));
      await pause(250);
      plans.push(await dialog(app));
      await escape();
    };
    await drag(app, "branch:feature/pagos", "branch:main");
    await app.click("Rebasar feature/pagos sobre main", { within: '[role="menu"]' });
    await read();
    await app.eval(() => {
      const row = [...document.querySelectorAll<HTMLElement>('[role="treeitem"][data-place], [role="treeitem"] [data-place]')].find((one) => JSON.parse(one.dataset.place!).full === "refs/heads/main")!;
      const box = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.x + 40, clientY: box.y + 8 }));
    });
    await app.click(/^Rebasar feature\/pagos sobre main/, { within: '[role="menu"]' });
    await read();
    await app.press("k", MOD);
    await app.fill('[role="dialog"] input', "rebasar pagos sobre main");
    // The remote's `main` answers to the same words.
    for (let i = 0; i < 4 && !(await app.eval(() => document.querySelector('#cf-palette [aria-selected="true"]')?.textContent?.includes("sobre main"))); i++) await app.press("ArrowDown");
    await app.press("Enter");
    await read();
    expect(new Set(plans).size).toBe(1);
    expect(all()).toBe(before);
  });
});

describe("the keyboard", () => {
  it("walks the graph, opens a commit, and goes back", async () => {
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll]")!.focus());
    await app.press("Home");
    const at = () => app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [data-row][aria-selected='true']")?.dataset.row);
    expect(await at()).toBe("0");
    await app.press("ArrowDown");
    await app.press("ArrowDown");
    expect(await at()).toBe("2");
    await app.press("Enter");
    await app.until("its files", () => !!document.activeElement?.closest("[data-inspector]"));
    await app.press("u", { ...MOD, shiftKey: true });
    await app.until("the work", () => document.querySelector("[data-graph-scroll] [data-row='0']")?.getAttribute("aria-selected") === "true");
    // A context menu opens from the keys, and gives the place back.
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll]")!.focus());
    await app.press("ArrowDown");
    await app.press("F10", { shiftKey: true });
    await app.until("the menu", () => document.activeElement?.closest('[role="menu"]'));
    await app.press("ArrowDown");
    expect(await app.eval(() => document.activeElement?.getAttribute("role"))).toBe("menuitem");
    await escape();
    expect(await app.eval(() => !!document.activeElement?.closest("[data-graph-scroll]"))).toBe(true);
  });

  it("stages a file, writes the message and commits without a pointer", { timeout: 40_000 }, async () => {
    await app.press("u", { ...MOD, shiftKey: true });
    await app.until("the list", () => {
      const list = document.querySelector<HTMLElement>('[data-inspector] [data-zone="pending"] [data-files]');
      list?.focus();
      return document.activeElement === list && !!list;
    });
    const staged = git("diff --cached --name-only");
    await app.press("End");
    await app.press(" ");
    await app.until("one more", (n) => document.querySelectorAll('[data-inspector] [data-zone="staged"] [data-file]').length > n, staged.split("\n").length);
    const now = git("diff --cached --name-only");
    expect(now).not.toBe(staged);
    await app.press("m", { ...MOD, shiftKey: true });
    await app.until("the message", () => document.activeElement?.matches("[data-commit-subject]"));
    await app.fill("[data-commit-subject]", "Confirmado con el teclado");
    await app.press("Enter", MOD);
    await sees("Confirmado con el teclado");
    expect(git("log -1 --format=%s")).toBe("Confirmado con el teclado");
    expect(git("show --name-only --format= HEAD")).toBe(now);
  });

  it("keeps the focus inside a dialog and returns it", async () => {
    await app.eval(() => document.querySelector<HTMLElement>('[data-act="branch"]')!.focus());
    await app.eval(() => document.querySelector<HTMLElement>('[data-act="branch"]')!.click());
    await app.until("the question", () => document.activeElement?.closest('[role="dialog"]'));
    await app.press("Escape");
    await closed();
    expect(await app.eval(() => (document.activeElement as HTMLElement).dataset.act)).toBe("branch");
    // Everything one can press has a name to be read by.
    const silent = await app.eval(() => [...document.querySelectorAll<HTMLElement>('button, [role="button"], input, textarea, select')].filter((one) => one.getClientRects().length && !(one.getAttribute("aria-label") || one.getAttribute("aria-labelledby") || one.innerText?.trim() || one.getAttribute("placeholder") || one.closest("label"))).map((one) => one.outerHTML.slice(0, 160)));
    expect(silent).toEqual([]);
  });

  it("does what an application does and not what a browser does", async () => {
    await app.eval(() => void ((window as unknown as { __here: boolean }).__here = true));
    for (const key of ["r", "p", "s"]) await app.press(key, MOD);
    await app.press("F5");
    await pause(300);
    expect(await app.eval(() => (window as unknown as { __here?: boolean }).__here)).toBe(true);
    if (!mac) return;
    const at = await app.eval(() => { const box = document.querySelector("header")!.getBoundingClientRect(); return { x: box.x + box.width / 3, y: box.y + box.height / 2 }; });
    expect(await app.rightClick(at.x, at.y)).toEqual({ emptied: 0, menu: false });
  });
});

describe("when something moves under it", () => {
  it("keeps the draft and what was chosen, and brings the new commits", { timeout: 40_000 }, async () => {
    await app.menu("commit");
    await app.fill("[data-commit-subject]", "Un borrador a medias");
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [data-row='4']")!.click());
    const chosen = () => app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [aria-selected='true']")?.innerText.replace(/\s+/g, " "));
    const before = await chosen();
    it_.world.git("tienda", ["commit", "-q", "--allow-empty", "-m", "Desde una terminal"]);
    await sees("Desde una terminal", 10_000);
    expect(await chosen()).toBe(before);
    await app.menu("commit");
    await app.until("the draft", () => document.querySelector<HTMLTextAreaElement>("[data-commit-subject]")?.value === "Un borrador a medias");
  });

  it("does not do a plan over what nobody has seen", { timeout: 40_000 }, async () => {
    await drag(app, "branch:fix/acentos", "branch:feature/pagos");
    await escape();
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll]")!.focus());
    // A reset is planned, and meanwhile a terminal commits.
    const target = git("rev-parse HEAD~1");
    await app.until("the row", (oid) => {
      const row = [...document.querySelectorAll<HTMLElement>("[data-graph-scroll] [data-row]")].find((one) => one.dataset.place?.includes(oid) || one.innerHTML.includes(oid));
      row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 620, clientY: 300 }));
      return !!row;
    }, target);
    await app.click(/^Mover feature\/pagos aquí/, { within: '[role="menu"]' });
    await app.until("the plan", () => document.querySelector('[role="dialog"]'));
    it_.world.git("tienda", ["commit", "-q", "--allow-empty", "-m", "Justo ahora"]);
    const tip = git("rev-parse HEAD");
    await sees("Justo ahora", 10_000);
    await app.eval(() => document.querySelectorAll<HTMLElement>('[role="dialog"] [role="checkbox"][aria-checked="false"], [role="dialog"] input[type="checkbox"]:not(:checked)').forEach((one) => one.click()));
    await app.eval(() => document.querySelector<HTMLButtonElement>('[data-act="plan-go"]')?.click());
    await pause(800);
    expect(git("rev-parse HEAD")).toBe(tip);
    await app.press("Escape");
    await closed();
  });

  it("says when HEAD is on no branch, and how to keep what is done there", { timeout: 40_000 }, async () => {
    const worktree = "suelta";
    it_.world.git("tienda", ["worktree", "add", "-q", "--detach", it_.world.path(worktree), "v1.0.0"]);
    await openRepo(app, it_.world.path(worktree));
    await app.until("the notice", () => document.body.innerText.includes("sin rama"));
    await app.click("Crear una rama aquí");
    await app.fill('[role="dialog"] input', "rescate");
    await app.click("Crear", { within: '[role="dialog"]' });
    await app.until("the branch", () => !document.body.innerText.includes("sin rama") && document.body.innerText.includes("rescate"));
    expect(git("branch --show-current", worktree)).toBe("rescate");
    await app.menu("close-tab");
  });

  it("tells both windows, and closing one leaves the other listening", { timeout: 40_000 }, async () => {
    await app.menu("new-window");
    app.on = "repo-1";
    await app.until("the other window", () => "ready" in document.documentElement.dataset && !!document.querySelector("[data-graph-scroll] [data-row]"), undefined, 20_000);
    it_.world.git("tienda", ["commit", "-q", "--allow-empty", "-m", "Para las dos"]);
    await sees("Para las dos", 10_000);
    app.on = undefined;
    await sees("Para las dos", 10_000);
    app.on = "repo-1";
    await app.eval(() => void setTimeout(() => (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: object) => void } }).__TAURI_INTERNALS__.invoke("plugin:window|destroy", { label: "repo-1" }), 50));
    app.on = undefined;
    await pause(500);
    it_.world.git("tienda", ["commit", "-q", "--allow-empty", "-m", "Para la que queda"]);
    await sees("Para la que queda", 10_000);
  });
});

describe("little room", () => {
  it("fits in 1024 by 700, in both languages", { timeout: 40_000 }, async () => {
    await app.resize(1024, 700);
    await pause(400);
    const spill = () => app.eval(() => {
      const wide = document.documentElement.scrollWidth > innerWidth;
      return [wide, ...[...document.querySelectorAll<HTMLElement>("header button, [data-inspector] button, footer button")].filter((one) => {
        const box = one.getBoundingClientRect();
        return box.width > 0 && !one.closest("[inert], [aria-hidden='true']") && (box.right > innerWidth + 1 || box.left < -1);
      }).map((one) => one.getAttribute("aria-label") ?? one.innerText)];
    });
    expect(await spill()).toEqual([false]);
    await app.eval(() => document.querySelector<HTMLElement>("[data-graph-scroll] [data-row='3']")!.click());
    await app.until("the inspector over it", () => { const box = document.querySelector("[data-inspector]")?.getBoundingClientRect(); return !!box && box.width > 200 && box.right <= innerWidth + 1; });
    expect(await spill()).toEqual([false]);
    await app.menu("settings");
    await app.click(/^English$/, { within: '[role="dialog"]' });
    await app.until("English", () => document.documentElement.lang === "en");
    await app.press("Escape");
    await closed();
    expect(await spill()).toEqual([false]);
    const labels = await app.eval(() => [...document.querySelectorAll<HTMLElement>("header button, footer button")].map((one) => one.getAttribute("aria-label") ?? one.innerText).join(" | "));
    expect(labels).not.toMatch(/\b(Deshacer|Rama|Buscar|Ajustes|Mostrar)\b/);
    await app.resize(1440, 900);
  });
});

describe("a cut in the middle", () => {
  it("opens again on the conflict, with nothing lost, and can go back", { timeout: 90_000 }, async () => {
    const other = journey();
    worlds.push(other.world);
    other.world.git("tienda", "checkout -q -b feature/pagos");
    other.world.commit("tienda", "Mi cambio", { "src/pagos.js": "const RATE = 0.2;\n" });
    incompatible(other);
    other.world.git("tienda", "fetch -q");
    const tip = other.world.git("tienda", "rev-parse HEAD");
    const profile = newProfile();
    let one = await launch(profile, other.world.env);
    // Whatever the screen of the machine is, the uncommitted work is beside the graph.
    await one.resize(1280, 820);
    await openRepo(one, other.mine, { trust: true });
    await one.invoke("merge_branch", { repoPath: other.mine, branchName: "refs/remotes/origin/main", mode: "no_ff" }).catch(() => {});
    await one.until("the conflict", () => document.querySelector("[data-zone]") && document.body.innerText.includes("conflict"), undefined, 10_000);
    await one.kill();
    one = await launch(profile, other.world.env);
    await one.until("the same repository, as it was", () => /1 file with conflicts/.test(document.body.innerText), undefined, 15_000);
    await one.click("Abort");
    await one.click(/^Abort the merge/, { within: '[role="dialog"], [role="alertdialog"]' });
    await one.until("the abort", () => !/1 file with conflicts/.test(document.body.innerText), undefined, 10_000);
    expect(other.world.git("tienda", "rev-parse HEAD")).toBe(tip);
    expect(other.world.git("tienda", "status --porcelain=v1")).toBe("");
  });
});
