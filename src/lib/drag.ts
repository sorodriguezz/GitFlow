import { create } from "zustand";
import { offers, type Offer, type Place } from "./offers";
import { DRAG_THRESHOLD, setDragCursor } from "./pointerDrag";
import { repoState } from "../state/repoStore";
import type { CommitInfo } from "../types/domain";

interface DragState {
  /** What is held, and over what. */
  held: { path: string; from: Place; to: Place | null; x: number; y: number } | null;
  /** What it was left on: a list to choose from. Nothing has been done. */
  dropped: { path: string; from: Place; to: Place; commits: CommitInfo[]; x: number; y: number; offers: Offer[] } | null;
}

export const useDragStore = create<DragState>(() => ({ held: null, dropped: null }));

/** Anything that can take what is dragged says what it is with this. */
export const placeProps = (place: Place) => ({ "data-place": JSON.stringify(place) });

function under(x: number, y: number): { element: HTMLElement; place: Place } | null {
  const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-place]");
  return element ? { element, place: JSON.parse(element.dataset.place!) as Place } : null;
}

/** The list being dragged over runs when the pointer is at its edge. */
const EDGE = 32;
function nudge(x: number, y: number): void {
  const list = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drag-scroll]");
  if (!list) return;
  const box = list.getBoundingClientRect();
  if (y < box.top + EDGE) list.scrollTop -= 10;
  else if (y > box.bottom - EDGE) list.scrollTop += 10;
}

let justDragged = 0;
/** Whether a press that ends now was a drag: its click is not one. */
export const wasDrag = () => performance.now() - justDragged < 80;

/** Begins to hold a place. A press that does not move is a click and stays one. */
export function startDrag(event: React.PointerEvent, path: string, from: Place, commits: CommitInfo[] = []): void {
  if (event.button !== 0 || event.ctrlKey) return;
  event.stopPropagation();
  const [x0, y0] = [event.clientX, event.clientY];
  let lit: HTMLElement | null = null;
  let last = { x: x0, y: y0 };
  let frame = 0;
  const light = (element: HTMLElement | null, value = "") => {
    if (lit !== element) lit?.removeAttribute("data-over");
    lit = element;
    element?.setAttribute("data-over", value);
  };
  const follow = () => {
    const { x, y } = last;
    nudge(x, y);
    const found = under(x, y);
    const snapshot = repoState(path)?.snapshot;
    const list = found && snapshot ? offers(snapshot, from, found.place) : [];
    // It lights up for what it would take; what it would not, it says so in another way.
    const takes = list.length > 0;
    light(takes ? found!.element : null, list.some((one) => !one.blocked && one.id !== "compare") ? "yes" : "no");
    useDragStore.setState({ held: { path, from, to: takes ? found!.place : null, x, y } });
    frame = requestAnimationFrame(follow);
  };
  const end = () => {
    cancelAnimationFrame(frame);
    light(null);
    setDragCursor(false);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", key, true);
    if (frame) justDragged = performance.now();
    useDragStore.setState({ held: null });
  };
  const move = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    if (frame || Math.hypot(e.clientX - x0, e.clientY - y0) < DRAG_THRESHOLD) return;
    setDragCursor(true);
    frame = requestAnimationFrame(follow);
  };
  const up = (e: PointerEvent) => {
    const dragged = frame !== 0;
    const found = dragged ? under(e.clientX, e.clientY) : null;
    end();
    const snapshot = repoState(path)?.snapshot;
    if (!found || !snapshot) return;
    const list = offers(snapshot, from, found.place);
    if (list.length) useDragStore.setState({ dropped: { path, from, to: found.place, commits, x: e.clientX, y: e.clientY, offers: list } });
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    end();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", key, true);
}
