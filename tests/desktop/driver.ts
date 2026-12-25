import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/**
 * The real application, driven from Node: its Rust side, its real webview, its content policy and its
 * permissions. It runs on a profile of its own (`GITFLOW_DATA_DIR`), so nothing of the user's is
 * read or written, and the binary is the one `pnpm desktop:build` leaves (`--features test-bridge`).
 */
export const BINARY = fileURLToPath(
  new URL(`../../src-tauri/target/bridge/${process.env.GITFLOW_PROFILE ?? "debug"}/gitflow-desktop${process.platform === "win32" ? ".exe" : ""}`, import.meta.url),
);

type Event = { event: string; payload: unknown };

export class App {
  private child: ChildProcess;
  private asks = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private listeners = new Set<(event: Event) => void>();
  private gone: Promise<void>;
  readonly ready: Promise<void>;
  stderr = "";
  /** The addresses the app asked the system browser to open, which here is nobody. */
  readonly browser: string[] = [];

  constructor(
    readonly profile: string,
    env: Record<string, string> = {},
  ) {
    // Another copy of it, for whoever needs it inside a bundle.
    this.child = spawn(env.GITFLOW_BINARY ?? BINARY, [], { env: { ...process.env, GITFLOW_DATA_DIR: profile, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr?.on("data", (text) => (this.stderr += text));
    let up: () => void;
    this.ready = new Promise((resolve) => (up = resolve));
    this.gone = new Promise((resolve) =>
      this.child.once("exit", (code, signal) => {
        const error = new Error(`the app ended (${code ?? signal})\n${this.stderr}`);
        for (const ask of this.asks.values()) ask.reject(error);
        this.asks.clear();
        resolve();
      }),
    );
    createInterface({ input: this.child.stdout! }).on("line", (line) => {
      if (!line.startsWith("{")) return;
      const message = JSON.parse(line);
      if (message.ready) return up();
      if (message.browser) return void this.browser.push(message.browser);
      if (message.relayed) return this.listeners.forEach((listener) => listener(message.relayed));
      const ask = this.asks.get(message.id);
      this.asks.delete(message.id);
      if (message.ok) ask?.resolve(message.value as never);
      else ask?.reject(new Error(String(message.value)));
    });
  }

  /** One that gets no answer fails by itself, naming what was asked, instead of stopping the whole suite. */
  private ask<T>(op: string, fields: object = {}, ms = 30_000): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.asks.delete(id)) reject(new Error(`no answer in ${ms} ms to ${op} ${JSON.stringify(fields).slice(0, 400)}`));
      }, ms);
      this.asks.set(id, { resolve: (value) => (clearTimeout(timer), resolve(value as T)), reject: (error) => (clearTimeout(timer), reject(error)) });
      this.child.stdin?.write(`${JSON.stringify({ op, id, ...fields })}\n`);
    });
  }

  /** Which window the page questions go to: the main one unless told otherwise. */
  on: string | undefined;

  /** Runs in the page. `fn` is sent as text: it sees the page and `arg`, not what is around it here. */
  eval<T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T> {
    return this.ask<T>("eval", { on: this.on, js: `return (${fn.toString()})(${JSON.stringify(arg) ?? "undefined"})` });
  }
  /** A command, by the page's own way of calling it: permissions apply. */
  invoke<T>(command: string, args: unknown = {}): Promise<T> {
    return this.eval(
      ({ command, args }) => (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<T> } }).__TAURI_INTERNALS__.invoke(command, args),
      { command, args },
    );
  }
  /** What the next system dialogs answer. */
  choose = (...paths: string[]) => this.ask<null>("choose", { paths });
  menu = (item: string) => this.ask<null>("menu", { item });
  snapshot = (path: string) => this.ask<null>("snapshot", { path });
  /** The right button through the system, at a point of the page (macOS). */
  rightClick = (x: number, y: number) => this.ask<{ emptied: number; menu: boolean }>("right_click", { x, y });
  /** ⌘V through the application menu, with a clipboard of the suite's own (macOS). */
  paste = (text: string) => this.ask<{ key: string; enabled: boolean }>("paste", { text });
  /** Elsewhere than on macOS the page is told later, and what is open then closes. A screen with less room
   *  than that leaves the window as large as it can. */
  async resize(width: number, height: number): Promise<void> {
    await this.ask<null>("resize", { width, height });
    await this.eval(async ({ width, height }) => {
      const nap = (ms: number) => new Promise((done) => setTimeout(done, ms));
      for (const end = Date.now() + 1_500; Date.now() < end && (Math.abs(innerWidth - width) > 2 || Math.abs(innerHeight - height) > 2); ) await nap(30);
      await nap(120);
    }, { width, height });
  }

  /** Hears the backend's events from here, through a listener of the page's. */
  async relay(events: string[], listener: (event: Event) => void): Promise<void> {
    this.listeners.add(listener);
    await this.eval(async (names) => {
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown>; transformCallback: (f: (e: Event) => void) => number } }).__TAURI_INTERNALS__;
      for (const event of names) {
        const handler = internals.transformCallback((e) => {
          void internals.invoke("plugin:event|emit", { event: "test-bridge:reply", payload: { relayed: { event: e.event, payload: e.payload } } });
        });
        await internals.invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler });
      }
    }, events);
  }

  /** Waits for something in the page to be true. */
  async until<A = undefined>(what: string, fn: (arg: A) => unknown, arg?: A, ms = 6_000): Promise<void> {
    const end = Date.now() + ms;
    // Asked again when the answer is slow. The page remembers what already came true, so that a click
    // whose answer was late is not a second click.
    const id = JSON.stringify(crypto.randomUUID());
    const js = `const met = (window.__met ??= new Set()); if (met.has(${id})) return true;
      if (!(await (${fn.toString()})(${JSON.stringify(arg) ?? "undefined"}))) return false;
      met.add(${id}); return true;`;
    const asked = () => this.ask<boolean>("eval", { on: this.on, js }, 5_000);
    for (;;) {
      // A question asked while the page is being replaced is never answered.
      const unanswered = new Promise<false>((done) => setTimeout(() => done(false), 1_500));
      if (await Promise.race([asked().catch(() => false), unanswered])) return;
      if (Date.now() > end) throw new Error(`waited ${ms} ms for: ${what}\n${await this.text()}\nalerts: ${await this.eval(() => (window as unknown as { __alerts?: string[] }).__alerts?.slice(-3).join(" | ") || "none")}`);
      await new Promise((done) => setTimeout(done, 40));
    }
  }
  text = () => this.eval(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 3000));

  /** Clicks the visible control whose label or text is `name`. */
  async click(name: string | RegExp, options: { within?: string; nth?: number } = {}): Promise<void> {
    const arg = { source: typeof name === "string" ? name : name.source, exact: typeof name === "string", within: options.within ?? null, nth: options.nth ?? 0 };
    const find = (a: typeof arg) => {
      const root = a.within ? document.querySelector(a.within) : document;
      const all = [...(root?.querySelectorAll<HTMLElement>('button,[role="button"],[role="menuitem"],[role="option"],[role="tab"],[role="radio"],[role="treeitem"],label,summary,a') ?? [])];
      const matches = (text: string | null | undefined) => {
        const plain = (text ?? "").replace(/\s+/g, " ").trim();
        return a.exact ? plain === a.source : new RegExp(a.source).test(plain);
      };
      const hit = all.filter((e) => e.getClientRects().length > 0 && !(e as HTMLButtonElement).disabled && (matches(e.getAttribute("aria-label")) || matches(e.textContent)))[a.nth];
      if (!hit) return false;
      hit.scrollIntoView({ block: "nearest" });
      const at = hit.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true, clientX: at.x + at.width / 2, clientY: at.y + at.height / 2, button: 0 };
      hit.dispatchEvent(new PointerEvent("pointerdown", { ...init, pointerId: 1 }));
      hit.dispatchEvent(new MouseEvent("mousedown", init));
      hit.focus();
      hit.dispatchEvent(new PointerEvent("pointerup", { ...init, pointerId: 1 }));
      hit.dispatchEvent(new MouseEvent("mouseup", init));
      hit.click();
      return true;
    };
    await this.until(`a control named ${name}`, find, arg);
  }

  /** Opens the menu of the first in sight of `selector` that has `text`: anywhere in it, as one of its lines,
   *  or at its end. What moves the page closes a menu, as it should: it is open when it stays so. */
  async menuOf(selector: string, text: string, how: "has" | "line" | "end" = "has"): Promise<void> {
    await this.until(`the menu of «${text}» in ${selector}`, ({ selector, text, how }) => {
      const now = window as unknown as { __menu?: { of: string; at: number } };
      const of = `${selector}\n${text}`;
      if (document.querySelector('[role="menu"]') && now.__menu?.of === of) return Date.now() - now.__menu.at > 120;
      const el = [...document.querySelectorAll<HTMLElement>(selector)].find((one) => {
        if (one.getClientRects().length === 0) return false;
        if (how === "line") return one.innerText.split("\n").some((line) => line.trim() === text);
        return how === "end" ? one.innerText.replace(/\s+/g, " ").trim().endsWith(text) : one.innerText.includes(text);
      });
      if (!el) return false;
      const box = el.getBoundingClientRect();
      now.__menu = { of, at: Date.now() };
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.x + Math.min(200, box.width / 2), clientY: box.y + Math.min(10, box.height / 2) }));
      return false;
    }, { selector, text, how }, 10_000);
  }

  /** Opens the menu of the row whose text ends with `name`, and picks from it, or from the list an entry opens. */
  async pickFrom(name: string, ...path: (string | RegExp)[]): Promise<void> {
    await this.menuOf('[role="treeitem"]', name, "end");
    // The list on top is the one with nothing open of its own.
    for (const item of path) await this.click(item, { within: '[role="menu"]:not(:has([aria-expanded="true"]))' });
  }

  /** Types into a field the way React sees it. */
  async fill(selector: string, value: string): Promise<void> {
    await this.until(
      `a field ${selector}`,
      ({ selector, value }) => {
        const field = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(selector)].find((e) => e.getClientRects().length > 0);
        if (!field) return false;
        field.focus();
        const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      },
      { selector, value },
    );
  }
  press = (key: string, init: KeyboardEventInit = {}) =>
    this.eval(({ key, init }) => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })), { key, init });

  async quit(): Promise<void> {
    if (this.child.exitCode === null) this.child.stdin?.write('{"op":"quit"}\n');
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 5_000);
    await this.gone;
    clearTimeout(timer);
  }
  /** Ends it the way a crash or a power cut would. */
  async kill(): Promise<void> {
    this.child.kill("SIGKILL");
    await this.gone;
  }
  get pid() {
    return this.child.pid;
  }
}

const running = new Set<App>();

export const newProfile = () => mkdtempSync(join(tmpdir(), "gitflow-test-"));

export async function launch(profile = newProfile(), env?: Record<string, string>): Promise<App> {
  const app = new App(profile, env);
  running.add(app);
  await Promise.race([app.ready, new Promise((_, reject) => setTimeout(() => reject(new Error(`the app did not start\n${app.stderr}`)), 20_000))]);
  await app.until("the window to be ready", () => "ready" in document.documentElement.dataset, undefined, 20_000);
  // The machine has a pointer too, and it may be resting over the window: only the one of the suite counts.
  await app.eval(() => {
    for (const type of ["pointermove", "pointerover", "pointerout", "mousemove", "mouseover", "mouseout"]) window.addEventListener(type, (event) => event.isTrusted && event.stopImmediatePropagation(), true);
    // What went wrong is on screen for a while: a wait that ends in nothing tells it.
    const alerts: string[] = [];
    Object.assign(window, { __alerts: alerts });
    new MutationObserver(() => {
      for (const one of document.querySelectorAll('[role="alert"]')) if (one.textContent && alerts.at(-1) !== one.textContent) alerts.push(one.textContent);
    }).observe(document.body, { childList: true, subtree: true });
    if (document.querySelector('[role="tooltip"]')) window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
  return app;
}

/** Ends what a suite opened and takes its profiles away. */
export async function closeAll(): Promise<void> {
  const profiles = new Set<string>();
  for (const app of running) {
    profiles.add(app.profile);
    await app.quit();
  }
  running.clear();
  for (const profile of profiles) rmSync(profile, { recursive: true, force: true });
}
