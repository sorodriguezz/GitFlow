// The version of the app, and what its releases need (docs/DESARROLLO.md).
//   node scripts/release.mjs 0.2.0      writes the version wherever it is said
//   node scripts/release.mjs --check    fails when they do not agree
//   node scripts/release.mjs plan       in GitHub Actions: whether this commit is a new version
//   node scripts/release.mjs manifest <tag> <owner/repository> <folder with the signed packages>
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Where the version is written. `tauri.conf.json` reads the first of them. */
const PLACES = [
  ["package.json", /^(  "version": ")([^"]+)(",)$/m],
  ["src-tauri/Cargo.toml", /^(version = ")([^"]+)(")$/m],
  ["src-tauri/Cargo.lock", /(\[\[package\]\]\nname = "gitflow-desktop"\nversion = ")([^"]+)(")/],
];

export function check(root) {
  const said = PLACES.map(([file, pattern]) => {
    const version = readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n").match(pattern)?.[2];
    if (!version) throw new Error(`No se encontró la versión en ${file}`);
    return [file, version];
  });
  const version = said[0][1];
  if (!VERSION.test(version)) throw new Error(`«${version}» no es una versión X.Y.Z`);
  if (said.some(([, one]) => one !== version)) throw new Error(`Las versiones no coinciden: ${said.map((one) => one.join(" ")).join(", ")}. Ejecuta pnpm release ${version}`);
  return version;
}

export function write(root, version) {
  if (!VERSION.test(version)) throw new Error(`«${version}» no es una versión X.Y.Z`);
  // All of them are read before any is written.
  const next = PLACES.map(([file, pattern]) => {
    const text = readFileSync(join(root, file), "utf8");
    if (!pattern.test(text)) throw new Error(`No se encontró la versión en ${file}`);
    return [file, text.replace(pattern, (_, before, _old, after) => before + version + after)];
  });
  for (const [file, text] of next) writeFileSync(join(root, file), text);
}

const parts = (version) => version.split(".").map(Number);
export function newer(a, b) {
  const [one, other] = [parts(a), parts(b)];
  const at = one.findIndex((n, i) => n !== other[i]);
  return at >= 0 && one[at] > other[at];
}

/** Whether a version is to be published, given the tags there are. A tag is only ever made by a finished
 *  release, so a run that failed half way leaves nothing behind and can be run again. */
export function plan(version, tags) {
  const published = tags.filter((tag) => tag.startsWith("v") && VERSION.test(tag.slice(1))).map((tag) => tag.slice(1));
  if (published.includes(version)) return { tag: `v${version}`, publish: false };
  const later = published.find((one) => newer(one, version));
  if (later) throw new Error(`Ya se publicó la ${later}: la ${version} no puede ser la siguiente`);
  return { tag: `v${version}`, publish: true };
}

const OS = { macos: "darwin", windows: "windows" };
const ARCH = { arm64: "aarch64", x64: "x86_64" };
const KIND = { "app.tar.gz": "app", "exe": "nsis" };

/** `latest.json`, what an installed app reads: for each system, its package and the signature over it. */
export function manifest(tag, repository, signatures, date = new Date()) {
  const platforms = {};
  for (const [name, signature] of Object.entries(signatures)) {
    const [, os, arch, extension] = name.match(/_(macos|windows)_(arm64|x64)(?:-setup)?\.(app\.tar\.gz|exe)$/) ?? [];
    if (!os) throw new Error(`No se sabe de qué sistema es ${name}`);
    const entry = { signature: signature.trim(), url: `https://github.com/${repository}/releases/download/${tag}/${name}` };
    const target = `${OS[os]}-${ARCH[arch]}`;
    platforms[`${target}-${KIND[extension]}`] = entry;
    // For who does not know how it was installed.
    platforms[target] = entry;
  }
  const missing = Object.values(OS).flatMap((os) => Object.values(ARCH).map((arch) => `${os}-${arch}`)).filter((target) => !platforms[target]);
  if (missing.length) throw new Error(`Faltan los paquetes firmados de ${missing.join(", ")}`);
  return { version: tag.slice(1), pub_date: date.toISOString(), platforms };
}

function main([order, ...rest]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  if (order === "--check") return console.log(check(root));
  if (order === "plan") {
    const version = check(root);
    const tags = execFileSync("git", ["ls-remote", "--tags", "--refs", "origin"], { cwd: root, encoding: "utf8" });
    const { tag, publish } = plan(version, [...tags.matchAll(/refs\/tags\/(\S+)$/gm)].map((match) => match[1]));
    if (publish && process.env.HAS_KEY !== "true") {
      throw new Error("Falta el secreto TAURI_SIGNING_PRIVATE_KEY: sin él, la aplicación no aceptaría la actualización (docs/DESARROLLO.md)");
    }
    appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\npublish=${publish}\n`);
    return console.log(publish ? `${tag}: se compila y se publica` : `${tag}: ya está publicada`);
  }
  if (order === "manifest") {
    const [tag, repository, folder] = rest;
    const signed = readdirSync(folder).filter((name) => name.endsWith(".sig"));
    const signatures = Object.fromEntries(signed.map((name) => [name.slice(0, -4), readFileSync(join(folder, name), "utf8")]));
    return writeFileSync(join(folder, "latest.json"), `${JSON.stringify(manifest(tag, repository, signatures), null, 2)}\n`);
  }
  if (!order) throw new Error("Uso: pnpm release <X.Y.Z> | --check");
  write(root, order);
  console.log(`Versión ${check(root)}. Al subirla a main se compila y se publica sola.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
