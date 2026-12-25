import { useEffect, useRef, type ReactNode, type RefObject, type WheelEvent } from "react";
import { scrollEdgeMask, useScrollEdges } from "../../lib/useScrollEdges";

const FADE = 24;

/** What is chosen in it, however it says so. */
const CHOSEN = '[aria-selected="true"], [aria-pressed="true"]';

/**
 * A row that slides sideways when it does not fit: with the trackpad, or with the wheel of a plain mouse.
 * It fades where it goes on, and what is chosen in it is never left out of view. No scrollbar.
 * `className` is how it sits among its neighbours; `row`, how its own things are laid out.
 */
export function ScrollStrip({ ref, role, className = "", row, children }: { ref?: RefObject<HTMLDivElement | null>; role?: "tablist"; className?: string; row: string; children: ReactNode }) {
  const own = useRef<HTMLDivElement>(null);
  const strip = ref ?? own;
  const mask = scrollEdgeMask(useScrollEdges(strip, true, "x"), FADE, "x");

  // Another one is chosen: only then, so that sliding the row by hand is not undone by the next render.
  const chosen = useRef<Element | null>(null);
  useEffect(() => {
    const now = strip.current?.querySelector(CHOSEN) ?? null;
    if (now === chosen.current) return;
    chosen.current = now;
    now?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  // Or the row got narrower: a panel opened beside it.
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const observer = new ResizeObserver(() => chosen.current?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [strip]);

  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    // Sideways already, as a trackpad does: the row slides by itself.
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY;
  };

  return (
    <div
      ref={strip}
      role={role}
      data-strip
      onWheel={onWheel}
      style={{ maskImage: mask, WebkitMaskImage: mask, scrollPaddingInline: FADE }}
      className={`min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}
    >
      {/* One child: its size is how much there is to slide. */}
      <div className={`flex h-full w-max min-w-full ${row}`}>{children}</div>
    </div>
  );
}
