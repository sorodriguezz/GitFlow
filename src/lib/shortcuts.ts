import { eventToChords, fightsText, isTypingTarget } from "./keys";
import { isMac } from "./platform";
import { handlersFor } from "./shortcutHandlers";
import { defineShortcuts, type Binding, type DefaultBinding, type ShortcutDef } from "./shortcutTypes";

/**
 * Every key the app answers, and the one listener that answers them. The bindings are fixed: what
 * a component does for one is registered with `useShortcutHandlers`.
 */
const SHORTCUTS = defineShortcuts([
  { id: "app.palette", group: "app", scope: "global", label: { es: "Buscar o ejecutar", en: "Search or run" }, defaultChord: "Mod+K" },
  { id: "app.open", group: "app", scope: "global", label: { es: "Abrir un repositorio", en: "Open a repository" }, defaultChord: "Mod+O" },
  { id: "app.closeTab", group: "app", scope: "global", label: { es: "Cerrar la pestaña", en: "Close the tab" }, defaultChord: { mac: "Mod+W", win: ["Mod+W", "Mod+F4"] } },
  { id: "app.reopenTab", group: "app", scope: "global", label: { es: "Volver a abrir la última pestaña cerrada", en: "Open the last closed tab again" }, defaultChord: "Mod+Shift+T" },
  { id: "app.nextTab", group: "app", scope: "global", label: { es: "Pestaña siguiente", en: "Next tab" }, defaultChord: { mac: "Ctrl+Tab", win: "Mod+Tab" } },
  { id: "app.prevTab", group: "app", scope: "global", label: { es: "Pestaña anterior", en: "Previous tab" }, defaultChord: { mac: "Ctrl+Shift+Tab", win: "Mod+Shift+Tab" } },
  { id: "app.toggleRefs", group: "app", scope: "global", label: { es: "Mostrar u ocultar las referencias", en: "Toggle the refs panel" }, defaultChord: "Mod+B" },
  { id: "app.toggleInspector", group: "app", scope: "global", label: { es: "Mostrar u ocultar el inspector", en: "Toggle the inspector" }, defaultChord: "Mod+J" },
  { id: "app.settings", group: "app", scope: "global", label: { es: "Ajustes", en: "Settings" }, defaultChord: "Mod+," },
  { id: "graph.search", group: "graph", scope: "global", label: { es: "Buscar en el historial", en: "Search the history" }, defaultChord: "Mod+F" },
  { id: "graph.head", group: "graph", scope: "global", label: { es: "Ir a HEAD", en: "Go to HEAD" }, defaultChord: "Mod+Shift+H" },
  { id: "graph.working", group: "graph", scope: "global", label: { es: "Ir a los cambios sin confirmar", en: "Go to the uncommitted changes" }, defaultChord: "Mod+Shift+U" },
  { id: "diff.next", group: "graph", scope: "global", label: { es: "Cambio siguiente del archivo", en: "Next change in the file" }, defaultChord: "Mod+ArrowDown" },
  { id: "diff.previous", group: "graph", scope: "global", label: { es: "Cambio anterior del archivo", en: "Previous change in the file" }, defaultChord: "Mod+ArrowUp" },
  { id: "graph.parent", group: "graph", scope: "global", label: { es: "Ir al padre", en: "Go to the parent" }, defaultChord: "Alt+ArrowDown" },
  { id: "graph.child", group: "graph", scope: "global", label: { es: "Ir al hijo", en: "Go to the child" }, defaultChord: "Alt+ArrowUp" },
  { id: "graph.refs", group: "graph", scope: "global", label: { es: "Filtrar las referencias", en: "Filter the refs" }, defaultChord: "Mod+Shift+R" },
  { id: "git.commit", group: "git", scope: "global", label: { es: "Crear el commit", en: "Create the commit" }, defaultChord: "Mod+Enter", allowInText: true },
  { id: "git.message", group: "git", scope: "global", label: { es: "Escribir el mensaje", en: "Write the message" }, defaultChord: "Mod+Shift+M" },
  { id: "git.fetch", group: "git", scope: "global", label: { es: "Fetch de todos los remotos", en: "Fetch every remote" }, defaultChord: "Mod+Shift+F" },
  { id: "git.pull", group: "git", scope: "global", label: { es: "Pull", en: "Pull" }, defaultChord: "Mod+Shift+L" },
  { id: "git.push", group: "git", scope: "global", label: { es: "Push", en: "Push" }, defaultChord: "Mod+Shift+P" },
  { id: "git.branch", group: "git", scope: "global", label: { es: "Nueva rama", en: "New branch" }, defaultChord: "Mod+Shift+B" },
  { id: "git.tag", group: "git", scope: "global", label: { es: "Nuevo tag", en: "New tag" }, defaultChord: "Mod+Shift+G" },
  { id: "git.stash", group: "git", scope: "global", label: { es: "Guardar en un stash", en: "Stash the changes" }, defaultChord: "Mod+Shift+S" },
  { id: "git.undo", group: "git", scope: "global", label: { es: "Deshacer la última operación", en: "Undo the last operation" }, defaultChord: "Mod+Alt+Z" },
  { id: "git.redo", group: "git", scope: "global", label: { es: "Rehacer la operación", en: "Redo the operation" }, defaultChord: "Mod+Alt+Shift+Z" },
]);

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

export const SHORTCUT_LIST: readonly ShortcutDef[] = SHORTCUTS;
function asList(binding: Binding | readonly Binding[] | null | undefined): readonly Binding[] {
  return binding == null ? [] : typeof binding === "string" ? [binding] : binding;
}

/** The keys a default stands for on this machine. */
export function bindingsOf(binding: DefaultBinding, mac = isMac()): readonly Binding[] {
  if (binding === null || typeof binding === "string" || Array.isArray(binding)) return asList(binding as Binding | readonly Binding[] | null);
  const pair = binding as { mac?: Binding | readonly Binding[] | null; win?: Binding | readonly Binding[] | null };
  return asList(mac ? pair.mac : pair.win);
}

export function bindingFor(id: ShortcutId): Binding | null {
  const def = SHORTCUT_LIST.find((one) => one.id === id);
  return def ? (bindingsOf(def.defaultChord)[0] ?? null) : null;
}

/** Runs what a keystroke is bound to. `true` when something took it. */
export function dispatchShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  const typing = isTypingTarget(event.target);
  for (const chord of eventToChords(event)) {
    for (const def of SHORTCUT_LIST) {
      if (!bindingsOf(def.defaultChord).includes(chord)) continue;
      if (typing && !def.allowInText && fightsText(chord)) continue;
      const handlers = handlersFor(def.id, event.target);
      const took = handlers.some((handler) => handler(event) !== false) || (def.run ? def.run(event) !== false : false);
      if (took) return true;
    }
  }
  return false;
}

/** Listens for the whole window, before a field sees the key. Returns the way to stop. */
export function startShortcuts(): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (!dispatchShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
