import { create } from "zustand";
import { explain } from "../lib/errors";

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: string;
  message: string;
  type: "error" | "success" | "info" | "warning";
  /** The raw text of a failure, when `message` says it in plain words. */
  detail?: string;
  action?: ToastAction;
  lifetimeMs?: number;
  /** The next one with the same takes its place: news of which only the last counts. */
  key?: string;
}

interface ToastState {
  toasts: Toast[];
  pushToast: (message: string, type?: Toast["type"], options?: Pick<Toast, "action" | "lifetimeMs" | "detail" | "key">) => void;
  dismissToast: (id: string) => void;
}

const MAX_TOASTS = 20;
let next = 0;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  // What went well is news until something else happens. One with a key only takes the place of its own.
  pushToast: (message, type = "error", options) =>
    set((s) => ({ toasts: [...s.toasts.filter((one) => (options?.key ? one.key !== options.key : one.type !== "success" && !(type === "success" && one.type === "warning"))), { id: String(next++), message, type, ...options }].slice(-MAX_TOASTS) })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((toast) => toast.id !== id) })),
}));

/** A failure in words: what happened, and what git said when that adds something. */
export function pushErrorToast(error: unknown, action?: ToastAction): void {
  const { code, message, detail } = explain(error);
  if (code === "cancelled") return;
  useToastStore.getState().pushToast(message, "error", { detail, action });
}
export const errorText = (error: unknown): string => explain(error).message;
export const pushSuccessToast = (message: string, action?: ToastAction) => useToastStore.getState().pushToast(message, "success", { action });
export const pushInfoToast = (message: string, action?: ToastAction) => useToastStore.getState().pushToast(message, "info", { action });
export const pushWarningToast = (message: string, action?: ToastAction) => useToastStore.getState().pushToast(message, "warning", { action });
