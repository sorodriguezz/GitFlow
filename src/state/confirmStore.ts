import { create } from "zustand";

/**
 * One way forward in a question that has more than two answers — see [`chooseAction`]. The first
 * choice listed is the default (Enter picks it), so it should be the one that loses nothing.
 */
export interface ConfirmChoice {
  id: string;
  label: string;
  /** `danger` for an answer that throws work away; `primary` for the default. */
  variant?: "primary" | "secondary" | "danger";
}

interface ConfirmRequest {
  /** The question on its first line; what comes of it on the ones after. */
  message: string;
  danger: boolean;
  /** Says what the button does («Eliminar»), so that it reads by itself. */
  confirmLabel?: string;
  /** Listed under the message — what the action would touch. Kept short by the caller. */
  items?: string[];
  /** Names what Cancel leaves as it is («Seguir editando»), where that says more than "Cancel". */
  cancelLabel?: string;
  /** More than one way forward: drawn instead of the single confirm button. */
  choices?: ConfirmChoice[];
  /** Settles the question: a choice's id, `true` for the single confirm button, `null` for cancel. */
  settle: (answer: string | true | null) => void;
}

interface ConfirmState {
  request: ConfirmRequest | null;
  ask: (request: Omit<ConfirmRequest, "settle" | "choices">) => Promise<boolean>;
  /** The many-answer form: resolves to the chosen id, or `null` when the question was cancelled. */
  choose: (request: Omit<ConfirmRequest, "settle"> & { choices: ConfirmChoice[] }) => Promise<string | null>;
  respond: (value: boolean) => void;
  pick: (id: string) => void;
}

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  request: null,

  ask: (request) =>
    new Promise<boolean>((resolve) => {
      // Asking again while a dialog is already up would drop the first promise on the floor and
      // hang whatever was awaiting it, so the pending one is answered "no" before being replaced.
      get().request?.settle(null);
      set({ request: { ...request, settle: (answer) => resolve(answer === true) } });
    }),

  choose: (request) =>
    new Promise<string | null>((resolve) => {
      get().request?.settle(null);
      set({ request: { ...request, settle: (answer) => resolve(typeof answer === "string" ? answer : null) } });
    }),

  respond: (value) => {
    get().request?.settle(value ? true : null);
    set({ request: null });
  },

  pick: (id) => {
    get().request?.settle(id);
    set({ request: null });
  },
}));

/** Drop-in replacement for `window.confirm()` that pops the app's own styled modal instead
 * of the browser-native dialog — every discard/delete action in the app should route
 * through this rather than rolling its own confirm UI. The message is the question, a line
 * break and what comes of saying yes; the label names the action, never "Confirm" or "Yes". */
export const confirmAction = (message: string, confirmLabel: string, danger = true) =>
  useConfirmStore.getState().ask({ message, danger, confirmLabel });

/**
 * The same modal with more than two answers — "compare / reload / overwrite", "save all / discard".
 * Resolves to the chosen id, or `null` for Cancel, Escape or a click outside. Cancel is always
 * there and always means "none of these": callers treat `null` as leaving things as they are.
 */
export const chooseAction = (args: {
  message: string;
  choices: ConfirmChoice[];
  items?: string[];
  danger?: boolean;
  cancelLabel?: string;
}) =>
  useConfirmStore.getState().choose({
    message: args.message,
    cancelLabel: args.cancelLabel,
    danger: args.danger ?? false,
    items: args.items,
    choices: args.choices,
  });
