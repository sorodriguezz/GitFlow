import { useEffect } from "react";
import { holdOpen } from "./tauri/commands";

/** While `unfinished`, a new version is not put in the place of this one without asking: closing would lose it. */
export function useUnfinished(unfinished: boolean): void {
  useEffect(() => {
    if (!unfinished) return;
    void holdOpen(true).catch(() => {});
    return () => void holdOpen(false).catch(() => {});
  }, [unfinished]);
}
