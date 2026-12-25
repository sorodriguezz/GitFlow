# Mapa de paridad con la parte de Git de CodeFlow

Referencia: CodeFlow `959bda659170bedcd5218ee61c762da804d0f646` (3.0.27), leído sin modificarlo.

Los 105 comandos que CodeFlow registra en `commands::git_ops` están aquí, uno por fila. 104 tienen destino e interfaz; uno
se excluyó. `src/lib/tauri/paridad.test.ts` comprueba en cada ejecución que la tabla los nombra a todos, que cada comando
de destino existe y que algo de la interfaz lo usa.

**Origen**: `src-tauri/src/commands/git_ops.rs` llama a la función del mismo nombre en `src-tauri/src/git/` o `remote.rs`.
**Destino**: `src-tauri/src/commands/{view,local,network,profile}.rs`, sobre los módulos con el mismo nombre que en el origen.

| Decisión | Qué significa |
| --- | --- |
| Heredado | Hace lo mismo. Puede haber cambiado de nombre o de sitio |
| Mejorado | Hace lo mismo y algo más, o se unió con otros. Lo que cambia está en [decisiones](DECISIONES.md) |
| Excluido | No está, y se dice por qué |

| Prueba | Qué significa |
| --- | --- |
| U | Prueba de Rust en ese archivo de `src-tauri/src` o `src-tauri/src/git`, sobre un repositorio real y desechable |
| A | Prueba de aceptación en `tests/desktop`: la aplicación abierta, contrastada con Git |
| — | Implementado y conectado, sin prueba propia |

## Inicio, estado y grafo

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `init_repository` | Heredado | `init_repository` | Inicio → Crear un repositorio | U repo.rs: `init_*` |
| `get_status` | Mejorado | `get_snapshot`, `get_repo_status` | Fila «trabajo sin confirmar», inspector y barra inferior | U repo.rs · A reading: HEAD, índice y carpeta contra `git status` |
| `list_commits` | Mejorado | `list_commits_page` | Grafo | U graph.rs · A reading: aristas contra `git rev-list --parents` |
| `list_unpushed_commits` | Heredado | `list_unpushed_commits` | Plan de rebase: marca los commits ya publicados | U graph.rs |
| `list_commits_page` | Mejorado | `list_commits_page`, `locate_commit`, `search_commits`, `cancel_search` | Grafo y buscador | U graph.rs, lanes.rs · A reading: por páginas igual que de una vez |

## Ramas y checkout

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `list_branches` | Mejorado | `get_snapshot` | Panel de referencias y etiquetas del grafo | U branch.rs · A reading |
| `create_branch` | Heredado | `create_branch` | ⇧⌘B, barra superior, menú de commit, rama o etiqueta | A journey, network |
| `delete_branch` | Mejorado | `delete_branch` | Menú de la rama | U branch.rs · A writing, network: ocupada o bloqueada se niega |
| `branch_unmerged_count` | Heredado | `branch_unmerged_count` | Pregunta antes de eliminar | U branch.rs |
| `set_branch_locked` | Mejorado | `set_branch_locked`, `set_lock_rules` | Menú de la rama y Ajustes → Git | U branch.rs, lock_rules.rs · A writing: también por IPC |
| `checkout_local_branch` | Mejorado | `checkout_local_branch` | Doble clic en la rama, menú, ⌘K | U branch.rs · A writing, network |
| `checkout_detached` | Heredado | `checkout_detached` | Menú de commit y de etiqueta, con explicación | U branch.rs · A writing |
| `checkout_remote_tracking` | Heredado | `checkout_remote_tracking` | Menú de la rama remota | U branch.rs |
| `track_remote_branch` | Mejorado | `set_upstream` | Menú de la rama → Rama que sigue | U branch.rs |
| `rename_branch` | Heredado | `rename_branch` | Menú de la rama | U branch.rs · A writing: el candado va con ella |

## Historial y parches

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `reset_to_commit` | Mejorado | `reset_to_commit` | Menú de commit → Mover la rama aquí: soft, mixed y hard explicados por separado | U reflog.rs · A writing, window: HEAD movido se rechaza |
| `get_revisions_diff` | Mejorado | `compare_refs`, `list_changes` | Comparar: dos seleccionados, arrastre o menú | U inspect.rs · A reading: directa y desde el ancestro común |
| `format_patch` | Mejorado | `save_patch` | Menú de commit → Guardar parche | A writing: `git am` lo acepta |
| `file_history` | Heredado | `file_history` | Menú del archivo → Historial | A reading: a través de renombres |
| `head_commit_message` | Heredado | `head_commit_message` | Casilla de rehacer el último commit | U history.rs |
| `amend_commit` | Mejorado | `commit` | La misma casilla: pasa por hooks, firma y revisión de secretos | U history.rs, features.rs · A writing |
| `revert_commit` | Mejorado | `apply_commits` | Menú de commit: uno o varios, con el padre elegido en un merge | U history.rs · A writing: con conflictos |
| `cherry_pick_commit` | Mejorado | `apply_commits` | Arrastrar a una rama, menú de commit | U history.rs · A writing: con conflictos |
| `get_file_blame` | Heredado | `get_file_blame` | Menú del archivo → Quién escribió cada línea | U blame.rs · A reading |

## Rebase

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `rebase_plan` | Heredado | `rebase_plan` | Plan de rebase | U rebase.rs · A writing |
| `rebase_interactive` | Mejorado | `rebase_interactive` | Plan: pick, reword, squash, fixup, drop y orden, con teclado o arrastre | U rebase.rs · A writing |
| `rebase_onto` | Mejorado | `rebase_onto`, `rebase_preview` | Arrastrar una rama sobre otra, menú, ⌘K | A journey, writing, window: mismo plan por las tres vías |

## Etiquetas

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `list_tags` | Mejorado | `get_snapshot` | Panel de referencias | U history.rs |
| `create_tag` | Heredado | `create_tag` | Menú de commit | U history.rs · A network |
| `delete_tag` | Heredado | `delete_tag` | Menú de la etiqueta | U history.rs |
| `git_push_tag` | Heredado | `git_push_tag` | Menú de la etiqueta | U remote_refs.rs · A network |
| `git_push_all_tags` | Heredado | `git_push_all_tags` | Botón de la sección Etiquetas | U remote_refs.rs · A network |
| `git_delete_remote_tag` | Mejorado | `git_delete_remote_tag` | Menú de la etiqueta: dice remoto, dirección y ref | U remote_refs.rs · A network |

## Stashes

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `list_stashes` | Mejorado | `get_snapshot` | Panel y grafo | U stash.rs, graph.rs |
| `stash_save` | Mejorado | `stash_save` | ⇧⌘S, barra superior: con o sin archivos nuevos, o solo algunos | U stash.rs · A journey |
| `stash_apply` | Mejorado | `stash_bring` | Menú del stash, arrastrarlo a la rama actual | U stash.rs: por OID · A writing |
| `stash_pop` | Mejorado | `stash_bring` | Menú del stash y aviso al terminar un rebase | U stash.rs · A journey, writing: con conflicto se conserva |
| `stash_drop` | Mejorado | `stash_drop` | Menú del stash | U stash.rs: por OID |
| `rename_stash` | Heredado | `rename_stash` | Menú del stash | U stash.rs |

## Diffs y archivos históricos

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `get_working_diff` | Mejorado | `list_changes`, `get_file_diff` | Inspector → Pendientes | U diff.rs · A reading |
| `get_staged_diff` | Mejorado | `list_changes`, `get_file_diff` | Inspector → Preparados | U diff.rs · A reading |
| `get_file_diff` | Mejorado | `get_file_diff` | Al abrir un archivo: unificado o en paralelo | U diff.rs · A reading |
| `file_at_revision` | Heredado | `file_at_revision` | Historial del archivo → Ver el archivo entonces | U diff.rs · A reading |
| `get_commit_diff` | Mejorado | `list_changes`, `get_file_diff` | Inspector del commit, uno o todos los archivos | U diff.rs · A reading: contra cada padre |
| `get_commit_file_diff` | Mejorado | `get_file_diff` | Inspector del commit | U diff.rs · A reading |
| `quick_diff_base` | Excluido | — | Era para los márgenes del editor de código, que aquí no existe | — |
| `git_file_side` | Heredado | `git_file_side` | Imágenes y binarios: los dos lados | U blobs.rs · A reading, writing |

## Archivos, bloques y líneas

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `stage_file` | Mejorado | `stage_files` | Botón o Espacio en la lista; varios a la vez | U diff.rs · A writing, window |
| `stage_all` | Heredado | `stage_all` | Cabecera de Pendientes | A network |
| `unstage_file` | Mejorado | `unstage_files` | Botón o Espacio en la lista | U diff.rs |
| `unstage_all` | Heredado | `unstage_all` | Cabecera de Preparados | U diff.rs |
| `discard_file_changes` | Mejorado | `discard_changes`, `preview_discard` | Menú del archivo: dice qué se pierde y ofrece copia | U diff.rs, recovery.rs · A writing |
| `discard_all_changes` | Mejorado | `discard_changes`, `preview_discard` | Cabecera de Pendientes | U diff.rs · A writing |
| `stage_hunk` | Mejorado | `apply_hunk` | Cabecera del bloque; también en archivos nuevos, borrados y renombrados | U hunk.rs · A writing |
| `unstage_hunk` | Mejorado | `apply_hunk` | Cabecera del bloque | U hunk.rs · A writing |
| `discard_hunk` | Mejorado | `apply_hunk` | Cabecera del bloque, con copia | U hunk.rs |
| `stage_lines` | Mejorado | `apply_lines` | Clic, arrastre o Mayús en los números de línea; Espacio e Intro con teclado | U lines.rs · A journey, writing: CRLF, sin salto final, Unicode |
| `unstage_lines` | Mejorado | `apply_lines` | Lo mismo en Preparados | U lines.rs · A writing |
| `discard_lines` | Mejorado | `apply_lines` | Lo mismo, con copia | U lines.rs · A writing |

## Commits, identidad, características y LFS

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `commit` | Mejorado | `commit` | Editor del mensaje, ⌘↩: comprueba rama, HEAD, índice y secretos | U diff.rs, features.rs, drift.rs · A writing |
| `get_git_identity` | Heredado | `get_git_identity` | Ajustes → Identidad | U identity.rs |
| `set_git_identity` | Heredado | `set_git_identity` | Ajustes → Identidad: el alcance se elige | U identity.rs |
| `set_repo_git_identity` | Heredado | `set_repo_git_identity` | Ajustes → Identidad → Este repositorio | U identity.rs |
| `git_lfs_pull` | Mejorado | `git_lfs_pull` | Botón en un puntero sin descargar | A writing: sin LFS lo dice |
| `git_lfs_track` | Heredado | `git_lfs_track` | Menú del archivo | Sin prueba: falta `git-lfs` |
| `get_repo_features` | Heredado | `get_repo_features` | Avisos bajo el mensaje: hooks, firma, LFS | U features.rs · A writing |

## Remotos y sincronización

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `list_remotes` | Mejorado | `get_snapshot`, `get_remote_url` | Panel → Remotas; la dirección se muestra sin credenciales | U remotes.rs · A network |
| `set_remote_url` | Heredado | `set_remote_url` | Menú del remoto | U remotes.rs |
| `add_remote` | Heredado | `add_remote` | Botón de la sección Remotas | U remotes.rs · A network |
| `remove_remote` | Heredado | `remove_remote` | Menú del remoto | U remotes.rs |
| `git_clone` | Mejorado | `git_clone` | Inicio → Clonar: progreso, cancelar, submódulos | U remote.rs · A network |
| `git_cancel_remote_op` | Heredado | `git_cancel` | Botón en la acción en curso | U cli.rs, remote.rs · A network |
| `git_fetch` | Mejorado | `git_fetch` | ⇧⌘F, barra superior; automático si se activa | A network, journey |
| `git_pull` | Mejorado | `git_pull` | ⇧⌘L, barra superior | U remote.rs · A network |
| `git_pull_with` | Mejorado | `git_pull` | El mismo botón pregunta si las ramas se separaron: fusionar, rebasar o solo avanzar | U remote.rs · A network |
| `git_fetch_branch` | Heredado | `git_fetch_branch` | Menú de la rama | U remote.rs |
| `git_pull_branch` | Mejorado | `git_pull_branch` | Arrastrar la remota sobre la local, menú | A journey, network: ocupada por otro worktree se niega |
| `git_push` | Mejorado | `git_push_branch`, `get_push_target`, `verify_push` | ⇧⌘P, barra superior: dice remoto y ref | A journey, network |
| `git_push_branch` | Mejorado | `git_push_branch` | Menú de la rama | A network |
| `git_push_force_with_lease` | Mejorado | `plan_force_push`, `git_push_force_with_lease` | Revisión de lo que se reemplaza; destino y OID explícitos | U remote.rs · A journey, network |
| `git_delete_remote_branch` | Mejorado | `git_delete_remote_branch` | Menú de la rama remota: dice remoto, dirección y ref | U remote_refs.rs · A network |

## Merge y conflictos

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `merge_branch` | Mejorado | `merge_branch` | Arrastre, menú, ⌘K: con vista previa | U merge.rs · A writing |
| `resolve_conflict_side` | Mejorado | `resolve_conflict` | Editor de conflictos → aceptar un lado | A writing |
| `mark_conflict_resolved` | Mejorado | `resolve_conflict` | Editor de conflictos → usar el archivo tal como está | — |
| `get_operation_state` | Mejorado | `get_snapshot` | Barra de la operación en curso | U merge.rs · A writing, window: tras cerrar a la fuerza |
| `continue_operation` | Mejorado | `step_operation` | Barra → Continuar | U merge.rs, history.rs · A journey, writing |
| `abort_operation` | Mejorado | `step_operation` | Barra → Abortar | U merge.rs · A journey, writing |
| `get_conflict_detail` | Mejorado | `get_conflict_detail` | Editor de conflictos: cada lado con su rama, commit y papel | U conflict.rs · A writing |
| `get_conflict_merge_text` | Heredado | `get_conflict_merge_text` | Resultado editable | U conflict.rs · A writing |
| `resolve_conflict_with_text` | Mejorado | `resolve_conflict` | Guardar como resuelto | U conflict.rs · A journey |
| `resolve_conflict_deleted` | Mejorado | `resolve_conflict` | Dejarlo eliminado | U conflict.rs · A writing |

## Reflog y recuperación

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `list_reflog` | Heredado | `list_reflog` | Barra inferior → Recuperación | U reflog.rs · A writing |
| `get_undo_plan` | Mejorado | `get_snapshot` | Botón deshacer: dice qué deshace | U reflog.rs |
| `undo_last_operation` | Mejorado | `undo_last_operation` | ⌥⌘Z | U reflog.rs · A writing |
| `restore_reflog_entry` | Mejorado | `restore_reflog_entry` | Recuperación → Volver aquí | U reflog.rs · A writing |

## Submódulos y worktrees

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `list_submodules` | Mejorado | `get_snapshot` | Panel → Submódulos | U submodule.rs · A network |
| `git_submodule_update` | Heredado | `git_submodule_update` | Menú del submódulo | U submodule.rs · A network |
| `list_worktrees` | Mejorado | `get_snapshot` | Panel → Worktrees | U worktree.rs · A network |
| `add_worktree` | Heredado | `add_worktree` | Botón de la sección, menú de la rama | U worktree.rs · A network |
| `remove_worktree` | Mejorado | `remove_worktree` | Menú del worktree: con cambios pregunta otra vez | U worktree.rs · A network |
| `prune_worktrees` | Heredado | `prune_worktrees` | Menú de un worktree cuya carpeta ya no existe | U worktree.rs |

## Bisect

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `get_bisect_state` | Mejorado | `get_snapshot` | Barra de la búsqueda y marcas en el grafo | U bisect.rs |
| `bisect_start` | Mejorado | `bisect` | Menú de commit | U bisect.rs · A writing |
| `bisect_mark` | Mejorado | `bisect` | Barra y menú de commit: bueno, malo, omitir | U bisect.rs · A writing |
| `bisect_reset` | Mejorado | `bisect` | Barra → Terminar | U bisect.rs · A writing |

## Servicios auxiliares

| CodeFlow | Decisión | GitFlow | Dónde se usa | Prueba |
| --- | --- | --- | --- | --- |
| `scan_staged_secrets` | Mejorado | `scan_staged_secrets` | Bajo el mensaje; el commit lo repite en el motor | U secret_scan.rs · A writing |
| `start_watching` | Mejorado | `start_watching` | Al abrir una pestaña; por ventana | U watcher.rs · A network, window |
| `stop_watching` | Mejorado | `stop_watching` | Al cerrar la pestaña o la ventana | U watcher.rs · A window |
| `pick_folder` | Heredado | `pick_folder` | Abrir, clonar, crear | A journey |
| `scan_folder` | Heredado | `scan_folder` | Importar → una carpeta | A network |
| `default_clone_dir` | Heredado | `default_clone_dir` | Clonar | — |
| `create_workspace`, `rename_workspace`, `update_workspace_color`, `delete_workspace`, `reorder_workspaces`, `list_workspaces` | Mejorado | `create_workspace`, `update_workspace`, `delete_workspace`, `reorder`, `load_profile` | Barra de la izquierda | U db.rs |
| `update_workspace_icon` | Excluido | — | El espacio muestra sus iniciales, como en APIFlow y DBFlow | — |
| `create_project`, `rename_project`, `update_project_color`, `move_project_to_workspace`, `delete_project`, `reorder_projects`, `list_projects`, `get_project`, `find_duplicate_projects` | Mejorado | `add_repo`, `update_repo`, `forget_repo`, `reorder`, `load_profile` | Pestañas e inicio | U db.rs, repo_identity.rs · A network |
| `get_workspace_identity`, `list_workspace_identities`, `set_workspace_identity` | Heredado | `update_workspace`, `load_profile` | Ajustes → Identidad | U identity.rs |
| `get_effective_identity` | Heredado | `get_effective_identity` | Bajo el mensaje: con qué nombre se firma | U identity.rs |
| `repo_summaries`, `project_path_health` | Heredado | `summarize_repos` | Inicio y pestañas | U summary.rs · A network |
| `list_removed_projects` | Excluido | — | Quitar un repositorio de la lista no toca su carpeta; se vuelve a abrir desde ella | — |

## Nuevo

| Función | Comandos | Dónde se usa | Prueba |
| --- | --- | --- | --- |
| Rehacer una operación deshecha | `redo_last_operation` | ⌥⇧⌘Z | U reflog.rs · A writing |
| Copias de lo descartado, con 14 días de plazo | `list_recovery`, `read_recovery`, `restore_recovery`, `forget_recovery` | Recuperación → Copias | U recovery.rs · A writing |
| Respaldos propios de cada rama antes de reescribirla | `list_backups` | Recuperación → Copias | U reflog.rs · A journey, writing |
| Confianza por repositorio | `open_repo`, `trust_repo`, `distrust_repo` | Al abrir uno nuevo; Ajustes → Privacidad | A reading: no se ejecuta nada |
| Reglas para ignorar: personales o compartidas, con vista previa | `preview_ignore`, `add_ignore_rule` | Menú del archivo | U inspect.rs · A writing |
| Firma de un commit | `get_commit`, `verify_signature` | Inspector del commit | A writing: SSH |
| Renombrar un remoto | `rename_remote` | Menú del remoto | — |
| Varias ventanas | `open_window`, `close_repo` | Menú de la pestaña y del worktree | A window |
| Preferencias de cada repositorio: favoritos, ocultas, aisladas | `get_repo_prefs`, `set_repo_pref` | Panel de referencias | U db.rs |
| Borradores y mensajes anteriores | `get_draft`, `set_draft`, `list_messages` | Editor del mensaje | U db.rs · A network, window |
| Registro de lo hecho, sin datos sensibles | `list_activity`, `clear_activity` | Barra inferior → Actividad | U activity.rs · A network |
| Qué Git se usa | `app_info`, `choose_git` | Ajustes → Git | U gitexe.rs |
| Importar de CodeFlow: espacios, nombres y rutas | `preview_codeflow`, `import_codeflow`, `pick_file` | Importar | U db.rs · A network |
| Abrir en la web del remoto | `open_on_web` | Menús de rama y commit | U inspect.rs |
| Crear el pull request en la web del remoto | `open_pull_request` | Menú de la rama; aviso al publicarla | U inspect.rs |
| Conflictos previstos, sin escribir nada | `forecast_conflicts` | Planes de merge, rebase, cherry-pick y revert | U forecast.rs · A rounds |
| Limpiar ramas ya unidas, también por squash | `list_tidy_branches` | Ramas → Limpiar ramas | U tidy.rs · A rounds |
| Todos los archivos de un commit: verlos, guardarlos o volver a dejarlos | `list_files_at`, `save_file_at`, `restore_files_at` | Inspector del commit → Todos | U browse.rs · A rounds |
| Aplicar un parche, entero o nada | `pick_patch`, `apply_patch` | Menú Repositorio; buscador | U patch.rs · A rounds |
| Stash de lo preparado, o una copia sin tocar nada | `stash_part` | Flecha del botón Stash; menú de Stashes | U stash.rs · A rounds |
| Git-flow: configurar, empezar y terminar | `set_up_flow` | Menú de Ramas | U flow.rs · A rounds |
| Cambiar, unir, mover o quitar un commit sin pasar por el plan | `rebase_interactive` | Menú del commit → Editar la historia | U editHistory.test.ts · A rounds |
| Abrir la carpeta en la terminal o el editor del equipo | `list_tools`, `open_in_tool` | Menú de la pestaña; buscador | U tools.rs |
| Historia de unas líneas | `line_history` | Quién escribió cada línea → elegir números; archivo como estaba | U line_history.rs · A second |
| Clonar solo los últimos commits y traer el resto después | `git_clone`, `git_fetch` | Clonar; menú de Fetch; commit donde se corta la copia | U remote.rs · A second |
| Plantilla de mensaje (`commit.template`) | `commit_template` | Editor del mensaje | U template.rs · A second |
| Llevar en un rebase las ramas que hay dentro, y deshacerlo con ellas | `rebase_onto`, `rebase_interactive` | Plan de rebase; editar la historia | U rebase.rs · A third |
| Traer las ramas que estaban encima de otra que se reescribió | `branches_above`, `restack`, `unstack` | Aviso al reescribir; menú de la rama | U stack.rs · A third |
| Eliminar una rama con su worktree | `remove_worktree`, `delete_branch` | Menú de la rama y del worktree; Limpiar ramas | A third |
| Copiar un commit como parche y aplicar uno copiado | `patch_text`, `paste_patch` | Menú del commit; menú Repositorio; pegar sobre la ventana | U patch.rs · A third |
| Rebasar solo lo que falta cuando lo de abajo se unió por squash | `rebase_scope`, `rebase_onto` | Plan de rebase | U scope.rs, rebase.rs · A fourth |
| Crear los commits que trae un parche, con su autor y mensaje | `commit_patch` | Aplicar un parche, de un archivo o copiado | U patch.rs · A fourth |
| Ponerse al día con una versión nueva, sin cortar lo que esté en marcha | `update_check`, `update_download`, `update_install`, `hold_open` | Arriba a la derecha; Ajustes → Acerca de | U updateStore.test.ts, activity.rs · A updates |

## Interfaz

| CodeFlow | Decisión | GitFlow |
| --- | --- | --- |
| `GraphView.tsx`, `graphLayout.ts`, `graphRows.ts` | Rehecho | `components/graph/`: los carriles se calculan en Rust (`git/lanes.rs`) y la página solo dibuja |
| `GraphFilters.tsx`, `commitFilter.ts` | Rehecho | `graph/SearchBar.tsx`: filtrar lo cargado o buscar en todo el historial |
| `ChangesPanel.tsx`, `DiffView.tsx`, `BinaryDiff`, `RevisionCompareHost.tsx`, `MultiDiffHost.tsx` | Unificado | `components/diff/` e `inspector/`: el mismo visor para el trabajo actual, un commit y una comparación |
| `InteractiveRebaseModal.tsx` | Rehecho | `centre/RebasePlan.tsx`: ocupa el centro, no una ventana encima |
| `ConflictResolveModal.tsx` | Rehecho | `centre/ConflictEditor.tsx` |
| `ReflogModal.tsx` | Ampliado | `centre/Recovery.tsx`: movimientos, respaldos y copias |
| `repoStore.ts`, `gitToolsStore.ts`, `commitDraftStore.ts`, `worktreeViewStore.ts` | Rehecho | `state/repoStore.ts`, `state/actions.ts`; el borrador vive en la base local |
| `CreatePrHost`, `ApiModal`, `flows::triggers`, `usage_stats`, agentes, notificaciones | Excluido | — |
| Editor Monaco | Excluido | Visor propio, con colores de lenguaje propios (`lib/syntax.ts`) |

## Defectos del origen que aquí no están

- Guardar en un stash algunos archivos, con uno nuevo entre ellos, dejaba el nuevo en la carpeta.
- Preparar o quitar líneas de un archivo renombrado decía que el diff había cambiado.
- Un bloque de un archivo nuevo, borrado o renombrado no se podía preparar.
- El candado de una rama dejaba confirmar en ella y frenaba después, al publicar. Ahora se dice antes.
- Un rebase no dejaba respaldo de dónde estaba la rama.
