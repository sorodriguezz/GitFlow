import { join } from "node:path";
import { World } from "./git.mjs";

const LUIS = ["Luis Vera", "luis@example.test"];
const MARTA = ["Marta Gil", "marta@example.test"];

const cart = (lines) => `${lines.join("\n")}\n`;
export const PAYMENTS = [
  "const RATE = 0.19;",
  "",
  "export function total(items) {",
  "  let sum = 0;",
  "  for (const item of items) {",
  "    sum += item.price;",
  "  }",
  "  return sum * (1 + RATE);",
  "}",
  "",
  "export function receipt(order) {",
  "  return `Order ${order.id}: ${total(order.items)}`;",
  "}",
];

/**
 * The one of the demonstration: a bare remote, the person's clone in `tienda` with `feature/pagos` begun
 * from `main`, and a colleague's clone in `colega`.
 */
export function journey(dir) {
  const world = new World(dir);
  world.bare("remoto.git");
  world.clone("remoto.git", "colega");
  world.git("colega", "checkout -q -b main", { allow: true });
  world.commit("colega", "Estructura inicial de la tienda", { "README.md": "# Tienda\n\nCatálogo y carrito.\n", "src/pagos.js": cart(PAYMENTS), "src/carrito.js": "export const cart = [];\n" }, { as: LUIS });
  world.commit("colega", "Añadir el catálogo", { "src/catalogo.js": "export const products = [\n  { id: 1, name: 'Teclado', price: 24900 },\n  { id: 2, name: 'Monitor', price: 89990 },\n];\n" }, { as: MARTA });
  world.git("colega", "push -q -u origin main");
  world.clone("remoto.git", "tienda");
  return { world, remote: world.path("remoto.git"), mine: world.path("tienda"), theirs: world.path("colega") };
}

/** What the colleague does meanwhile: changes on `main` the same line that `feature/pagos` changes. */
export function incompatible({ world }) {
  world.git("colega", "pull -q --ff-only");
  const lines = [...PAYMENTS];
  lines[5] = "    sum += item.price * item.quantity;";
  world.commit("colega", "Contar la cantidad de cada producto", { "src/pagos.js": cart(lines) }, { as: LUIS });
  world.commit("colega", "Documentar cómo se calcula el total", { "README.md": "# Tienda\n\nCatálogo, carrito y pagos.\n\nEl total incluye el IVA.\n" }, { as: MARTA });
  world.git("colega", "push -q origin main");
}

/** A project with some months behind it: branches that part and join, tags, stashes, a worktree, a submodule. */
export function project(dir) {
  const world = new World(dir);
  world.init("componentes-fuente");
  world.commit("componentes-fuente", "Botón y campo", { "boton.css": ".btn { padding: 8px }\n" });
  world.bare("tienda.git");
  world.clone("tienda.git", "tienda");
  const at = "tienda";
  const say = (message, files, as, options = {}) => world.commit(at, message, files, { as, ...options });
  world.git(at, "checkout -q -b main", { allow: true });
  say("Estructura inicial", { "README.md": "# Tienda\n", "src/index.js": "import './app.js';\n", "src/app.js": "export const app = {};\n" });
  say("Configurar las pruebas", { "tests/app.test.js": "test('abre', () => {});\n", "package.json": '{ "name": "tienda" }\n' }, LUIS);
  world.git(at, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", world.path("componentes-fuente"), "componentes"]);
  say("Usar los componentes compartidos", {});
  world.git(at, "tag v1.0.0");
  world.git(at, "checkout -q -b feature/catalogo");
  say("Mostrar el catálogo", { "src/catalogo.js": "export const products = [];\n" }, MARTA);
  say("Filtrar por categoría", { "src/filtros.js": "export const filters = {};\n" }, MARTA);
  world.git(at, "checkout -q main");
  say("Corregir el pie de página", { "src/pie.js": "export const footer = '2026';\n" }, LUIS);
  world.git(at, "checkout -q -b fix/acentos");
  say("Mostrar bien los acentos", { "src/texto.js": "export const encoding = 'utf-8';\n" });
  world.git(at, "checkout -q main");
  world.git(at, ["merge", "-q", "--no-ff", "feature/catalogo", "-m", "Merge branch 'feature/catalogo'"]);
  world.git(at, ["merge", "-q", "--no-ff", "fix/acentos", "-m", "Merge branch 'fix/acentos'"], { as: LUIS });
  world.git(at, ["tag", "-a", "v1.1.0", "-m", "Catálogo"]);
  world.git(at, "checkout -q -b feature/carrito");
  say("Añadir productos al carrito", { "src/carrito.js": "export const cart = [];\n\nexport function add(item) {\n  cart.push(item);\n}\n" }, MARTA);
  say("Guardar el carrito en el navegador", { "src/guardar.js": "export const save = () => {};\n" }, MARTA);
  world.git(at, "checkout -q main");
  say("Actualizar las dependencias", { "package.json": '{ "name": "tienda", "version": "1.2.0" }\n' }, LUIS);
  say("Medir el tiempo de carga", { "src/medir.js": "export const now = () => performance.now();\n" });
  world.git(at, "checkout -q -b feature/pagos");
  say("Calcular el total con IVA", { "src/pagos.js": cart(PAYMENTS) });
  say("Mostrar el recibo", { "src/recibo.js": "import { receipt } from './pagos.js';\n\nexport const show = (order) => receipt(order);\n" });
  world.git(at, "push -q origin main feature/carrito feature/catalogo v1.0.0 v1.1.0");
  world.git(at, "push -q -u origin feature/pagos");
  world.git(at, "branch -q -u origin/main main");
  world.git(at, "branch -q -u origin/feature/carrito feature/carrito");
  world.git(at, "branch -q -d feature/catalogo");
  world.clone("tienda.git", "colega");
  world.commit("colega", "Avisar cuando no hay existencias", { "src/existencias.js": "export const stock = new Map();\n" }, { as: MARTA });
  world.commit("colega", "Redondear los precios", { "src/precio.js": "export const round = Math.round;\n" }, { as: LUIS });
  world.git("colega", "push -q origin main");
  world.git(at, "fetch -q");
  world.write(at, { "src/pagos.js": cart(PAYMENTS.map((line) => (line.includes("item.price") ? "    sum += item.price - (item.discount ?? 0);" : line))) });
  world.git(at, ["stash", "push", "-q", "-u", "-m", "Probar descuentos"]);
  world.git(at, ["worktree", "add", "-q", world.path("tienda-carrito"), "feature/carrito"]);
  say("Aceptar tarjetas de regalo", { "src/regalo.js": "export const gift = (code) => code.length === 12;\n" });
  const lines = [...PAYMENTS];
  lines[5] = "    sum += item.price * (item.quantity ?? 1);";
  lines.splice(8, 1, "}", "", "export const isFree = (order) => total(order.items) === 0;");
  lines.push("", "export const currency = 'CLP';");
  world.write(at, { "src/pagos.js": cart(lines), "src/recibo.js": "import { receipt } from './pagos.js';\n\nexport const show = (order) => console.log(receipt(order));\n", "docs/pagos con tarjeta.md": "# Pagos con tarjeta\n\nPendiente de revisar.\n" });
  world.git(at, ["add", "src/recibo.js"]);
  return { world, mine: world.path(at), theirs: world.path("colega"), remote: world.path("tienda.git"), worktree: join(world.dir, "tienda-carrito") };
}
