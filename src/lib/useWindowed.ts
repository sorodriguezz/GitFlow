import { useLayoutEffect, useState, type RefObject } from "react";

/** Which rows of a list are in sight, with some to spare: only those are drawn. */
export function useWindowed(list: RefObject<HTMLElement | null>, count: number, height: number, spare = 10): { from: number; to: number } {
  const [view, setView] = useState({ top: 0, height: 600 });
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const read = () => setView((now) => (now.top === element.scrollTop && now.height === element.clientHeight ? now : { top: element.scrollTop, height: element.clientHeight }));
    read();
    element.addEventListener("scroll", read, { passive: true });
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", read);
      observer.disconnect();
    };
  }, [list]);
  const from = Math.max(0, Math.min(count, Math.floor(view.top / height)) - spare);
  return { from, to: Math.min(count, Math.ceil((view.top + view.height) / height) + spare) };
}
