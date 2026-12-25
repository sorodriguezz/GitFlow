/**
 * The page behaves like an application and not like a web page in a browser: no Reload, no Inspect,
 * no Back, no print dialog. The native half is in `src-tauri/src/web_chrome.rs`; this one also covers
 * `pnpm tauri dev` and leaves room for the app's own menus.
 */

import { isMac } from "./platform";

let openTextMenu: ((event: MouseEvent) => void) | null = null;

/** Who draws the menu over text (`TextMenu`). Without one, a right-click does nothing. */
export function onTextMenu(open: typeof openTextMenu): () => void {
  openTextMenu = open;
  return () => {
    if (openTextMenu === open) openTextMenu = null;
  };
}

/** Whether a browser would take these keys for itself. */
export function isBrowserKey(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac = isMac()): boolean {
  if (/^F(3|5|7|12)$/.test(e.key)) return true;
  // ⌥← moves by words on a Mac; elsewhere Alt+← is "back".
  if (!mac && e.altKey && !e.ctrlKey) return e.key === "ArrowLeft" || e.key === "ArrowRight";
  // Off a Mac, Ctrl+Alt is how AltGr arrives: those keys are typing a letter.
  if (mac ? !e.metaKey : !e.ctrlKey || e.altKey) return false;
  const letter = e.code.startsWith("Key") ? e.code.slice(3) : "";
  if (letter === "") return false;
  // Developer tools: ⌥⌘I, Ctrl+Shift+I and their neighbours.
  if ((e.altKey || e.shiftKey) && "IJCKM".includes(letter)) return true;
  // Reload, print, find, next, view source, save the page, open a file, downloads, bookmark.
  return "RPFGUSOJD".includes(letter);
}

export function installBrowserManners(): void {
  // On `window` and not capturing: whatever the app does with the click or the key has been done.
  window.addEventListener("contextmenu", (event) => {
    if (!event.defaultPrevented) openTextMenu?.(event);
    event.preventDefault();
  });
  window.addEventListener("keydown", (event) => {
    if (isBrowserKey(event)) event.preventDefault();
  });
}
