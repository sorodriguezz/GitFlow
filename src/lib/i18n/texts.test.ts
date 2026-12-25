/// <reference types="node" />
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { render } from "../../state/languageStore";
import { SHORTCUT_LIST } from "../shortcuts";
import { texts, type TextKey } from "./texts";

const all = Object.entries(texts) as [TextKey, readonly [string, string]][];
const SRC = fileURLToPath(new URL("../..", import.meta.url));
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file) && !/\.test\.|i18n/.test(file));
const source = files.map((file) => readFileSync(join(SRC, file), "utf8")).join("\n");

/** English words that have one in Spanish. What git calls things is the same in both. */
const ENGLISH = /\b(branch(es)?|staged?|unstaged?|files?|settings?|changes?|save|delete|remove|search|recovery|repository|repositories|working|tree|remotes?|messages?|author|history|locked|hunks?|lines?|folders?|the|and|with|of)\b/i;

describe("the texts", () => {
  it("say something in both languages, with the same names in them", () => {
    const names = (text: string) => [...new Set([...text.matchAll(/\{(\w+)/g)].map((one) => one[1]))].sort();
    for (const [key, [en, es]] of all) {
      expect(en.trim() && es.trim(), key).toBeTruthy();
      expect([key, names(es)]).toEqual([key, names(en)]);
    }
  });

  it("do not mix English into the Spanish", () => {
    const mixed = [...all.map(([key, [, es]]) => [key, es]), ...SHORTCUT_LIST.map((one) => [one.id, one.label?.es ?? ""])].filter(([, es]) => ENGLISH.test(es.replace(/\{\w+(\|[^}]*)?\}/g, " ")));
    expect(mixed).toEqual([]);
  });

  it("are all used: one that nothing says is one nobody keeps", () => {
    // Those put together from a value are known by how they begin.
    const made = [...source.matchAll(/`([a-z][A-Za-z.]*)\$\{/g)].map((one) => one[1]).filter((start) => start.includes("."));
    const idle = all.map(([key]) => key).filter((key) => !source.includes(`"${key}"`) && !made.some((start) => key.startsWith(start)));
    expect(idle).toEqual([]);
  });

  it("leave no hole when everything they ask for is given", () => {
    for (const [key, pair] of all) {
      const names = Object.fromEntries([...pair.join().matchAll(/\{(\w+)/g)].map((one) => [one[1], "x"]));
      for (const n of [1, 3]) for (const language of ["en", "es"] as const) expect(render(language, key, { ...names, n, done: n }), key).not.toMatch(/[{}|]/);
    }
  });

  it("count", () => {
    expect(render("en", "tab.changes", { n: 1 })).toBe("1 change");
    expect(render("es", "tab.changes", { n: 1200 })).toBe("1200 cambios");
    expect(render("es", "op.at", { op: "rebase", n: 2, total: 3 })).toBe("Paso 2 de 3 del rebase");
  });

  it("have a sentence for every failure the other side can name", () => {
    const rust = join(SRC, "../src-tauri/src");
    const code = readdirSync(rust, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".rs")).map((file) => readFileSync(join(rust, file), "utf8")).join("\n");
    const markers = new Set([...code.matchAll(/"([A-Z][A-Z_]{4,}): ?(?=[^A-Z])/g)].map((one) => one[1]));
    markers.delete("GIT_REMOTE");
    markers.delete("WARNING");
    markers.delete("ERROR");
    expect([...markers].filter((one) => !(`error.${one.toLowerCase()}` in texts))).toEqual([]);
  });
});
