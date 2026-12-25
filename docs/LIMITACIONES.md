# Limitaciones

## Sin probar

- **Windows.** El código está preparado y el flujo de GitHub Actions, escrito, pero no se ha compilado ni ejecutado ahí. El
  estado por sistema está en [PLATAFORMAS.md](PLATAFORMAS.md).
- **Actualizarse desde GitHub.** Se probó en Mac con un servidor local y paquetes firmados. Falta con una versión publicada, y en Windows.
- **Git LFS y GPG.** No estaban en el equipo de pruebas. Con LFS se probó que se detecta y que se avisa si falta; la firma
  se probó con SSH.
- **Servidores reales.** Las pruebas usan remotos locales. Autenticación, permisos y ramas protegidas se reconocen por el
  texto que da Git, contrastado con mensajes conocidos.
- **Lectores de pantalla.** Los controles tienen nombre y papel, y todo se alcanza con el teclado, pero no se ha recorrido con uno.
- **Wayland.** En Linux se probó con X11.

## Por decisión

- **No hay terminal dentro ni comandos propios.** «Abrir en» abre la carpeta en la terminal o el editor que ya tienes,
  de una lista fija; el grafo se actualiza solo.
- **No hay cuentas de GitHub, GitLab, Bitbucket ni Azure DevOps.** «Crear un pull request» abre su página en el navegador.
- **Los hooks, los filtros y la firma se respetan siempre.** No hay botón para saltarse un hook.
- **Un rebase no aplana merges.** Si el rango tiene uno, no se puede planear y se explica.
- **No se sigue la dirección de un submódulo** al abrir un repositorio: se inicializa cuando se pide.
- **En Linux no se actualiza sola**, ni sus paquetes van en las versiones publicadas. La nueva se instala encima.

## Conviene saber

- Los conflictos se prevén hasta en 200 commits y sin los controladores de merge propios del repositorio: con ellos, el
  resultado real puede ser otro.
- Una rama unida por squash se reconoce si sus cambios están en la otra tal cual. Si al unirla se retocaron, sale como no unida.
- Al rebasar sobre una rama donde lo de abajo se unió por squash y con retoques, se reconoce por parecido: al menos seis de cada diez líneas iguales, o el mensaje dice cuáles une. El plan cuenta qué líneas no están y se puede elegir otra cosa. Con más retoques, ofrece rehacerlos todos. Ese parecido se busca en los 400 primeros commits de la rama.
- Los commits de un parche se crean todos o ninguno: si uno no encaja, no se abre un conflicto para resolverlo.
- La historia de unas líneas la busca Git (`log -L`): pide confiar en el repositorio, llega a los últimos 300 cambios y en uno
  muy grande puede tardar.
- Clonar una carpeta del mismo equipo trae siempre toda la historia: Git no la corta en ese caso.
- Llevar otras ramas en un rebase necesita Git 2.38. Las bloqueadas y las que están en otro worktree se quedan donde estaban.
- Las ramas que estaban encima de otra se encuentran por el historial local de esa rama (su reflog): en un clon nuevo no lo hay.
  Se traen sin tocar archivos; la que tendría un conflicto o tiene merges propios no se mueve.
- Al eliminar un worktree, Git borra también lo que ignora dentro de esa carpeta. Eso no se puede recuperar.
- La plantilla de mensaje es la de `commit.template`. No se lee en un repositorio en el que no confías.
- Editar la historia desde el menú del commit alcanza 300 commits hacia atrás.
- El foco del teclado se ve por el fondo de la fila o el botón, no por un marco.
- Deshacer vale para la última operación local de HEAD. Un push no se deshace.
- El paquete de Mac con Intel se abre en un Mac con chip Apple, pero no puede usar el Git de Apple.
- El color de una línea del grafo depende de su carril. Se repite cada pocos carriles; la forma, no.
- Los archivos ignorados no se vigilan: si uno cambia, nada se refresca, porque nada de lo que se ve cambió.
- En Windows, dos rutas que solo se distinguen por mayúsculas son la misma carpeta.
