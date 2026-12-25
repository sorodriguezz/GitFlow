/** The arrival curve of panels: fast out, long settle. */
export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Whether nothing should move: the system asks for reduced motion. */
export function motionOff(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
