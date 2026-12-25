# Dónde se ha probado

Versión 0.1.0, 24 de diciembre de 2026. Todo se hizo en un Mac con chip M4: no se usó ningún servidor ni se lanzó GitHub Actions.

| | Mac · Apple | Mac · Intel | Linux · ARM64 | Linux · x64 | Windows · ARM64 | Windows · x64 |
|---|---|---|---|---|---|---|
| Ejecución | nativa | Rosetta | nativa, contenedor | emulada, contenedor | — | — |
| Compila | sí | sí, cruzada | sí | sí | pendiente | solo se revisó el código |
| Arquitectura del ejecutable | arm64 | x86_64 | AArch64 | x86-64 | pendiente | pendiente |
| Paquete | `.dmg`, `.app` | `.dmg`, `.app` | `.deb`, AppImage | `.deb`, AppImage | pendiente | pendiente |
| Se instala y arranca | sí | sí | sí | sí | pendiente | pendiente |
| Abre un repositorio | sí | sí ¹ | sí | sí | pendiente | pendiente |
| Prepara una línea y confirma | sí | sí ¹ | sí | sí | pendiente | pendiente |
| Push y fetch, en un remoto local | sí | sí ¹ | sí | sí | pendiente | pendiente |
| Se cierra y conserva los datos | sí | sí | sí | sí | pendiente | pendiente |
| Se desinstala | sí | sí | sí | sí | pendiente | pendiente |
| Pruebas del motor | sí | — | sí | — | pendiente | pendiente |
| Pruebas con la ventana | sí | — | sí | — | pendiente | pendiente |

¹ Con un Git de ARM de por medio. El de Apple en un Mac con chip Apple no se puede ejecutar desde un programa de Intel.

## Qué significa cada cosa

- **Se instala y arranca:** el paquete se instaló desde el `.dmg` en una carpeta con espacios y ñ, o con `apt` en un Ubuntu 22.04
  sin nada más. Se abrió y se cerró dos veces con `scripts/smoke.mjs`, fuera de Vite y sin Node, Rust ni CodeFlow a su alcance.
- **Abre, prepara, confirma, push y fetch:** lo hace ese mismo ejecutable instalado, con `--self-check`, sobre repositorios que
  crea en una carpeta con espacios y ñ. Prueba el motor, no los clics. Los clics los prueban las suites con la ventana, sobre
  una compilación aparte.
- **Se desinstala:** en Mac es borrar la aplicación. En Linux, `apt remove`; los datos y los repositorios se quedan.

## Linux por dentro

| | |
|---|---|
| Biblioteca de C | pide glibc 2.34; se compila en Ubuntu 22.04 (2.35) |
| Motor web | WebKitGTK 4.1, del sistema en el `.deb` y dentro del AppImage |
| Git | 2.34.1, el de Ubuntu 22.04. El `.deb` lo pide; el AppImage usa el del equipo |
| Pantalla | X11, con Xvfb. **Wayland está sin probar** |
| TLS | libgit2 no se conecta a ningún sitio: la red es siempre del Git del sistema. No hay OpenSSL dentro |

## Windows

El código propio de Windows pasa Clippy sin avisos para `x86_64-pc-windows-gnu`. No es el destino que se entrega
(`-msvc`), y no prueba que la aplicación arranque. En este equipo no hay Windows ni MSVC.

Para completarlo, sube el proyecto a un repositorio de GitHub y lanza el flujo **Empaquetar** a mano. Compila, comprueba la
arquitectura, instala, prueba y desinstala en `windows-2025` y `windows-11-arm`. O en un equipo con Windows, sin Bash:

```
pnpm install --frozen-lockfile
pnpm test
pnpm test:rust
pnpm tauri build --bundles nsis
node scripts/artifacts.mjs x86_64-pc-windows-msvc
node scripts/smoke.mjs "%LOCALAPPDATA%\GitFlow\gitflow-desktop.exe"
```

## Repetirlo

```
node scripts/linux.mjs arm64           # paquetes de Linux, instalados y probados, con Docker
node scripts/linux.mjs arm64 --check   # todas las pruebas, dentro de Linux
```
