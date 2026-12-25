import type { App } from "./driver";

/** What the suites do with GitFlow's window, by what is on it and never by a place on the screen. */
export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function openRepo(app: App, path: string, { trust = false } = {}): Promise<void> {
  await app.choose(path);
  await app.menu("open");
  await app.until(`${path} to be open`, (path) => !!document.querySelector(`[data-repo="${CSS.escape(path)}"] [data-graph-scroll]`), path, 15_000);
  if (trust) {
    await app.click("Trust this repository");
    await app.click("Trust this repository", { within: '[role="dialog"], [role="alertdialog"]' });
    await app.until("the repository to be trusted", () => !document.body.innerText.includes("not trusted yet"));
  }
}

/** Waits for the graph to have a commit, or not to have it any more. The window learns of what git did a
 *  moment later: until then its rows, and what can be undone, are still those of before. */
export const inGraph = (app: App, oid: string, there = true) =>
  app.until(`${oid.slice(0, 7)} to be ${there ? "in" : "out of"} the graph`, ({ oid, there }) => !!document.querySelector(`[data-repo]:not([hidden]) [data-graph-scroll] [data-oid="${oid}"]`) === there, { oid, there }, 15_000);

/** Holds `from` over `to`, with the events a hand makes, and lets go unless told to stay. A place is `kind:name`. */
export async function drag(app: App, from: string, to: string, drop = true): Promise<void> {
  await app.until(`${from} and ${to} to be in sight`, ([from, to]) => {
    const find = (name: string) => [...document.querySelectorAll<HTMLElement>("[data-place]")].find((one) => {
      const place = JSON.parse(one.dataset.place!);
      return `${place.kind}:${place.name}` === name && one.getClientRects().length > 0;
    });
    const [a, b] = [find(from), find(to)];
    if (!a || !b) return false;
    const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    const at = (box: DOMRect) => ({ clientX: box.x + Math.min(30, box.width / 2), clientY: box.y + box.height / 2 });
    const init = { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true };
    a.dispatchEvent(new PointerEvent("pointerdown", { ...init, ...at(p) }));
    const start = at(p), end = at(q);
    for (let i = 1; i <= 6; i++) window.dispatchEvent(new PointerEvent("pointermove", { ...init, clientX: start.clientX + ((end.clientX - start.clientX) * i) / 6, clientY: start.clientY + ((end.clientY - start.clientY) * i) / 6 }));
    Object.assign(window, { __end: { ...init, ...end } });
    return true;
  }, [from, to] as const);
  await pause(80);
  if (drop) await letGo(app);
}

export const letGo = (app: App) => app.eval(() => void window.dispatchEvent(new PointerEvent("pointerup", (window as unknown as { __end: PointerEventInit }).__end)));

/** Puts the window in Spanish, from Settings as a person would. */
export async function inSpanish(app: App): Promise<void> {
  await app.menu("settings");
  await app.click(/^Español$/, { within: '[role="dialog"]' });
  await app.until("the window to speak Spanish", () => document.documentElement.lang === "es");
  await app.press("Escape");
  await app.until("the settings to close", () => !document.querySelector('[role="dialog"]'));
}

/** The text of the dialog on top, on one line. */
export const dialog = (app: App) => app.eval(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].at(-1)?.innerText.replace(/\s+/g, " ") ?? "");

/** Chooses lines of the change on show by what they say, with the pointer. */
export async function pickLines(app: App, ...texts: string[]): Promise<void> {
  for (const text of texts) {
    await app.until(`the line «${text}»`, (text) => {
      const row = [...document.querySelectorAll<HTMLElement>("[data-diff] [role=option]")].find((one) => one.textContent?.includes(text) && one.querySelector("[data-n]"));
      const mark = row?.querySelector("[data-n]");
      if (!mark) return false;
      mark.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerId: 1 }));
      window.dispatchEvent(new PointerEvent("pointerup", { button: 0, pointerId: 1 }));
      return true;
    }, text);
    await pause(60);
  }
}

/** Opens a file of the uncommitted work, by its list. */
export async function openChange(app: App, file: string, zone: "pending" | "staged" = "pending"): Promise<void> {
  await app.until(`${file} among the ${zone}`, ({ file, zone }) => {
    const row = [...document.querySelectorAll<HTMLElement>(`[data-inspector] [data-zone="${zone}"] [data-file]`)].find((one) => one.dataset.file === file);
    row?.click();
    return !!row;
  }, { file, zone });
  await app.until("its changes", () => !!document.querySelector("[data-diff] [data-n]"));
}
