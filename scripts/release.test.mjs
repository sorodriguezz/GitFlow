import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { check, manifest, newer, plan, write } from "./release.mjs";

const made = [];
/** A project with nothing but its version, and a dependency that has one too. */
function project(version = "0.1.0") {
  const root = mkdtempSync(join(tmpdir(), "gitflow-release-"));
  made.push(root);
  writeFileSync(join(root, "package.json"), `{\n  "name": "gitflow-desktop",\n  "version": "${version}",\n  "dependencies": { "version": "0.1.0" }\n}\n`);
  return root;
}
afterEach(() => made.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

describe("the version", () => {
  it("is written in its place, and nowhere else", () => {
    const root = project();
    write(root, "0.2.0");
    expect(check(root)).toBe("0.2.0");
    expect(readFileSync(join(root, "package.json"), "utf8")).toContain('"dependencies": { "version": "0.1.0" }');
  });
  it("has to be a version", () => {
    expect(() => check(project("0.2"))).toThrow("no es una versión");
    const root = project();
    for (const wrong of ["main", "1.2", "01.2.3", "1.2.3-beta"]) expect(() => write(root, wrong)).toThrow("no es una versión");
    expect(check(root)).toBe("0.1.0");
  });
  it("of this project is said once: the package is made with it", () => {
    expect(check(".")).toMatch(/^\d+\.\d+\.\d+$/);
    expect(JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).version).toBe("../package.json");
  });
});

describe("a release", () => {
  it("is made once for each version", () => {
    expect(plan("0.1.0", [])).toEqual({ tag: "v0.1.0", publish: true });
    expect(plan("0.1.0", ["v0.1.0"])).toEqual({ tag: "v0.1.0", publish: false });
    expect(plan("0.1.10", ["v0.1.9", "otra"])).toEqual({ tag: "v0.1.10", publish: true });
    expect(newer("0.10.0", "0.9.9")).toBe(true);
  });
  it("never goes back", () => {
    expect(() => plan("0.2.0", ["v0.3.0"])).toThrow("0.3.0");
  });

  const signed = Object.fromEntries(
    ["macos_arm64.app.tar.gz", "macos_x64.app.tar.gz", "windows_arm64-setup.exe", "windows_x64-setup.exe"].map((end) => [`GitFlow_0.2.0_${end}`, `firma de ${end}\n`]),
  );
  it("tells an installed app where its package is", () => {
    const { version, platforms } = manifest("v0.2.0", "alguien/algo", signed);
    expect(version).toBe("0.2.0");
    expect(platforms["darwin-aarch64-app"]).toEqual({ signature: "firma de macos_arm64.app.tar.gz", url: "https://github.com/alguien/algo/releases/download/v0.2.0/GitFlow_0.2.0_macos_arm64.app.tar.gz" });
    expect(platforms["windows-x86_64"].url).toMatch(/windows_x64-setup\.exe$/);
    expect(Object.keys(platforms)).toHaveLength(8);
  });
  it("is not made without one of the four systems", () => {
    const { "GitFlow_0.2.0_windows_arm64-setup.exe": _, ...rest } = signed;
    expect(() => manifest("v0.2.0", "alguien/algo", rest)).toThrow("windows-aarch64");
  });
});
