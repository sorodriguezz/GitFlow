/// <reference types="node" />
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { languageOf, overlay, tokenize, tokenizeAll, type Kind } from "./syntax";

const say = (path: string, ...lines: string[]) => tokenizeAll(path, lines)!.map((one) => one!.filter((token) => token.kind).map((token) => `${token.kind}:${token.text.trim()}`));

describe("the colours of code", () => {
  it("knows words, strings, numbers and comments", () => {
    expect(say("a.ts", `const a = "x // no" + 12; // yes`)).toEqual([["keyword:const", 'string:"x // no"', "number:12", "comment:// yes"]]);
    expect(say("a.rs", "fn f<'a>(x: &'a str) -> char { 'x' }")[0]).toEqual(["keyword:fn", "keyword:str", "keyword:char", "string:'x'"]);
    expect(say("a.sql", "SELECT a FROM live.b -- why")[0]).toEqual(["keyword:SELECT", "keyword:FROM", "keyword:live", "comment:-- why"]);
    expect(say("a.json", '{ "a": "b", "c": true }')[0]).toEqual(['name:"a"', 'string:"b"', 'name:"c"', "keyword:true"]);
    expect(say("a.yml", "- name: x # y", "on: push")).toEqual([["name:name", "comment:# y"], ["name:on"]]);
    expect(say("a.html", '<a href="x">y</a>')[0]).toEqual(["keyword:<a", "name:href", 'string:"x"', "keyword:>", "keyword:</a>"]);
    expect(say("Dockerfile", "FROM node AS x")[0]).toEqual(["keyword:FROM", "keyword:AS"]);
  });

  it("carries on what takes several lines, and knows when it ends", () => {
    expect(say("a.ts", "/* one", "two */ let x = `a", "b\\` c` + 1")).toEqual([["comment:/* one"], ["comment:two */", "keyword:let", "string:`a"], ["string:b\\` c`", "number:1"]]);
    expect(say("a.py", 'x = """a', "# not one", 'b""" # one')).toEqual([['string:"""a'], ["string:# not one"], ['string:b"""', "comment:# one"]]);
    expect(say("a.md", "```ts", "# not one", "```", "# one")).toEqual([["string:```ts"], ["string:# not one"], ["string:```"], ["keyword:# one"]]);
    // A quote inside a regular expression opens nothing.
    expect(say("a.ts", "x.replace(/[`'\"]/g, '')", "let y = a / b")).toEqual([["string:/[`'\"]/g", "string:''"], ["keyword:let"]]);
  });

  it("never loses or adds a letter, whatever it is given", () => {
    const odd = ["`", "'''", '"""', "/*", "*/", "<!--", "-->", "\\", '"\\', "```", "${`a`}", "ñandú 🙂 0x1F 1_000.5e-3", "<#", "#", "'", "a'b\"c`d", "", "\t  \t", "/", "//", "/a[/]b/ /"];
    for (const path of ["a.ts", "a.py", "a.rs", "a.go", "a.sh", "a.yml", "a.toml", "a.ini", "a.sql", "a.css", "a.html", "a.json", "a.md", "a.ps1", "a.php", "a.kt", "Makefile", "a.tf"]) {
      const language = languageOf(path)!;
      for (const a of odd) for (const b of odd) {
        let open = "";
        for (const line of [a + b, `${b} ${a}`]) {
          const done = tokenize(language, line, open);
          expect(done.tokens.map((one) => one.text).join(""), `${path} ${line}`).toBe(line);
          open = done.open;
        }
      }
    }
    expect(languageOf("LICENSE")).toBeNull();
  });

  it("goes together with what is different in the line", () => {
    const { tokens } = tokenize(languageOf("a.ts")!, 'let a = "uno dos"');
    expect(overlay(tokens, [{ text: 'let a = "uno ', changed: false }, { text: "dos", changed: true }, { text: '"', changed: false }]).map((one) => [one.text, one.kind, one.span.changed])).toEqual([
      ["let", "keyword", false], [" a = ", null, false], ['"uno ', "string", false], ["dos", "string", true], ['"', "string", false],
    ]);
  });

  it("is read on every ground a line can have", () => {
    const css = readFileSync(fileURLToPath(new URL("../styles/theme.css", import.meta.url)), "utf8");
    const [light, dark] = [css.slice(css.indexOf(":root {"), css.indexOf(':root[data-theme="dark"]')), css.slice(css.indexOf(':root[data-theme="dark"]'), css.indexOf("/* Mixed out of"))];
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const theme of [light, dark]) {
      const of = (name: string) => new RegExp(`--cf-${name}: (#[0-9a-f]{6})`).exec(theme)![1];
      for (const kind of ["comment", "string", "number", "keyword", "name"] satisfies Kind[]) {
        for (const ground of ["surface", "added", "added-word", "removed", "removed-word"]) {
          const [a, b] = [lum(of(`code-${kind}`)), lum(of(ground))];
          expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), `${kind} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
