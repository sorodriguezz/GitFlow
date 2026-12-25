// Gathers what `pnpm tauri build` left for one target in `artefactos/`, with names that say version,
// system and architecture, and refuses it when it is not what it says.
//   node scripts/artifacts.mjs <triple> [--from <target folder>] [--out <folder>]
//   node scripts/artifacts.mjs <triple> --installed <executable>      only looks at one that is installed
// The architecture is read from the executable's own header: no `lipo`, `readelf` or `dumpbin` needed.
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = {
  "aarch64-apple-darwin": ["macos", "arm64"],
  "x86_64-apple-darwin": ["macos", "x64"],
  "aarch64-unknown-linux-gnu": ["linux", "arm64"],
  "x86_64-unknown-linux-gnu": ["linux", "x64"],
  "aarch64-pc-windows-msvc": ["windows", "arm64"],
  "x86_64-pc-windows-msvc": ["windows", "x64"],
};
const [target, ...rest] = process.argv.slice(2);
const options = Object.fromEntries(rest.flatMap((arg, i) => (arg.startsWith("--") ? [[arg.slice(2), rest[i + 1]]] : [])));
if (!TARGETS[target]) {
  console.error(`Uso: node scripts/artifacts.mjs <${Object.keys(TARGETS).join(" | ")}> [--from carpeta] [--out carpeta]`);
  process.exit(2);
}
const [os, arch] = TARGETS[target];

/** Every architecture an executable declares in its header. */
function architectures(file) {
  const head = Buffer.alloc(4096);
  const fd = openSync(file, "r");
  readSync(fd, head, 0, head.length, 0);
  closeSync(fd);
  const macho = (type) => ({ 0x0100000c: "arm64", 0x01000007: "x64" })[type] ?? "otra (Mach-O)";
  if (head.readUInt32LE(0) === 0xfeedfacf) return [macho(head.readUInt32LE(4))];
  if (head.readUInt32BE(0) === 0xcafebabe) return Array.from({ length: head.readUInt32BE(4) }, (_, i) => macho(head.readUInt32BE(8 + i * 20)));
  if (head.readUInt32BE(0) === 0x7f454c46) return [{ 0xb7: "arm64", 0x3e: "x64" }[head.readUInt16LE(18)] ?? "otra (ELF)"];
  if (head.toString("latin1", 0, 2) === "MZ") return [{ 0xaa64: "arm64", 0x8664: "x64", 0x14c: "x86" }[head.readUInt16LE(head.readUInt32LE(0x3c) + 4)] ?? "otra (PE)"];
  return ["desconocida"];
}
function check(file) {
  if (!existsSync(file)) throw new Error(`Falta ${file}`);
  const found = architectures(file);
  if (found.length !== 1 || found[0] !== arch) throw new Error(`${file} es ${found.join("+")}, no ${arch}`);
  // `pnpm tauri build` takes out what Rust writes; what C does on Windows only goes with CARGO_HOME somewhere else.
  const bytes = readFileSync(file);
  const at = bytes.indexOf(homedir());
  if (at >= 0) {
    const what = bytes.toString("latin1", at, at + 260).split("\0")[0].slice(homedir().length);
    throw new Error(`${file} lleva dentro la carpeta personal de quien lo compiló (…${what}): usa \`pnpm tauri build\` y, en Windows, un CARGO_HOME fuera de ella`);
  }
  console.log(`${basename(file)}: ${found[0]}`);
}
if (options.installed) {
  check(options.installed);
  process.exit(0);
}

const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const base = resolve(options.from ?? process.env.CARGO_TARGET_DIR ?? join(root, "src-tauri/target"));
// `--target` puts the build in a folder of its own; a plain build does not.
const release = [join(base, target, "release"), join(base, "release")].find((dir) => existsSync(join(dir, "bundle")));
if (!release) throw new Error("No hay ningún paquete: ejecuta antes `pnpm tauri build`");
check(os === "macos" ? join(release, "bundle/macos/GitFlow.app/Contents/MacOS/gitflow-desktop") : join(release, os === "windows" ? "gitflow-desktop.exe" : "gitflow-desktop"));

const out = resolve(options.out ?? join(root, "artefactos"));
mkdirSync(out, { recursive: true });
const made = [];
for (const [folder, ending] of { macos: [["dmg", ".dmg"]], linux: [["deb", ".deb"], ["appimage", ".AppImage"]], windows: [["nsis", "-setup.exe"]] }[os]) {
  const dir = join(release, "bundle", folder);
  const file = existsSync(dir) && readdirSync(dir).find((one) => one.endsWith(ending) && one.includes(version));
  if (!file) throw new Error(`Falta el paquete ${ending} en ${dir}`);
  if (ending === ".AppImage") check(join(dir, file));
  const name = `GitFlow_${version}_${os}_${arch}${ending}`;
  copyFileSync(join(dir, file), join(out, name));
  made.push(name);
  // On Windows an installed app updates itself with the installer: it is signed when that was asked for.
  if (existsSync(join(dir, `${file}.sig`))) copyFileSync(join(dir, `${file}.sig`), join(out, `${name}.sig`));
}
// On a Mac, with the application alone (`tauri.release.json`).
const update = join(release, "bundle/macos/GitFlow.app.tar.gz");
if (os === "macos" && existsSync(`${update}.sig`)) {
  const name = `GitFlow_${version}_${os}_${arch}.app.tar.gz`;
  copyFileSync(update, join(out, name));
  copyFileSync(`${update}.sig`, join(out, `${name}.sig`));
  made.push(name);
}
const sums = made.map((file) => `${createHash("sha256").update(readFileSync(join(out, file))).digest("hex")}  ${file}`);
writeFileSync(join(out, `SHA256SUMS_${os}_${arch}.txt`), `${sums.join("\n")}\n`);
for (const [i, file] of made.entries()) console.log(`${(statSync(join(out, file)).size / 1e6).toFixed(1)} MB  ${sums[i]}`);
