# Compilar y probar

## Requisitos

| Sistema | Qué instalar |
| --- | --- |
| Todos | Node 22.13 o posterior, pnpm 11.5.0, Rust 1.99.1 y Git 2.30 o posterior |
| macOS | Herramientas de línea de comandos de Xcode |
| Linux (Ubuntu 22.04 o posterior) | `build-essential libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf xdg-utils file` |
| Windows | Visual Studio Build Tools con C++ (y las de ARM64 si el equipo lo es) y WebView2, que ya viene en Windows 11 |

El código de CodeFlow no hace falta para nada de esto.

## Arrancar

```
pnpm install --frozen-lockfile
pnpm tauri dev
```

Los mismos comandos sirven en los tres sistemas. Ninguno depende de Bash.

## Comprobar

| Comando | Qué hace |
| --- | --- |
| `pnpm typecheck` | Tipos de la interfaz y de las pruebas |
| `pnpm test` | Pruebas de la interfaz, y que la matriz de paridad diga la verdad |
| `pnpm fmt:check` · `pnpm clippy` | Formato y avisos de Rust, tratados como errores |
| `pnpm test:rust` | Pruebas del motor, sobre repositorios que crean y borran |
| `pnpm desktop:build` y luego `pnpm test:desktop` | La aplicación de verdad, con su ventana, contrastada con Git |
| `pnpm notices:check` | Que las licencias de terceros estén al día |
| `pnpm perf resultados.md` | Mide con 100 000 commits. Compila con todas las optimizaciones |

Una sola suite: `pnpm test:desktop writing`. `GITFLOW_README=docs/img pnpm test:desktop readme` rehace las imágenes del README. Con `GITFLOW_PICTURES=<carpeta>` deja también las capturas.

Todas las pruebas usan un `HOME`, una identidad y una configuración de Git propios, y remotos que son carpetas. No leen tu
configuración, no usan tus claves y no salen a la red.

Para mirar un repositorio de ejemplo con tus ojos:

```
pnpm fixtures project <carpeta vacía>
```

Deja `tienda`, con ramas, etiquetas, un stash, un worktree y un submódulo, y su remoto al lado. `journey` prepara el del
recorrido de la demostración.

## Los seis destinos

```
pnpm tauri build --bundles app,dmg          # macOS
pnpm tauri build --bundles deb,appimage     # Linux
pnpm tauri build --bundles nsis             # Windows
node scripts/artifacts.mjs <destino>
```

Los de Linux también salen desde Mac o Windows, con Docker: `node scripts/linux.mjs arm64` (o `x64`) los compila en Ubuntu
22.04, los instala en otro limpio y los prueba. Necesita unos 10 GB libres. Con `--check` corre ahí todas las pruebas.

`node scripts/artifacts.mjs` lee la arquitectura en la cabecera del ejecutable, se niega si no es la del destino o si lleva
dentro tu carpeta personal, y deja los paquetes en
`artefactos/` con sus SHA-256. Para Mac con Intel desde uno con chip Apple: `pnpm tauri build --target x86_64-apple-darwin`.

Después, prueba el paquete **instalado**:

```
node scripts/smoke.mjs <ruta del ejecutable>
```

Lo abre y lo cierra dos veces con datos aparte, y le pide `--self-check`: que ese mismo ejecutable cree un repositorio,
prepare una línea de dos, confirme, publique en un remoto local y traiga cambios.

En GitHub Actions:

| Flujo | Cuándo | Qué hace |
| --- | --- | --- |
| `verificar.yml` | En cada PR y antes de publicar | Las pruebas, en los tres sistemas |
| `empaquetar.yml` | A mano, o desde «Publicar» | Compila cada destino en su arquitectura, lo instala, lo usa y lo quita |
| `publicar.yml` | En cada subida a `main` | Si trae una versión nueva, publica Mac y Windows, en ARM y en x64 |
| `reintentar.yml` | Lo lanza «Publicar» | Relanza lo que no empezó porque GitHub no tenía una máquina libre |

El DMG usa Finder para colocar los iconos. En una sesión remota sin escritorio, `CI=true` lo evita.

## Publicar una versión

```
pnpm release 0.4.0     # o cambia a mano `version` en package.json: es el único sitio donde está
```

Súbelo a `main` y el resto es automático. La versión se publica al final y de una vez: si algo falla antes, no queda nada a medias
y basta con relanzar la ejecución. La primera subida publica la versión que traiga `package.json`. Subir algo sin cambiar la
versión solo corre las pruebas.

El repositorio debe seguir siendo **público**: la aplicación busca ahí las versiones, sin cuenta.

### La clave de las actualizaciones

GitFlow solo instala una versión si la firmó esta clave. La mitad pública está en `src-tauri/tauri.conf.json`. La privada está
en `~/.tauri/gitflow.key`, fuera del proyecto y sin contraseña.

- **Guarda una copia en un lugar seguro.** Si se pierde, las aplicaciones ya instaladas no aceptarán ninguna versión nueva y habrá
  que instalarla a mano.
- **No la subas al repositorio.** Quien la tenga puede publicar versiones que la aplicación aceptaría.

GitHub la necesita como el secreto `TAURI_SIGNING_PRIVATE_KEY`. Sin él, «Publicar» se detiene y lo dice.

## Firmar

Los paquetes salen sin firma de distribución; los de Mac llevan una firma local (`-`) que solo evita que el sistema los dé por
dañados. Para firmarlos, guarda estos secretos en el repositorio de GitHub y lanza **Empaquetar** con «firmar». Para que se
firmen también las versiones que se publican, crea la variable `FIRMAR` con el valor `true`:

- macOS: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`.
- Windows: `WINDOWS_CERTIFICATE` (el `.pfx` en base64) y `WINDOWS_CERTIFICATE_PASSWORD`.

Ninguno se escribe en un archivo del proyecto.

## Cómo está organizado

| Carpeta | Qué hay |
| --- | --- |
| `src/components/` | `graph`, `refs`, `inspector`, `diff`, `centre` (lo que ocupa el centro), `shell`, `pages`, `common` |
| `src/state/` | `repoStore` guarda lo leído; `actions` es todo lo que se puede hacer, venga de un menú, un arrastre o ⌘K |
| `src/lib/` | Reglas sin pantalla: qué se ofrece al soltar, plan de rebase, atajos, textos |
| `src-tauri/src/git/`, `remote.rs` | El motor. No sabe de ventanas |
| `src-tauri/src/commands/` | Lo que la ventana puede pedir: `view` lee, `local` escribe, `network` sale a la red, `profile` guarda datos propios |
| `src-tauri/capabilities/main.json` | Los comandos permitidos, uno a uno. Una prueba exige que sean exactamente los registrados |
| `tests/` | `fixtures` crea repositorios, `desktop` maneja la aplicación, `perf` mide |

Un comando nuevo se escribe en `commands/`, se registra en `lib.rs`, se permite en `capabilities/main.json` y se declara en
`src/lib/tauri/commands.ts`. Si falta un paso, o nadie lo usa, las pruebas lo dicen.

`--features test-bridge` agrega el canal por el que las pruebas manejan la ventana. Los paquetes no lo llevan.
