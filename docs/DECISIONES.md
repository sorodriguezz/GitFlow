# Decisiones

Qué se decidió al separar GitFlow de CodeFlow y por qué. Lo que se conserva, comando por comando, está en
[paridad-git.md](paridad-git.md); lo que no se garantiza, en [LIMITACIONES.md](LIMITACIONES.md).

## Producto

- **Solo Git.** Sin cuentas ni listas de PR (solo se abre la página web para crear uno), sin incidencias, pipelines, terminal, editor de código, agentes ni IA. Eso sigue en CodeFlow.
- **Identidad propia.** Nombre `GitFlow`, ejecutable `gitflow-desktop`, identificador `dev.sorodriguezz.gitflow`. La
  versión se define solo en `package.json`. El ejecutable no se llama `git-flow`: Git lo tomaría como un subcomando suyo y
  taparía las herramientas git-flow que ya tenga el equipo. Por lo mismo, en Linux el paquete se llama
  `gitflow-desktop` (`tauri.linux.conf.json`): Tauri lo habría llamado `git-flow`, igual que el de Debian.
- **Datos propios.** Una carpeta y una base SQLite que no son las de CodeFlow. Guardan espacios, repositorios,
  preferencias, borradores, actividad y a qué repositorios se les dio confianza. Nunca objetos de Git ni credenciales.
- **Sin telemetría.** Traer cambios cada cierto tiempo viene apagado. Por su cuenta solo pregunta si hay una versión nueva, y se
  apaga en Ajustes → Acerca de.
- **Se actualiza con permiso, como APIFlow y DBFlow.** Al abrir y cada seis horas lee `latest.json` de la última versión
  publicada en GitHub, sin enviar nada del usuario. Nada se descarga hasta pulsar el botón. Solo se instala lo que lleva la
  firma de la clave del proyecto, y para esa misma versión. Las compilaciones de desarrollo no se actualizan.
- **Actualizar no corta nada.** Con una operación de Git en marcha se niega, y desde ese momento no deja empezar otra. Si hay un
  conflicto o un plan de rebase sin aplicar, en cualquier ventana, pregunta antes de perderlo.
- **La versión se publica de una vez.** La etiqueta y los paquetes de todos los sistemas aparecen juntos, al final y solo si todo
  pasó. Así una aplicación instalada nunca lee una versión a la que le falta su sistema.
- **`GITFLOW_DATA_DIR`** lleva la aplicación a otra carpeta. Lo usan las pruebas y sirve para una copia portátil.

## Interfaz

Sigue las decisiones de APIFlow y DBFlow, para que las tres se reconozcan como de la misma familia. GitKraken fue
referencia de cómo se trabaja con el grafo, no de aspecto.

- **Fondo blanco o negro, sin tintes**, y líneas finas entre paneles. De fábrica: el aspecto del sistema, acento neutro y
  en inglés. El color solo significa algo: la línea de una rama, lo añadido y lo quitado, un aviso.
- **El grafo es la primera pantalla.** A la izquierda las referencias (250 px), a la derecha el inspector (350 px). Por
  debajo de 1180 px de ancho el inspector se abre encima y se cierra con Escape.
- **La primera fila es el trabajo sin confirmar.** Se elige como cualquier commit.
- **Soltar no hace nada.** Arrastrar una rama, un commit o un stash abre un menú con lo que tiene sentido. Lo que no se
  puede ahora está en la lista, apagado, con el motivo y qué hacer.
- **Antes de escribir hay un plan**: pasos, commits que se mueven y qué se pierde. El menú, el teclado y ⌘K llevan al mismo.
- **Las vistas de trabajo ocupan el centro** (cambios, conflicto, plan de rebase, recuperación), no una ventana encima.
  Escape devuelve al grafo, en la misma fila.
- **Una confirmación es una pregunta**, lo que pasa si se acepta y un botón que dice lo que hace. En las que borran, Intro
  cancela. Un nombre se pide junto al puntero.
- **Nada dibuja un marco al recibir el foco**, como en las otras dos. Aquí el foco del teclado se ve por el fondo de la fila.
  Al cerrar un diálogo o un menú, vuelve a donde estaba.
- **Los avisos salen abajo a la izquierda**, sobre las referencias: a la derecha tapaban los botones del commit.
- **Durante un rebase no se dice «lo mío» ni «lo suyo».** Git llama `ours` a lo ya reconstruido sobre la base y `theirs`
  al commit que se repite, al revés de lo que se espera. El editor nombra cada lado con su rama, su commit y su papel.
- **Los idiomas no se mezclan.** Se quedan como están las palabras que en español ya se usan así: commit, rebase,
  stash, merge, worktree, push, pull, fetch.
- **Nada de navegador a la vista**: ni recargar, ni inspeccionar, ni sus menús.
- **Sin Monaco.** El visor de cambios es propio y pesa poco: resalta las palabras que cambiaron dentro de la línea y
  colorea comentarios, textos, números y palabras del lenguaje. Es un lector de símbolos, no un analizador: prefiere
  dejar algo sin color a colorearlo mal. Se apaga en las opciones del visor. Permite una política de contenido estricta y abrir 20 000 líneas sin esperar.

- **Lo pequeño se hace al pedirlo; lo que tiene consecuencias, con su plan.** Cambiar un mensaje o mover un commit no
  pregunta si nadie más tiene esos commits, no hay trabajo de por medio y no se esperan conflictos. Quitar un commit
  siempre pregunta.
- **Los conflictos se prevén, no se prometen.** La previsión repite la unión en memoria. Si no puede saberse, no se dice nada.
- **Git-flow es una forma de nombrar ramas**, no una herramienta: usa las claves `gitflow.*` de siempre y los merges, tags
  y ramas que ya hay. No hace falta tener instalado `git-flow`.

## Motor

- **Híbrido, como en el origen.** libgit2 lee y escribe lo local. El Git del equipo hace lo que depende de su
  configuración: red, hooks, firma, LFS, filtros y rebase. libgit2 se compila sin transporte propio.
- **No sabe de ventanas.** `git/` y `remote.rs` no dependen de Tauri; `commands/` es lo que las ventanas pueden pedir.
- **Los carriles se calculan en Rust** (`git/lanes.rs`), con la historia completa y no con la página cargada. Así una página
  suelta sale igual que recorriendo desde el principio, y el color de una rama no cambia al desplazarse.
- **Un commit se lee una vez.** No cambia nunca, así que sus padres y su fecha se recuerdan mientras la aplicación está abierta.
  Mover u ocultar una rama en 100 000 commits pasa de 0,4 s a 0,05 s.
- **Una lectura en vez de quince.** `get_snapshot` trae de una vez estado, ramas, etiquetas, stashes, remotos, worktrees,
  submódulos y operación en curso: lo que se ve junto es del mismo momento.
- **Cada escritura espera su turno** (`services::write`). Las que tocan referencias esperan por repositorio; las que
  tocan el índice, por worktree; las de red no retienen a nadie. Un `index.lock` de otro programa se respeta y se explica.
- **Lo que se vio es lo que se hace.** Preparar líneas, confirmar, deshacer, mover una rama y forzar un push comprueban
  que nada haya cambiado desde que se mostró. Si cambió, no se hace y se vuelve a mostrar.
- **Forzar es siempre a un OID.** Se congela el destino y el OID remoto revisado (`--force-with-lease=<ref>:<oid>`). Con esa
  forma Git no aplica `--force-if-includes`, así que se comprueba aparte que cada commit que se reemplaza se haya mostrado.
  No hay ningún reintento con `--force`.
- **El editor de la secuencia de rebase** es `cp` con la ruta del plan entre comillas: Git lo ejecuta con su propio `sh`,
  también en Windows, y ningún texto del usuario pasa por él.
- **`git/no_mmap.rs`** se conserva: libgit2 lee los archivos en vez de mapearlos, y así un archivo que se acorta mientras
  se compara no cierra la aplicación.

## Protección

- **Confianza por repositorio.** Abrir uno nuevo no ejecuta nada suyo: ni hooks, ni filtros, ni submódulos, ni red. Se
  puede mirar. La decisión vale para la carpeta Git real, y por eso para todos sus worktrees. No se toca `safe.directory`.
- **El candado de una rama es más estricto que en CodeFlow.** Allí se podía confirmar y se frenaba al publicar. Aquí la rama
  no se mueve: ni commit, ni reset, ni merge, ni cherry-pick, ni deshacer. Se comprueba en Rust, no solo en pantalla.
- **Los candados de CodeFlow se respetan** (`branch.<rama>.codeflowLocked`) y no se escriben. El propio es
  `branch.<rama>.gitflowLocked`. Abrir aquí uno de CodeFlow se guarda como excepción propia.
- **De fábrica no hay reglas de candado.** Las habituales (`main`, `release/*`…) se añaden con un botón en Ajustes.
- **Secretos.** Se revisa lo preparado, no la carpeta, y otra vez en el motor al confirmar. Dice archivo y línea; el valor
  no sale en ningún registro.
- **Las direcciones se muestran sin credenciales.** La dirección completa solo se lee al ir a cambiarla.

## Recuperación

- **Respaldos** en `refs/gitflow/backups/`, uno antes de cada operación que mueve una rama; se guardan 30. Los de
  CodeFlow no se tocan. Nunca se publican.
- **Copias de lo descartado**, si se aceptan, en la carpeta de datos y solo legibles por el usuario, durante 14 días. No
  incluyen ignorados ni archivos con credenciales, y se dice cuáles quedan fuera antes de descartar.
- **Deshacer y rehacer** salen del reflog. Si pasó otra cosa en medio, el plan se rechaza.

## Datos de CodeFlow

Importar es opcional y trae solo espacios, nombres y rutas, desde una copia de la base que se elija. Se ve antes de aceptar y no
duplica. La confianza, las identidades y las direcciones no pasan. El archivo original no se modifica.
