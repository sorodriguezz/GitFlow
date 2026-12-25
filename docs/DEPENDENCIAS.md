# Dependencias

Lo escribe `node scripts/third-party.mjs` a partir de `pnpm-lock.yaml` y `src-tauri/Cargo.lock`. Cuenta lo que
termina dentro de la aplicación, no las herramientas con que se compila.

| | Paquetes |
|---|---|
| Interfaz (npm) | 11 |
| Aplicación (crates, uniendo los seis destinos) | 396 |

## Licencias de la interfaz

| Licencia | Paquetes |
|---|---|
| MIT | 7 |
| OFL-1.1 | 2 |
| Apache-2.0 OR MIT | 1 |
| ISC | 1 |

## Licencias de la aplicación

| Licencia | Paquetes |
|---|---|
| MIT OR Apache-2.0 | 168 |
| MIT | 100 |
| Apache-2.0 OR MIT | 47 |
| Unicode-3.0 | 18 |
| Zlib OR Apache-2.0 OR MIT | 11 |
| MIT/Apache-2.0 | 8 |
| ISC | 5 |
| MPL-2.0 | 5 |
| Unlicense OR MIT | 4 |
| Apache-2.0 OR ISC OR MIT | 3 |
| BSD-3-Clause | 3 |
| Apache-2.0 | 2 |
| Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | 2 |
| Apache-2.0/MIT | 2 |
| CC0-1.0 OR MIT-0 OR Apache-2.0 | 2 |
| MIT OR Zlib OR Apache-2.0 | 2 |
| Unlicense/MIT | 2 |
| Zlib | 2 |
| (MIT OR Apache-2.0) AND Unicode-3.0 | 1 |
| 0BSD OR MIT OR Apache-2.0 | 1 |
| Apache-2.0 / MIT | 1 |
| Apache-2.0 AND ISC | 1 |
| Apache-2.0 AND MIT | 1 |
| BSD-3-Clause AND MIT | 1 |
| BSD-3-Clause/MIT | 1 |
| BSL-1.0 | 1 |
| CC0-1.0 | 1 |
| MIT OR Apache-2.0 OR Zlib | 1 |

Ninguna queda fuera de la lista aceptada en `scripts/third-party.mjs`.

## Directas

Interfaz: @fontsource-variable/jetbrains-mono, @fontsource-variable/onest, @tauri-apps/api, lucide-react, react, react-dom, zustand.

Solo macOS: 30 crates. Solo Linux: 80. Solo Windows: 29.

## Código en C que viaja dentro

- **libgit2**, compilado desde el código que trae `libgit2-sys`. Su licencia es GPL-2.0 con una excepción de
  enlace, que permite incluirlo en un programa con otra licencia. Se usa sin modificar.
- **SQLite**, que trae `libsqlite3-sys`. Es de dominio público.

## Lo que no está

No hay ninguna dependencia por ruta, enlace o submódulo hacia CodeFlow. Git, Git LFS, SSH y GPG no viajan en los
paquetes: se usan los que haya en el equipo.
