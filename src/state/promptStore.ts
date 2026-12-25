import { create } from "zustand";

/** What was pressed, or where: the question opens at its side, where the pointer already is. */
export type Anchor = Element | { x: number; y: number };

export interface AskField {
  id: string;
  /** What goes in it, one line: its placeholder. */
  label: string;
  initial?: string;
  optional?: boolean;
  /** Several lines: Enter goes to the next one, and the modifier with it answers. */
  long?: boolean;
  /** Taken as it is, with its blanks: a patch is another without them. */
  raw?: boolean;
  /** Offered while typing. */
  options?: string[];
  /** Why what is typed will not do, or `null`. */
  check?: (value: string) => string | null;
}

export interface AskToggle {
  id: string;
  label: string;
  initial: boolean;
}

export interface Ask {
  /** Said over the fields when there is more than one, or when it adds something. */
  title?: string;
  anchor: Anchor;
  fields: AskField[];
  toggles?: AskToggle[];
  /** What Enter does: «Crear», «Guardar». */
  confirmLabel: string;
}

export interface Answer {
  values: Record<string, string>;
  toggles: Record<string, boolean>;
}

interface PromptState {
  request: (Ask & { n: number; resolve: (value: Answer | null) => void }) | null;
  ask: (request: Ask) => Promise<Answer | null>;
  respond: (value: Answer | null) => void;
}

let n = 0;

export const usePromptStore = create<PromptState>((set, get) => ({
  request: null,
  ask: (request) =>
    new Promise((resolve) => {
      // Whoever asked before gets its answer: it was cancelled.
      get().request?.resolve(null);
      set({ request: { ...request, n: ++n, resolve } });
    }),
  respond: (value) => {
    get().request?.resolve(value);
    set({ request: null });
  },
}));

/** Asks for names beside whatever asked for them. `null` when it was cancelled. */
export const ask = (request: Ask) => usePromptStore.getState().ask(request);

/** One name, trimmed. */
export const askName = async (label: string, options: { anchor: Anchor; confirmLabel: string; initial?: string }): Promise<string | null> =>
  (await ask({ anchor: options.anchor, confirmLabel: options.confirmLabel, fields: [{ id: "name", label, initial: options.initial }] }))?.values.name ?? null;
