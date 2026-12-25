/**
 * The shared class recipes — one per kind of control, so no panel writes its own version of
 * something the rest of the app already draws.
 *
 * Why strings and not components: most of these sit on elements whose structure is the call site's
 * own (a `<button>` with a context menu, a `<div role="tab">` that is also a drop target), and a
 * wrapper component would have to forward all of that. A class string composes with whatever the
 * element already is.
 *
 * Text sizes stay on the app's scale — 10.5 · 11 · 12 (text) · 12.5 (rows, tabs) · 13 (titles), with 15 and 17 for the
 * few headings that stand alone. 10.5px
 * is the floor.
 *
 * Each recipe answers one level of the "what depends on what" question — the reason there is only
 * one of each:
 * - **document tab** (`docTabClass`): the open requests and settings pages.
 * - **underline tab** (`underlineTabClass` + `ActiveUnderline`): the sections of one document.
 * - **segmented** (`Segmented` / `segTrackClass` + `segItemClass`): two to four peer choices that
 *   change how the same thing is shown.
 */

export type ChipTone = "neutral" | "accent" | "ok" | "warn" | "bad" | "info";

const CHIP_TONES: Record<ChipTone, string> = {
  neutral: "bg-[var(--cf-hover)] text-[var(--cf-text-muted)] shadow-[inset_0_0_0_1px_var(--cf-border)]",
  accent:
    "bg-[var(--cf-accent-soft)] text-[var(--cf-accent)] shadow-[inset_0_0_0_1px_var(--cf-accent-line)]",
  ok: "bg-[color-mix(in_oklab,var(--cf-success)_14%,transparent)] text-[var(--cf-success)]",
  warn: "bg-[color-mix(in_oklab,var(--cf-warning)_15%,transparent)] text-[var(--cf-warning)]",
  bad: "bg-[color-mix(in_oklab,var(--cf-danger)_13%,transparent)] text-[var(--cf-danger)]",
  info: "bg-[color-mix(in_oklab,var(--cf-blue)_14%,transparent)] text-[var(--cf-blue)]",
};

export function chipClass(tone: ChipTone = "neutral", className = ""): string {
  return `inline-flex h-5 shrink-0 items-center gap-[5px] whitespace-nowrap rounded-[5px] px-[7px] text-[11px] font-medium ${CHIP_TONES[tone]} ${className}`;
}

/**
 * A text field: 28px, the field fill and a hairline. `sm` is the 26px strip size for fields that share
 * a toolbar with 26px icon buttons; `lg`, 32px, is a search with a row of its own.
 */
export function fieldClass({ size = "md", className = "" }: { size?: "sm" | "md" | "lg"; className?: string } = {}): string {
  return `${
    { sm: "h-[26px] rounded-md text-[12px]", md: "h-7 rounded-md text-[12.5px]", lg: "h-8 rounded-lg text-[13px]" }[size]
  } min-w-0 border border-[var(--cf-field-border)] bg-[var(--cf-field)] px-2.5 text-[var(--cf-text)] outline-none transition-[border-color,box-shadow] duration-100 placeholder:text-[var(--cf-text-faint)] disabled:opacity-50 ${className}`;
}

/**
 * The open things of a surface. The one on show is a pill tinted with the accent; the others are only
 * their words until the pointer is on them.
 */
export const docStripClass =
  "flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--cf-border)] px-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

export function docTabClass(active: boolean, className = ""): string {
  return `group/doctab relative flex h-7 min-w-0 max-w-[200px] shrink-0 items-center gap-2 rounded-lg pl-3 pr-1.5 text-[12.5px] transition-colors duration-100 ${
    active
      ? "bg-[var(--cf-tab)] font-medium text-[var(--cf-text)]"
      : "text-[var(--cf-text-muted)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]"
  } ${className}`;
}

/**
 * Underlined section tabs: 36px strip, 12.5px medium labels 16px apart, the active one in full text
 * with a 2px accent rule (`ActiveUnderline`, so it slides between tabs) sitting on the hairline. This is
 * the frame; the tabs go in a `ScrollStrip` inside it, so that only they fade and not the hairline.
 */
export const underlineStripClass =
  "flex h-9 shrink-0 items-stretch border-b border-[var(--cf-border)] px-3.5";

export function underlineTabClass(active: boolean, className = ""): string {
  return `relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium transition-colors duration-100 ${
    active ? "text-[var(--cf-text)]" : "text-[var(--cf-text-muted)] hover:text-[var(--cf-text)]"
  } ${className}`;
}

/** The count that rides on an underline tab ("Headers 3"). */
export const tabCountClass =
  "rounded-full bg-[var(--cf-hover)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--cf-text-muted)]";

/**
 * The segmented control's track and items, for call sites that need their own markup. When the
 * options are plain, use the `Segmented` component instead — it also slides the thumb.
 *
 * `full` stretches the control across its row, and the items share it in proportion to their words
 * (`flex-auto`), not in equal parts: equal thirds cut "Colecciones" off at an explorer's default
 * width while "Entornos" had room to spare. Squeezed below that, a label ends in an ellipsis rather
 * than being clipped.
 */
export function segTrackClass({ full = false, className = "" }: { full?: boolean; className?: string } = {}): string {
  return `${full ? "flex" : "inline-flex"} shrink-0 gap-0.5 rounded-lg bg-[var(--cf-hover)] p-0.5 shadow-[inset_0_0_0_1px_var(--cf-border)] ${className}`;
}

export function segItemClass(
  active: boolean,
  { size = "md", full = false, className = "" }: { size?: "sm" | "md"; full?: boolean; className?: string } = {},
): string {
  return `relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors duration-100 ${
    size === "sm" ? "h-[22px] px-2 text-[11px]" : "h-6 px-2.5 text-[12px]"
  } ${full ? "min-w-0 flex-auto" : ""} ${active ? "text-[var(--cf-text)]" : "text-[var(--cf-text-muted)] hover:text-[var(--cf-text)]"} ${className}`;
}

/**
 * A list row for every explorer and picker. Selected
 * rows take the accent tint; hover is the neutral tint.
 */
export function rowClass(selected: boolean, className = ""): string {
  return `relative flex w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors duration-100 ${
    selected ? "bg-[var(--cf-accent-soft)] text-[var(--cf-text)]" : "text-[var(--cf-text)] hover:bg-[var(--cf-hover)]"
  } ${className}`;
}

/** The small heading over a group of rows. */
export const sectionLabelClass =
  "flex items-center gap-1.5 px-1.5 pb-1.5 pt-3 text-[12px] font-semibold text-[var(--cf-text-faint)]";

/**
 * The anatomy of a view: an explorer on the window itself, the sheet beside it, and sometimes an
 * inspector on the right.
 */
export const explorerClass =
  "flex min-h-0 shrink-0 flex-col";
/** A surface's toolbar: 40px, a hairline under it. */
export const toolbarClass =
  "flex h-10 shrink-0 items-center gap-2 border-b border-[var(--cf-border)] pl-4 pr-3 min-w-0";

/** A popover or menu panel that is not the shared `ContextMenu`. */
export const popoverClass =
  "rounded-lg border border-[var(--cf-border)] bg-[var(--cf-surface-raised)] p-[5px] shadow-[var(--cf-shadow)]";

/** A row inside such a popover. */
export function menuItemClass(active = false, className = ""): string {
  return `flex h-7 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[12.5px] text-[var(--cf-text)] transition-colors duration-100 disabled:pointer-events-none disabled:opacity-45 ${
    active ? "bg-[var(--cf-hover)]" : "hover:bg-[var(--cf-hover)]"
  } ${className}`;
}
