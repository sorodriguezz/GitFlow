import { Check, Monitor, Moon, Pipette, Sun } from "lucide-react";
import { ACCENTS, parseAccent, type Accent } from "../../lib/accent";
import { useT } from "../../state/languageStore";
import { accentSwatch, useThemeStore, type ThemePreference } from "../../state/themeStore";
import { errorText, pushErrorToast } from "../../state/toastStore";
import { Segmented } from "./Segmented";

const complain = (e: unknown) => pushErrorToast(errorText(e));

/** Light, dark or the system's. */
export function ModePicker({ layoutId }: { layoutId: string }) {
  const t = useT();
  const { preference, setPreference } = useThemeStore();
  return (
    <Segmented<ThemePreference>
      layoutId={layoutId}
      ariaLabel={t("app.general.theme")}
      value={preference}
      onChange={(next) => void setPreference(next).catch(complain)}
      options={[
        { value: "light", icon: Sun, label: t("app.theme.light") },
        { value: "dark", icon: Moon, label: t("app.theme.dark") },
        { value: "system", icon: Monitor, label: t("app.theme.system") },
      ]}
    />
  );
}

const ring = (current: boolean) =>
  current
    ? "shadow-[0_0_0_2px_var(--cf-surface),0_0_0_3.5px_var(--cf-text)]"
    : "hover:shadow-[0_0_0_2px_var(--cf-surface),0_0_0_3.5px_var(--cf-border-strong)]";

/** The accents on offer, and any other colour. Applied on the press, to the whole app. */
export function AccentPicker() {
  const t = useT();
  const { accent, resolved, setAccent } = useThemeStore();
  const own = !ACCENTS.some((entry) => entry.id === accent);
  const pick = (next: Accent) => void setAccent(next).catch(complain);
  return (
    <div role="radiogroup" aria-label={t("app.look.accent")} className="flex flex-wrap items-center gap-2.5">
      {ACCENTS.map(({ id, name }) => {
        const { fill, onFill } = accentSwatch(id, resolved);
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={accent === id}
            aria-label={t(`app.look.${name}`)}
            title={t(`app.look.${name}`)}
            onClick={() => pick(id)}
            style={{ background: fill, color: onFill }}
            className={`flex h-6 w-6 items-center justify-center rounded-full ${ring(accent === id)}`}
          >
            {accent === id && <Check size={13} strokeWidth={3} aria-hidden />}
          </button>
        );
      })}
      <label
        title={t("app.look.own")}
        style={own ? { background: accent } : undefined}
        className={`relative flex h-6 w-6 items-center justify-center rounded-full ${own ? "" : "border border-[var(--cf-border-strong)]"} ${ring(own)}`}
      >
        {!own && <Pipette size={12} aria-hidden />}
        <input
          type="color"
          aria-label={t("app.look.own")}
          value={own ? accent : "#2f6bff"}
          onChange={(event) => pick(parseAccent(event.target.value))}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}
