import { create } from "zustand";
import { errorCode } from "../lib/errors";
import { appInfo, holdOpen, updateCheck, updateDownload, updateInstall } from "../lib/tauri/commands";
import { onUpdateProgress } from "../lib/tauri/events";
import { confirmAction } from "./confirmStore";
import { translate } from "./languageStore";
import { getSetting, setSetting } from "./profileStore";
import { pushErrorToast } from "./toastStore";

const KEY = "updates_auto";
/** The window comes first. */
const SETTLE = 5_000;
const EVERY = 6 * 3_600_000;

interface UpdateState {
  /** This build can replace itself. */
  enabled: boolean;
  /** The newer version that was found. */
  version: string | null;
  checking: boolean;
  /** How much of it is here, from 0 to 1, while it is being installed. */
  done: number | null;
  /** Quietly: nobody asked, so nobody is told that it could not. Says whether it could. */
  check: (quiet: boolean) => Promise<boolean>;
  install: () => Promise<void>;
}

export const useUpdateStore = create<UpdateState>((set, get) => ({
  enabled: false,
  version: null,
  checking: false,
  done: null,

  check: async (quiet) => {
    if (!get().enabled || get().checking || get().done !== null) return false;
    set({ checking: true });
    try {
      set({ version: await updateCheck() });
      return true;
    } catch (e) {
      if (!quiet) pushErrorToast(e);
      return false;
    } finally {
      set({ checking: false });
    }
  },

  install: async () => {
    const { version, done } = get();
    if (!version || done !== null) return;
    if (!(await confirmAction(translate("update.confirm", { version }), translate("update.go"), false))) return;
    set({ done: 0 });
    let listening = () => {};
    try {
      listening = await onUpdateProgress((progress) => set({ done: progress.total ? progress.done / progress.total : 0 }));
      await updateDownload();
      set({ done: 1 });
      // Asked now, not before: work went on while it was coming.
      await updateInstall(false).catch(async (e) => {
        if (errorCode(e).code !== "update_unfinished") throw e;
        if (await confirmAction(translate("update.unfinished"), translate("update.lose"))) await updateInstall(true);
      });
    } catch (e) {
      pushErrorToast(e);
    } finally {
      listening();
      set({ done: null });
    }
  },
}));

/** It looks by itself, on opening and every six hours, unless that was turned off. */
export const isAuto = (setting: string | null | undefined) => setting !== "off";
export const setAuto = (auto: boolean) => setSetting(KEY, auto ? null : "off");

/** Looks for a newer version now and then, if this build can install it and the user lets it. One window
 *  does it for all of them. */
export function startUpdates(first: boolean): () => void {
  // What a page said before it was loaded again.
  void holdOpen(false).catch(() => {});
  const look = () => {
    if (isAuto(getSetting(KEY))) void useUpdateStore.getState().check(true);
  };
  const timers: { settle?: ReturnType<typeof setTimeout>; every?: ReturnType<typeof setInterval> } = {};
  let stopped = false;
  void appInfo()
    .then(({ updates }) => {
      useUpdateStore.setState({ enabled: updates });
      if (stopped || !updates || !first) return;
      timers.settle = setTimeout(look, SETTLE);
      timers.every = setInterval(look, EVERY);
    })
    .catch(() => {});
  return () => {
    stopped = true;
    clearTimeout(timers.settle);
    clearInterval(timers.every);
  };
}
