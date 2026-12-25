import { Search } from "lucide-react";
import { useShortcutChord } from "../../lib/useShortcutHint";
import { useT } from "../../state/languageStore";
import { useUiStore } from "../../state/uiStore";
import { UpdateButton } from "./UpdateButton";

const OUTLINED =
  "flex h-7 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[12px] shadow-[inset_0_0_0_1px_var(--cf-border-strong)] hover:bg-[var(--cf-hover)]";

/** The strip the window is dragged by, and the way to everything. */
export function TopBar() {
  const t = useT();
  const chord = useShortcutChord()("app.palette");
  return (
    <header
      data-tauri-drag-region
      // As much at the right as the rail takes at the left: the search is in the middle of the window.
      className="mx-1.5 my-1 grid h-9 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 rounded-xl pl-0.5 pr-[78px]"
    >
      <button
        type="button"
        aria-keyshortcuts="Meta+K"
        aria-label={t("palette.title")}
        onClick={() => useUiStore.getState().setPalette(true)}
        className={`${OUTLINED} col-start-2 w-[clamp(240px,28vw,440px)]`}
      >
        <Search size={14} aria-hidden />
        <span className="truncate text-[var(--cf-text-muted)]">{t("palette.short")}</span>
        {chord && <span className="ml-auto text-[var(--cf-text-muted)]">{chord}</span>}
      </button>
      <UpdateButton className="-mr-[72px] justify-self-end" />
    </header>
  );
}
