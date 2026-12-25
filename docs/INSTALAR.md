# Instalar

GitFlow necesita **Git 2.30 o posterior** en tu equipo. No necesita Node, Rust ni CodeFlow.

Los paquetes no están firmados con una identidad de desarrollador, y por eso tu sistema avisará la primera vez. Para
comprobar que el tuyo no cambió por el camino, compara su SHA-256 con el del archivo `SHA256SUMS`.

Los de Mac y Windows están en la [última versión](https://github.com/sorodriguezz/GitFlow/releases/latest).

## Mac

| Tu Mac | Archivo |
| --- | --- |
| Chip Apple (M1 o posterior) | `GitFlow_…_macos_arm64.dmg` |
| Intel | `GitFlow_…_macos_x64.dmg` |

Elige el de tu chip: el de Intel se abre en un Mac con chip Apple, pero ahí no puede usar el Git de Apple.

1. Abre el `.dmg` y arrastra **GitFlow** a **Aplicaciones**.
2. Ábrela. macOS dirá que no conoce al desarrollador.
3. Ve a **Ajustes del Sistema › Privacidad y seguridad** y pulsa **Abrir de todos modos**.

Si no tienes Git, macOS ofrece instalarlo al escribir `git` en Terminal. Requiere macOS 13 o posterior.

**Quitar:** arrastra GitFlow a la papelera.

## Linux

Sus paquetes no van en las versiones: salen de lanzar **Empaquetar** o de [compilarlos](DESARROLLO.md#los-seis-destinos).

| Tu equipo | Ubuntu, Debian | Otra distribución |
| --- | --- | --- |
| AMD o Intel de 64 bits | `…_linux_x64.deb` | `…_linux_x64.AppImage` |
| ARM de 64 bits | `…_linux_arm64.deb` | `…_linux_arm64.AppImage` |

```
sudo apt install ./GitFlow_0.2.0_linux_x64.deb
```

El `.deb` trae Git y el motor web si faltan. Al AppImage hay que darle permiso: `chmod +x GitFlow_….AppImage`. Requiere
Ubuntu 22.04, Debian 12 o algo posterior.

El paquete se llama `gitflow-desktop` y no toca las herramientas `git-flow`, si las usas.

**Quitar:** `sudo apt remove gitflow-desktop`.

## Windows

| Tu equipo | Archivo |
| --- | --- |
| AMD o Intel de 64 bits | `GitFlow_…_windows_x64-setup.exe` |
| ARM de 64 bits | `GitFlow_…_windows_arm64-setup.exe` |

No pide permisos de administrador. Si SmartScreen avisa, elige **Más información › Ejecutar de todas formas**. Necesitas [Git para Windows](https://git-scm.com/download/win).

**Quitar:** Configuración › Aplicaciones › GitFlow.

## Las versiones nuevas

En Mac y Windows, GitFlow mira en GitHub si hay una al abrirse y cada seis horas. Si la hay, aparece un botón arriba a la derecha:
al pulsarlo se descarga, se instala y GitFlow vuelve a abrirse. Antes de eso no se descarga nada. Se puede apagar, o buscar
a mano, en **Ajustes › Acerca de**.

En Linux se instala la nueva encima.

## Al quitarla

Tus repositorios se quedan donde están. También tus datos de GitFlow (la lista de repositorios, los borradores y las copias),
por si vuelves. Para borrarlos, elimina esta carpeta:

| Sistema | Carpeta |
| --- | --- |
| Mac | `~/Library/Application Support/dev.sorodriguezz.gitflow` |
| Linux | `~/.local/share/dev.sorodriguezz.gitflow` |
| Windows | `%LOCALAPPDATA%\dev.sorodriguezz.gitflow` |

En cada repositorio queda lo que hayas hecho en él, más los respaldos (`refs/gitflow/backups/`) y los candados que pusiste.

## Solo si los usas

| Para | Hace falta |
| --- | --- |
| Remotos por HTTPS | Un gestor de credenciales de Git. En Mac y en Git para Windows viene incluido. GitFlow no guarda contraseñas |
| Remotos por SSH | `ssh` y tu clave en el agente. Conéctate una vez desde una terminal para aceptar el servidor |
| Commits firmados | `gpg`, o una clave SSH, configurados en Git |
| Archivos grandes | [Git LFS](https://git-lfs.com) |

Si algo falta, GitFlow lo dice donde haría falta. En **Ajustes › Git** se ve qué Git usa y se puede elegir otro.
