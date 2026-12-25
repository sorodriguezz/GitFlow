import { useLayoutEffect, useRef, type RefObject } from "react";
import { EASE_OUT, motionOff } from "./motion";

/** Fades a panel's contents in when what it shows changes, without remounting it. */
export function useSwapFade(ref: RefObject<HTMLElement | null>, key: unknown): void {
  const shown = useRef(key);
  useLayoutEffect(() => {
    if (Object.is(shown.current, key)) return;
    shown.current = key;
    if (!motionOff()) ref.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: EASE_OUT });
  }, [ref, key]);
}
