import { useEffect, useRef, type ReactNode } from "react";
import { isTopLayer, useFocusTrap } from "../../lib/useFocusTrap";
import { createPortal } from "react-dom";
import { X, type LucideIcon } from "lucide-react";
import { useT } from "../../state/languageStore";
import { buttonClass, iconButtonClass } from "../common/Button";

const DEFAULT_LAYER_CLASS = "z-40";
const RAISED_LAYER_CLASS = "z-[55]";
const OVER_DRAWERS_LAYER_CLASS = "z-[70]";
const DEFAULT_MAX_HEIGHT_CLASS = "max-h-[80vh]";

/**
 * What every dialog wears: backdrop, centred panel, titled header with a close button, scrolling body
 * and an optional footer bar.
 *
 * `busy` locks the exits: a dialog in the middle of something must not be dismissed by a stray click,
 * because the work would carry on with nothing to show it. `dismissOnBackdrop` locks the same exit for
 * one with something typed in it, and `dismissOnEscape` for one that has to be answered.
 *
 * It portals to `document.body`, and it has to: inside a stacking context no `z-index` would lift it over
 * what comes after. The layers are: the app < this (`z-40`) < what is mounted at the root, such as the
 * settings and the palette (`z-50`) < this when `raised`, for one opened from there (`z-[55]`) <
 * `ConfirmModal` (`z-[60]`) < menus (`z-[9999]`).
 */
export function Dialog({
  icon: Icon,
  title,
  subtitle,
  width = "max-w-lg",
  height,
  busy = false,
  dismissOnBackdrop = true,
  dismissOnEscape = true,
  raised = false,
  overDrawers = false,
  autoFocus = true,
  maxHeight = DEFAULT_MAX_HEIGHT_CLASS,
  shortcutScope,
  onClose,
  toolbar,
  footer,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  /** Tailwind max-width class for the panel. */
  width?: string;
  /** Tailwind height class; the panel is capped at 80vh either way. */
  height?: string;
  busy?: boolean;
  /** Whether a click on the backdrop closes the modal. Off for forms holding unsaved input. */
  dismissOnBackdrop?: boolean;
  /** Whether Escape closes the modal. */
  dismissOnEscape?: boolean;
  /** Set when the dialog is opened from *inside* a root overlay — Settings, chiefly — so it lands
   * above it instead of behind it. See the layer ladder above. */
  raised?: boolean;
  overDrawers?: boolean;
  /** Move keyboard focus into the dialog when it opens. Tab still enters it when false. */
  autoFocus?: boolean;
  maxHeight?: string;
  /** `data-shortcut-scope` for the panel: the dialog's own keys, live wherever its focus is. */
  shortcutScope?: string;
  onClose: () => void;
  /** Rendered at the right of the header, before the close button. */
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  /** Whether the press that produced the current click started on the backdrop. */
  const panelRef = useRef<HTMLDivElement>(null);
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    if (busy || !dismissOnEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // `defaultPrevented`: a dialog over this one already answered it (`useDialog` marks it).
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A popover open inside the dialog owns Escape first. Its own handler is a React one on the
      // trigger, which can't stop this native listener, so the dialog has to yield: otherwise
      // dismissing the engine list would take the half-filled form under it with it.
      if (document.querySelector('body > [role="listbox"], [role="menu"]')) return;
      // A dialog opened over this one owns it.
      if (panelRef.current && !isTopLayer(panelRef.current)) return;
      if (overDrawers) e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, overDrawers);
    return () => window.removeEventListener("keydown", onKeyDown, overDrawers);
  }, [busy, dismissOnEscape, onClose, overDrawers]);

  const layerClass = overDrawers ? OVER_DRAWERS_LAYER_CLASS : raised ? RAISED_LAYER_CLASS : DEFAULT_LAYER_CLASS;

  useFocusTrap(panelRef, true, autoFocus);

  return createPortal(
    <div
      className={`fixed inset-0 flex items-center justify-center bg-black/40 p-6 ${layerClass}`}
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (busy || !dismissOnBackdrop) return;
        // Both ends of the click have to be the backdrop itself. A press that starts inside the
        // panel — selecting the text of a field, dragging past the edge — releases outside it and
        // still delivers a click here, on the nearest common ancestor, and that is not "clicked
        // away". The same check is what keeps clicks inside the panel from closing it, so the panel
        // needs no `stopPropagation` of its own.
        if (pressedBackdrop.current && e.target === e.currentTarget) onClose();
      }}
    >
      {/* `min-w-0` is what makes `width` bind. As a flex item the panel's `min-width` would
          otherwise be `auto`, and an automatic minimum size outranks `max-width` — so one long
          unbreakable string inside (a pasted connection URL, a file path) widens the panel past its
          cap, and because the backdrop centers it the overflow is split between both edges: the
          left of the panel ends up off-screen instead of merely scrolling. */}
      <div
        ref={panelRef}
        data-shortcut-scope={shortcutScope}
        // `role`/`aria-modal`/`aria-label` and the focus trap arrive together, because each is half
        // an answer: the roles tell a screen reader that everything behind this is inert, and the
        // trap is what makes that true for the keyboard. Sixty dialogs in this app had neither.
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={autoFocus ? -1 : undefined}
        className={`cf-fade-in flex ${maxHeight} w-full min-w-0 flex-col overflow-hidden rounded-[14px] border border-[var(--cf-border)] bg-[var(--cf-surface)] shadow-[var(--cf-shadow-modal)] ${width} ${height ?? ""}`}
      >
        <div className="flex min-h-[52px] shrink-0 items-center gap-2.5 border-b border-[var(--cf-border)] py-2 pl-4 pr-3">
          <Icon size={15} className="shrink-0 text-[var(--cf-accent)]" />
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold">{title}</h2>
            {subtitle && (
              <p className="truncate text-[11px] text-[var(--cf-text-muted)]">{subtitle}</p>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {toolbar}
            {!busy && (
              <button
                onClick={onClose}
                title={t("common.close")}
                aria-label={t("common.close")}
                className={iconButtonClass({ size: "sm" })}
              >
                <X size={15} />
              </button>
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>

        {footer && (
          <div className="flex shrink-0 items-center gap-2 border-t border-[var(--cf-border)] px-4 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The two button shapes these modals use, so a primary action looks the same in all six. */
export function PrimaryButton({
  onClick,
  disabled,
  danger = false,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={buttonClass({ variant: danger ? "danger" : "primary" })}
    >
      {children}
    </button>
  );
}

export function GhostButton({
  onClick,
  disabled,
  title,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={buttonClass({ variant: "ghost" })}
    >
      {children}
    </button>
  );
}

/** Every text/number input in these modals; keeps the border + focus ring identical. */
export function Field({
  value,
  onChange,
  placeholder,
  type = "text",
  disabled,
  mono = false,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: "text" | "password" | "number";
  disabled?: boolean;
  mono?: boolean;
  className?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`h-7 w-full rounded-md border border-[var(--cf-field-border)] bg-[var(--cf-field)] px-2.5 text-[12.5px] outline-none transition-shadow placeholder:text-[var(--cf-text-faint)] disabled:opacity-50 ${
        mono ? "font-mono" : ""
      } ${className}`}
    />
  );
}

/**
 * Label + control on one row, the density the settings panes use.
 *
 * `wide` roughly doubles the control column, for the fields whose value is a URL, a filesystem
 * path or a key: at the default width those show a dozen characters and a truncation, which is
 * exactly the wrong end of a value you are trying to check.
 */
export function Row({
  label,
  hint,
  wide = false,
  children,
}: {
  label: string;
  hint?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center gap-3 py-1">
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] text-[var(--cf-text)]">{label}</span>
        {hint && <span className="block text-[11px] text-[var(--cf-text-muted)]">{hint}</span>}
      </span>
      <span className={`flex shrink-0 justify-end ${wide ? "w-[360px] max-w-[62%]" : "w-[180px]"}`}>
        {children}
      </span>
    </label>
  );
}
