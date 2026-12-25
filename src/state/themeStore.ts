import { create } from "zustand";
import { accentColors, applyAccent, parseAccent, type Accent } from "../lib/accent";
import { DARK, LIGHT } from "../lib/themes";
import { getSetting, setSetting } from "./profileStore";

export type ThemePreference = "light" | "dark" | "system";

const KEY = "theme";
const ACCENT_KEY = "accent";

interface ThemeState {
  preference: ThemePreference;
  resolved: "light" | "dark";
  accent: Accent;
  init: () => void;
  setPreference: (preference: ThemePreference) => Promise<void>;
  setAccent: (accent: Accent) => Promise<void>;
}

const systemDark = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;

/** Paints the page as asked, and says what it came to. */
function paint(preference: ThemePreference, accent: Accent) {
  const resolved = preference === "system" ? (systemDark() ? "dark" : "light") : preference;
  const ground = resolved === "dark" ? DARK : LIGHT;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = resolved;
    applyAccent(accent, ground);
  }
  return { preference, resolved, accent } as const;
}

/** An accent's fill and the ink on it, over the ground in force. */
export const accentSwatch = (accent: Accent, resolved: "light" | "dark") => accentColors(accent, resolved === "dark" ? DARK : LIGHT);

export const useThemeStore = create<ThemeState>((set, get) => ({
  ...paint("system", "neutral"),
  init: () => {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => set(paint(get().preference, get().accent)));
    const [stored, accent] = [getSetting(KEY), getSetting(ACCENT_KEY)];
    set(paint(stored === "light" || stored === "dark" ? stored : "system", parseAccent(accent)));
  },
  setPreference: async (preference) => {
    set(paint(preference, get().accent));
    await setSetting(KEY, preference);
  },
  setAccent: async (accent) => {
    set(paint(get().preference, accent));
    await setSetting(ACCENT_KEY, accent);
  },
}));
