import { useEffect, type RefObject } from "react";

/** Why the popover is being closed — the one thing a caller may want to tell apart. */
export type DismissReason = "press" | "escape";

/**
 * Closes an open popover when the click lands anywhere else, or on Escape.
 *
 * `mousedown` rather than `click`: a menu that waits for the full click stays open through the
 * press, and if the press landed on something that moves — a resize handle, a drag — the click
 * never arrives and the menu is left hanging over the thing being dragged.
 *
 * Escape is bound to the document rather than to the trigger, because the rows of these menus call
 * `preventDefault` on mousedown to keep focus where it is — and on the WebKit that Tauri renders
 * in, clicking a button doesn't focus it anyway. On the trigger it would only work for a menu that
 * had been opened from the keyboard.
 *
 * Every ref passed is treated as "inside": pass the trigger as well as the panel, or clicking the
 * trigger to close would be an outside click that closes it and a toggle that opens it again.
 *
 * Heard in the capture phase, and as `pointerdown` too: a surface that stops or cancels the press on
 * its way up would otherwise leave the menu open.
 */
export function useDismissOnOutside(
  open: boolean,
  onDismiss: (reason: DismissReason) => void,
  refs: RefObject<HTMLElement | null>[],
  ownsPortal?: (target: Element) => boolean,
): void {
  useEffect(() => {
    if (!open) return;

    const onPress = (e: MouseEvent) => {
      const target = e.target as Node;
      if (refs.some((ref) => ref.current?.contains(target)) || (target instanceof Element && ownsPortal?.(target))) return;
      onDismiss("press");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onDismiss("escape");
    };

    // Both, and the double call on an ordinary mouse press is deliberate: telling a real
    // `mousedown` apart from the iframe's synthesised one would be guesswork, and closing something
    // already closed costs nothing. Every caller's `onDismiss` is idempotent for this reason.
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("mousedown", onPress, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("mousedown", onPress, true);
      document.removeEventListener("keydown", onKey);
    };
    // The ref objects are stable for the life of the component; spreading them into the dependency
    // list would re-subscribe on every render for an array literal that is new each time.
  }, [open, onDismiss, ownsPortal]);
}
