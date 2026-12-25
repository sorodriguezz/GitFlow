import type { Language } from "./i18n/texts";

const locale = (language: Language) => (language === "es" ? "es" : "en-GB");
const DAY = 86_400;

/** When it was, as short as it can be said: today by its hour, this year by its day. */
export function shortDate(seconds: number, language: Language, now = Date.now() / 1000): string {
  const date = new Date(seconds * 1000);
  const today = new Date(now * 1000);
  const time = date.toLocaleTimeString(locale(language), { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return time;
  if (now - seconds < 6 * DAY && now > seconds) return `${date.toLocaleDateString(locale(language), { weekday: "short" })} ${time}`;
  const year = date.getFullYear() === today.getFullYear() ? undefined : ("numeric" as const);
  return date.toLocaleDateString(locale(language), { day: "numeric", month: "short", year });
}

export const fullDate = (seconds: number, language: Language): string =>
  new Date(seconds * 1000).toLocaleString(locale(language), { dateStyle: "full", timeStyle: "short" });

/** With the author's own offset: a commit at nine in the morning was at nine where it was written. */
export function authorDate(seconds: number, offset: number, language: Language): string {
  const sign = offset < 0 ? "-" : "+";
  const zone = `${sign}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
  return `${new Date((seconds + offset * 60) * 1000).toLocaleString(locale(language), { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} (${zone})`;
}

export function ago(ms: number, language: Language, now = Date.now()): string {
  const seconds = Math.round((ms - now) / 1000);
  const format = new Intl.RelativeTimeFormat(locale(language), { numeric: "auto" });
  const [unit, size] = ([["day", DAY], ["hour", 3600], ["minute", 60]] as const).find(([, size]) => Math.abs(seconds) >= size) ?? (["second", 1] as const);
  return Math.abs(seconds) < 45 ? format.format(0, "second") : format.format(Math.round(seconds / size), unit);
}
