import { useSyncExternalStore } from "react";

const listen = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

/** The window's width. */
export const useWidth = () => useSyncExternalStore(listen, () => window.innerWidth);
