import { chordLabel } from "./keys";
import { bindingFor, type ShortcutId } from "./shortcuts";

const hint = (id: ShortcutId, label: string) => {
  const chord = bindingFor(id);
  return chord ? `${label} (${chordLabel(chord)})` : label;
};
const chordOf = (id: ShortcutId) => {
  const chord = bindingFor(id);
  return chord ? chordLabel(chord) : null;
};

/** `"Enviar (⌘↩)"`: a label with its keys, for tooltips. */
export const useShortcutHint = (): ((id: ShortcutId, label: string) => string) => hint;
/** The keys alone, for a tooltip that draws them as caps. */
export const useShortcutChord = (): ((id: ShortcutId) => string | null) => chordOf;
