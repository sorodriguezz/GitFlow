# Volver atrás

Qué hacer cuando algo no salió como querías. Casi todo se arregla sin escribir un comando.

| Qué pasó | Qué hacer |
| --- | --- |
| Confirmaste antes de tiempo | **Deshacer** (⌥⌘Z, o Ctrl+Alt+Z). Los cambios quedan preparados, listos para confirmar otra vez |
| Deshiciste de más | **Rehacer** (⌥⇧⌘Z). Vale mientras no hayas hecho otra cosa |
| Un merge o un rebase se detuvo y prefieres no seguir | **Abortar**, en la barra de arriba del grafo. Todo vuelve a como estaba |
| El rebase terminó, pero el resultado no te gusta | **Deshacer**, o **Recuperación › Copias** y crea una rama desde la que dice «Rebase» |
| El rebase movió también otras ramas | **Deshacer** las devuelve con él. Una por una: **Recuperación › Copias** |
| Moviste una rama y perdiste commits de vista | **Recuperación › Dónde estuvo HEAD**: elige dónde estaba y pulsa **Volver aquí** |
| Eliminaste una rama | **Recuperación › Copias › Ramas y stashes de antes**: crea una rama desde ahí |
| Descartaste cambios sin confirmar | **Recuperación › Copias › Archivos que se descartaron**, si aceptaste guardar una. Duran 14 días |
| Guardaste algo en un stash y hubo conflicto al traerlo | El stash sigue en la lista. Resuelve y elimínalo después |

**Recuperación** está en la barra inferior.

## Lo que no se puede recuperar

- Cambios descartados **sin copia**. La pregunta lo dice antes, archivo por archivo.
- Lo que GitFlow no copia nunca: archivos ignorados y los que parecen tener credenciales.
- Lo que Git ignoraba dentro de un worktree que eliminaste.
- Un push. Deshacer aquí no lo quita del servidor: hay que publicar la corrección.
- Commits que Git ya limpió. Suele tardar 30 días o más si ninguna rama los tiene.

## Si se cortó la luz o se cerró la aplicación

Ábrela otra vez. El estado se lee de Git: si había un merge, un rebase o un bisect a medias, sigue ahí con sus
botones. El mensaje que escribías también.

## Si dice que Git está ocupado

Otro programa está usando el repositorio, o uno se cerró sin limpiar. GitFlow no borra ese archivo de bloqueo. Cierra el
otro programa y reintenta. Si estás seguro de que no hay ninguno, borra tú el archivo que indica el mensaje.

## Con comandos

Los respaldos son referencias normales:

```
git for-each-ref refs/gitflow/backups
git branch rescate <hash>
```
