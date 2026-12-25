import { useMemo } from "react";
import { readJson, setSetting, useProfileStore } from "./profileStore";
import { pushErrorToast } from "./toastStore";

/** How changes are shown, everywhere the same. */
export interface Look {
  split: boolean;
  whole: boolean;
  ignoreWhitespace: boolean;
  /** Code without colours. */
  plain: boolean;
  /** Long lines go on underneath instead of out of sight. */
  wrap: boolean;
  /** Files by folder instead of one under the other. */
  tree: boolean;
}
export const useLook = (): [Look, (change: Partial<Look>) => void] => {
  const stored = useProfileStore((s) => s.settings.diff);
  const look = useMemo(() => ({ split: false, whole: false, ignoreWhitespace: false, plain: false, wrap: false, tree: false, ...readJson<Partial<Look>>(stored, {}) }), [stored]);
  return [look, (change) => void setSetting("diff", JSON.stringify({ ...look, ...change })).catch(pushErrorToast)];
};
