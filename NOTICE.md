# GitFlow

GitFlow es una aplicación aparte, creada a partir de la parte de Git de CodeFlow (versión 3.0.27,
revisión `959bda659170bedcd5218ee61c762da804d0f646`).

## Código procedente de CodeFlow

El motor de Git (`src-tauri/src/git`, `remote.rs`, `watcher.rs`, `secret_scan.rs`, `repo_identity.rs`) y varios
componentes comunes de la interfaz vienen de CodeFlow o están adaptados de él:

> CodeFlow License, Version 1.0
> Copyright (c) 2026 Sebastián Rodríguez Zapata. All rights reserved.

El texto completo está en [docs/LICENCIA-CodeFlow.txt](docs/LICENCIA-CodeFlow.txt). Es una licencia de código visible,
no libre. Con qué licencia se distribuye GitFlow lo decide su titular, y todavía no lo ha hecho: véase [LICENSE](LICENSE).
`docs/paridad-git.md` dice, función por función, de dónde sale cada parte.

El nombre, el icono y la interfaz de GitFlow son propios. No se usan la marca ni los iconos de CodeFlow.

## Terceros

`THIRD-PARTY-NOTICES.md` recoge las bibliotecas y tipografías incluidas, con su licencia. Las tipografías Onest y
JetBrains Mono se distribuyen con la SIL Open Font License 1.1.

libgit2 viaja dentro de la aplicación, sin modificar, con licencia GPL-2.0 y una excepción que permite enlazarlo con
programas de otra licencia. Los crates con licencia MPL-2.0 (5) también se usan sin modificar; su código está en las
direcciones que indica la lista.

Git es una marca de Software Freedom Conservancy. GitFlow no está afiliado a ese proyecto ni avalado por él.
