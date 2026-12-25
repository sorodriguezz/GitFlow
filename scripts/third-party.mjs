// Writes THIRD-PARTY-NOTICES.md and docs/DEPENDENCIAS.md out of the two lockfiles.
//   node scripts/third-party.mjs          write them
//   node scripts/third-party.mjs --check  fail when they are out of date, or when a licence is not on the list
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (command) => JSON.parse(execSync(command, { cwd: root, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] }).toString("utf8"));
const TARGETS = ["aarch64-apple-darwin", "x86_64-apple-darwin", "aarch64-unknown-linux-gnu", "x86_64-unknown-linux-gnu", "aarch64-pc-windows-msvc", "x86_64-pc-windows-msvc"];
/** One of these in each alternative of an expression is enough: `A OR B` lets us pick. */
const ACCEPTED = /^(MIT|MIT-0|ISC|0BSD|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|Apache-2\.0 WITH LLVM-exception|BlueOak-1\.0\.0|Zlib|Unlicense|CC0-1\.0|BSL-1\.0|Unicode-3\.0|Unicode-DFS-2016|OFL-1\.1|MPL-2\.0|CDLA-Permissive-2\.0|NCSA)$/;
const accepted = (expression) =>
  expression
    .replace(/[()]/g, " ")
    .split(/\s+OR\s+|\//)
    .some((side) => side.split(/\s+AND\s+/).every((one) => ACCEPTED.test(one.trim())));

const textsIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => /^(licen[cs]e|copying|notice|unlicense|copyright)/i.test(name) && !/\.(js|ts|rs|json)$/i.test(name))
        .sort()
        .flatMap((name) => {
          try {
            return [readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim()];
          } catch {
            return [];
          }
        })
    : [];

function web() {
  // What the bundle carries: the production tree, and the development packages whose code ends in it.
  const bundled = new Set(["tailwindcss"]);
  const out = new Map();
  const add = (list, wanted) => {
    for (const [license, packages] of Object.entries(list))
      for (const one of packages)
        if (wanted(one.name)) for (const [i, version] of one.versions.entries()) out.set(`${one.name}@${version}`, { name: one.name, version, license, url: one.homepage ?? "", texts: textsIn(one.paths[i] ?? one.paths[0]) });
  };
  add(run("pnpm licenses list --json --prod"), () => true);
  add(run("pnpm licenses list --json --dev"), (name) => bundled.has(name));
  return [...out.values()];
}

/** C libraries that come inside a crate, under a licence that is not the crate's. */
const INSIDE = { "libgit2-sys": { name: "libgit2", license: "GPL-2.0 con excepción de enlace", url: "https://libgit2.org", at: "libgit2/COPYING" } };

function rust() {
  const out = new Map();
  for (const target of TARGETS) {
    const meta = run(`cargo metadata --format-version 1 --locked --filter-platform ${target} --manifest-path src-tauri/Cargo.toml`);
    const packages = new Map(meta.packages.map((one) => [one.id, one]));
    const nodes = new Map(meta.resolve.nodes.map((one) => [one.id, one]));
    const seen = new Set();
    const visit = (id) => {
      if (seen.has(id)) return;
      seen.add(id);
      // Only what is linked: build scripts and tests stay on the machine that builds.
      for (const dep of nodes.get(id).deps) if (dep.dep_kinds.some((kind) => kind.kind === null)) visit(dep.pkg);
    };
    visit(meta.resolve.root);
    for (const id of seen) {
      if (id === meta.resolve.root) continue;
      const one = packages.get(id);
      const entry = out.get(id) ?? { name: one.name, version: one.version, license: one.license ?? "", url: one.repository ?? one.homepage ?? "", texts: textsIn(dirname(one.manifest_path)), dir: dirname(one.manifest_path), targets: new Set() };
      entry.targets.add(target);
      out.set(id, entry);
    }
  }
  return [...out.values()];
}

const native = [];
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1);
const npm = web().sort(byName);
const crates = rust().sort(byName);
for (const one of crates) {
  const inside = INSIDE[one.name];
  if (inside) native.push({ ...inside, version: one.version.split("+")[1] ?? one.version, texts: [readFileSync(join(one.dir, inside.at), "utf8").replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim()] });
}
const all = [...npm, ...crates, ...native];

const tally = (list) => {
  const count = new Map();
  for (const one of list) count.set(one.license || "sin declarar", (count.get(one.license || "sin declarar") ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([license, n]) => `| ${license} | ${n} |`).join("\n");
};
const groups = new Map();
for (const one of all) for (const text of one.texts) groups.set(text, [...(groups.get(text) ?? []), `${one.name} ${one.version}`]);
const without = all.filter((one) => one.texts.length === 0);
const odd = [...npm, ...crates].filter((one) => !accepted(one.license));

const notices = `# Avisos de terceros

GitFlow incluye el código y las tipografías que siguen, cada uno con su licencia. Este archivo lo
escribe \`node scripts/third-party.mjs\` a partir de los archivos de bloqueo.

## Componentes

${all.map((one) => `- ${one.name} ${one.version} — ${one.license || "sin declarar"}${one.url ? ` — ${one.url}` : ""}`).join("\n")}
${without.length ? `\nSu paquete no trae el texto de la licencia; la que declara es la de la lista: ${without.map((one) => `${one.name} ${one.version}`).join(", ")}.\n` : ""}
## Textos

${[...groups].map(([text, names]) => `### ${[...new Set(names)].join(", ")}\n\n\`\`\`\`text\n${text}\n\`\`\`\``).join("\n\n")}
`;
const only = (test) => crates.filter((one) => [...one.targets].every(test)).map((one) => one.name);
const report = `# Dependencias

Lo escribe \`node scripts/third-party.mjs\` a partir de \`pnpm-lock.yaml\` y \`src-tauri/Cargo.lock\`. Cuenta lo que
termina dentro de la aplicación, no las herramientas con que se compila.

| | Paquetes |
|---|---|
| Interfaz (npm) | ${npm.length} |
| Aplicación (crates, uniendo los seis destinos) | ${crates.length} |

## Licencias de la interfaz

| Licencia | Paquetes |
|---|---|
${tally(npm)}

## Licencias de la aplicación

| Licencia | Paquetes |
|---|---|
${tally(crates)}

${odd.length ? `Fuera de la lista aceptada: ${odd.map((one) => `${one.name} ${one.version} (${one.license || "sin declarar"})`).join(", ")}.` : "Ninguna queda fuera de la lista aceptada en `scripts/third-party.mjs`."}

## Directas

Interfaz: ${Object.keys(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).dependencies).join(", ")}.

Solo macOS: ${only((t) => t.includes("apple")).length} crates. Solo Linux: ${only((t) => t.includes("linux")).length}. Solo Windows: ${only((t) => t.includes("windows")).length}.

## Código en C que viaja dentro

- **libgit2**, compilado desde el código que trae \`libgit2-sys\`. Su licencia es GPL-2.0 con una excepción de
  enlace, que permite incluirlo en un programa con otra licencia. Se usa sin modificar.
- **SQLite**, que trae \`libsqlite3-sys\`. Es de dominio público.

## Lo que no está

No hay ninguna dependencia por ruta, enlace o submódulo hacia CodeFlow. Git, Git LFS, SSH y GPG no viajan en los
paquetes: se usan los que haya en el equipo.
`;

const files = [
  ["THIRD-PARTY-NOTICES.md", notices],
  ["docs/DEPENDENCIAS.md", report],
];
if (process.argv.includes("--check")) {
  const stale = files.filter(([path, text]) => !existsSync(join(root, path)) || readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n") !== text);
  for (const [path] of stale) console.error(`${path} no está al día: ejecuta node scripts/third-party.mjs`);
  for (const one of odd) console.error(`Licencia por revisar: ${one.name} ${one.version} (${one.license || "sin declarar"})`);
  process.exit(stale.length || odd.length ? 1 : 0);
}
mkdirSync(join(root, "docs"), { recursive: true });
for (const [path, text] of files) writeFileSync(join(root, path), text);
console.log(`npm ${npm.length}, crates ${crates.length}, sin texto ${without.length}, por revisar ${odd.length}`);
for (const one of odd) console.log(`  ${one.name} ${one.version}: ${one.license}`);
