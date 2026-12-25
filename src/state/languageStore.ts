import { useMemo } from "react";
import { create } from "zustand";
import { setMenuLanguage } from "../lib/tauri/commands";
import { texts, type Language, type TextKey } from "../lib/i18n/texts";
import { getSetting, setSetting } from "./profileStore";

const KEY = "language";

interface LanguageState {
  language: Language;
  init: () => void;
  setLanguage: (language: Language) => Promise<void>;
}

function show(language: Language) {
  if (typeof document !== "undefined") document.documentElement.lang = language;
  void setMenuLanguage(language).catch(() => {});
  return { language };
}

export const useLanguageStore = create<LanguageState>((set) => ({
  // English until another is chosen, whatever the system speaks. The other side assumes the same.
  language: "en",
  init: () => set(show(getSetting(KEY) === "es" ? "es" : "en")),
  setLanguage: async (language) => {
    set(show(language));
    await setSetting(KEY, language);
  },
}));

export type Params = Record<string, string | number>;

/** `{name}` is what goes there. `{n|one|many}` is what is said depending on how many, and may have names in it. */
const HOLE = /\{(\w+)(?:\|((?:[^|{}]|\{\w+\})*)\|((?:[^{}]|\{\w+\})*))?\}/g;

export function render(language: Language, key: TextKey, params: Params = {}): string {
  const fill = (text: string): string =>
    text.replace(HOLE, (whole, name: string, one?: string, many?: string) => {
      if (!(name in params)) return whole;
      if (one === undefined) return typeof params[name] === "number" ? params[name].toLocaleString(language) : params[name];
      return fill(Number(params[name]) === 1 ? one : (many ?? ""));
    });
  return fill(texts[key]?.[language === "en" ? 0 : 1] ?? key);
}

export type Translate = (key: TextKey, params?: Params) => string;

/** The translator, stable for as long as the language is. */
export function useT(): Translate {
  const language = useLanguageStore((s) => s.language);
  return useMemo(() => (key, params) => render(language, key, params), [language]);
}

/** For code that is not a component and still writes text a person reads. Does not subscribe. */
export const translate: Translate = (key, params) => render(useLanguageStore.getState().language, key, params);
