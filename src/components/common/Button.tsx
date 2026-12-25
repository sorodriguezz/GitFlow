import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

/**
 * The one button recipe: every button the app draws is one of these, or an icon button
 * (`iconButtonClass`). The text on a filled one is `--cf-on-accent` or `--cf-on-danger`, never
 * white: the accent is the user's, and those are computed to read on it.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";
export type ButtonSize = "sm" | "md" | "lg";

// `cf-press`: the press feedback the full motion level gives every button built here — see
// "Motion levels" in `index.css`. Inert at the other levels.
const BASE =
  "cf-press inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-[background-color,color,box-shadow] duration-100 disabled:pointer-events-none disabled:opacity-45";

const SIZES: Record<ButtonSize, string> = {
  sm: "h-6 px-2 text-[12px]",
  md: "h-7 px-3 text-[12.5px]",
  lg: "h-8 px-3.5 text-[13px]",
};

// A filled one keeps its colour when it has the focus: it is the one to be seen.
const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--cf-accent-fill)] font-semibold text-[var(--cf-on-accent)] hover:bg-[color-mix(in_oklab,var(--cf-accent-fill)_84%,var(--cf-surface))] focus-visible:!bg-[color-mix(in_oklab,var(--cf-accent-fill)_84%,var(--cf-surface))] focus-visible:!text-[var(--cf-on-accent)]",
  secondary:
    "bg-[var(--cf-control)] text-[var(--cf-text)] shadow-[inset_0_0_0_1px_var(--cf-border-strong)] hover:bg-[color-mix(in_oklab,var(--cf-text)_4%,var(--cf-control))]",
  ghost: "text-[var(--cf-text-muted)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]",
  danger:
    "bg-[var(--cf-danger-fill)] font-semibold text-[var(--cf-on-danger)] hover:bg-[color-mix(in_oklab,var(--cf-danger-fill)_86%,var(--cf-text))] focus-visible:!bg-[color-mix(in_oklab,var(--cf-danger-fill)_86%,var(--cf-text))] focus-visible:!text-[var(--cf-on-danger)]",
  "danger-ghost":
    "text-[var(--cf-danger)] hover:bg-[color-mix(in_oklab,var(--cf-danger)_10%,transparent)]",
};

export function buttonClass({
  variant = "secondary",
  size = "md",
  className = "",
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return `${BASE} ${SIZES[size]} ${VARIANTS[variant]} ${className}`;
}

export type IconButtonSize = "xs" | "sm" | "md";

const ICON_SIZES: Record<IconButtonSize, string> = {
  xs: "h-[22px] w-[22px]",
  sm: "h-[26px] w-[26px]",
  md: "h-7 w-7",
};

/**
 * A square, icon-only button. 22px is the floor: rows used to carry 13–16px targets that had to be
 * aimed at. `active` is for toggles (a panel that is open, a filter that is on) and pairs with
 * `aria-pressed` at the call site.
 */
export function iconButtonClass({
  size = "sm",
  active = false,
  className = "",
}: { size?: IconButtonSize; active?: boolean; className?: string } = {}): string {
  return `cf-press inline-flex shrink-0 items-center justify-center rounded-md transition-colors duration-100 disabled:pointer-events-none disabled:opacity-40 ${
    ICON_SIZES[size]
  } ${
    active
      ? "bg-[var(--cf-accent-soft)] text-[var(--cf-accent)]"
      : "text-[var(--cf-text-muted)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]"
  } ${className}`;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", className = "", type = "button", ...rest },
  ref,
) {
  return <button ref={ref} type={type} className={buttonClass({ variant, size, className })} {...rest} />;
});

/** A key cap, for the chords shown in menus, tooltips and the palette. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="cf-kbd">{children}</kbd>;
}
