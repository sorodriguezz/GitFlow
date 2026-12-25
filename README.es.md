<p align="center"><img src="assets/icon.svg" width="112" alt=""></p>
<h1 align="center">GitFlow</h1>
<p align="center">El historial de tu repositorio, a la vista y en tus manos.<br>Sin cuenta, sin nube y sin telemetría.</p>
<p align="center">Mac · Windows · Linux</p>
<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

![El grafo de un repositorio, con sus ramas a la izquierda y el trabajo pendiente a la derecha](docs/img/es/graph.png)

GitFlow es una aplicación de escritorio para trabajar con Git mirando el grafo. Usa el Git que ya tienes, con tus claves y tu
configuración.

## Qué puedes hacer

- **Leer la historia de un vistazo.** Cada rama es una línea. Oculta las que no importan o quédate con una sola, y busca por
  mensaje, persona, fecha o archivo en todo el historial, no solo en lo que se ve.
- **Confirmar solo lo que quieres.** Un archivo, un bloque o dos líneas; el resto sigue esperando.
- **Mover ramas arrastrándolas.** Suelta una sobre otra y elige: rebasar, fusionar, avanzar o comparar.
- **Reordenar, unir o cambiar commits** antes de publicarlos, desde el menú de cada uno.
- **Apilar ramas.** Si reescribes una, las que tiene debajo van con ella y las que tenía encima se traen con un clic.
  Y si lo de abajo ya se unió por squash, solo se rehace lo que falta.
- **Saber antes si habrá conflictos.** Antes de unir dos ramas te dice si chocan y en qué archivos.
- **Resolver conflictos** viendo de quién es cada lado y de dónde partieron los dos.
- **Limpiar las ramas** que ya están unidas, también las que se unieron por squash.
- **Ver cualquier archivo como estaba** en cualquier commit, y traerlo de vuelta. O elegir unas líneas y ver quién las cambió.
- **Trabajar en varias copias a la vez**, con worktrees, submódulos, stashes, etiquetas y bisect.
- **Volver atrás.** Deshaz la última operación o regresa a cualquier lugar donde estuvo tu rama.

![Se elige una línea de un archivo para el próximo commit](docs/img/es/partial.png)

## Nada pasa sin que lo veas

![El plan de un rebase: qué commits se rehacen y qué habrá que hacer después](docs/img/es/rebase.png)

Antes de reescribir una rama, GitFlow te dice qué va a hacer y con qué commits. Mirar el plan no cambia nada. Si algo se movió
mientras lo leías, no sigue: te lo enseña de nuevo.

- **Publicar no pisa el trabajo de nadie.** Si alguien subió algo después de tu revisión, el envío se rechaza.
- **Tus ramas importantes, con candado.** Una rama bloqueada no se mueve ni se borra por accidente.
- **Avisa si se te escapa una clave** en lo que estás por confirmar.
- **Un repositorio ajeno se puede mirar sin riesgo**: nada suyo se ejecuta hasta que confías en él.

## Si te equivocas

![Todos los lugares donde estuvo la rama, con un botón para volver](docs/img/es/recovery.png)

Los commits que parecen perdidos casi nunca lo están. **Recuperación** los muestra y te deja volver. También guarda una copia
de los archivos que descartas, durante 14 días y solo en tu equipo. Qué se puede recuperar y qué no, en
[esta guía breve](docs/RECUPERACION.md).

## A tu gusto

| Claro u oscuro | Conflictos sin adivinar |
|---|---|
| ![La misma ventana en modo oscuro](docs/img/es/dark.png) | ![Los dos lados de un conflicto y el resultado](docs/img/es/conflict.png) |

| Suelta una rama sobre otra | Ordena antes de publicar |
|---|---|
| ![El menú que aparece al soltar una rama](docs/img/es/drop.png) | ![El plan de un rebase, commit a commit](docs/img/es/plan.png) |

En español o inglés, con el color de acento que prefieras. Se abre como esté tu sistema. Todo se hace también con el teclado:
**⌘K** (Ctrl+K en Windows y Linux) busca una rama, un commit o una acción.

## Ligera

No lleva un navegador dentro: usa el que ya trae tu sistema. Medido en un Mac con chip M4:

| | |
|---|---|
| Descarga | **5 MB** |
| Abrir | **un cuarto de segundo** |
| Memoria en reposo | unos **100 MB** |
| Un historial de 100 000 commits | en pantalla en **medio segundo** la primera vez, y después al instante |

[Todas las medidas](docs/RENDIMIENTO.md), y cómo repetirlas.

## Tus datos

- Tus repositorios se quedan donde están. Desinstalar GitFlow no los toca.
- Las contraseñas y claves siguen en tu sistema, donde Git las busca. GitFlow no las guarda.
- Solo se conecta a tus remotos, y solo cuando lo pides. No envía estadísticas.
- En Mac y Windows consulta en GitHub si hay una versión nueva. No envía nada tuyo, y se apaga en **Ajustes › Acerca de**.

## Instalar

Necesitas [Git](https://git-scm.com/downloads) 2.30 o posterior. Descarga el paquete de tu sistema desde la
[última versión](https://github.com/sorodriguezz/GitFlow/releases/latest).

| Sistema | Paquete |
|---|---|
| Mac con chip Apple | `GitFlow_…_macos_arm64.dmg` |
| Mac con Intel | `GitFlow_…_macos_x64.dmg` |
| Windows | `GitFlow_…_windows_x64-setup.exe` |
| Windows en ARM | `GitFlow_…_windows_arm64-setup.exe` |
| Linux | No va en las versiones: [se compila](docs/DESARROLLO.md#los-seis-destinos) |

**Se mantiene al día** en Mac y Windows. Cuando hay una versión nueva aparece un botón arriba a la derecha: púlsalo y GitFlow la
descarga, la instala y vuelve a abrirse. Solo acepta versiones firmadas por GitFlow.

Los paquetes todavía no llevan firma de distribución, así que la primera vez tu sistema pregunta. [Cómo instalarlo paso a
paso](docs/INSTALAR.md) y [en qué sistemas está probado](docs/PLATAFORMAS.md).

## Empezar

1. Pulsa **Abrir** y elige la carpeta de un repositorio, o clona uno.
2. Míralo. Cuando quieras hacer cambios, pulsa **Confiar en este repositorio**.
3. Elige qué va en el commit, escribe un resumen y confirma.

¿Vienes de CodeFlow? Con **Archivo → Importar desde CodeFlow** traes la lista de tus repositorios. CodeFlow queda como estaba.

## Para quien programa

[Compilar y probar](docs/DESARROLLO.md) · [Decisiones](docs/DECISIONES.md) · [Qué viene de CodeFlow](docs/paridad-git.md) ·
[Limitaciones](docs/LIMITACIONES.md)

La licencia de distribución está por definir; por ahora, todos los derechos reservados ([LICENSE](LICENSE)). El software de
terceros que incluye está en [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
