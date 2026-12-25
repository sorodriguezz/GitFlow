import { describe, expect, it } from "vitest";
import { isBrowserKey } from "./browserManners";

const press = (keys: string, mac: boolean) => {
  const parts = keys.split("+");
  const last = parts.at(-1)!;
  const has = (one: string) => parts.includes(one);
  return isBrowserKey(
    { key: last, code: /^[A-Z]$/.test(last) ? `Key${last}` : last, metaKey: has("Cmd"), ctrlKey: has("Ctrl"), altKey: has("Alt"), shiftKey: has("Shift") },
    mac,
  );
};

describe("keys a browser would take", () => {
  it.each(["F5", "F12", "F3", "Ctrl+R", "Ctrl+Shift+R", "Ctrl+Shift+I", "Ctrl+Shift+J", "Ctrl+P", "Ctrl+F", "Ctrl+U", "Alt+ArrowLeft"])("%s", (keys) =>
    expect(press(keys, false)).toBe(true));
  it.each(["Cmd+R", "Cmd+Alt+I", "Cmd+Alt+J", "Cmd+P", "Cmd+F"])("%s on a Mac", (keys) => expect(press(keys, true)).toBe(true));
});

describe("keys that belong to the text", () => {
  // Ctrl+Alt is AltGr: ś, ó, ć on a Polish keyboard.
  it.each(["Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+A", "Ctrl+Z", "Ctrl+Alt+S", "Ctrl+Alt+O", "Ctrl+Alt+C", "R", "Shift+F", "ArrowLeft"])("%s", (keys) =>
    expect(press(keys, false)).toBe(false));
  it.each(["Cmd+C", "Cmd+V", "Cmd+A", "Alt+ArrowLeft", "Ctrl+F", "Ctrl+D"])("%s on a Mac", (keys) => expect(press(keys, true)).toBe(false));
});
