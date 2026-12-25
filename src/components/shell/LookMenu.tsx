import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../state/languageStore";
import { AccentPicker, ModePicker } from "../common/LookPicker";

/** The mode and the accent, beside the rail's button. It stays open while they are tried. */
export function LookMenu({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    const press = ({ clientX: x, clientY: y, target }: PointerEvent) => {
      const onButton = x >= anchor.left && x <= anchor.right && y >= anchor.top && y <= anchor.bottom;
      if (!onButton && !panel.current?.contains(target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={t("app.look.title")}
      tabIndex={-1}
      style={{ left: anchor.right + 10, bottom: Math.max(8, window.innerHeight - anchor.bottom) }}
      className="fixed z-[9999] flex w-[370px] flex-col items-start gap-3.5 rounded-xl border border-[var(--cf-border)] bg-[var(--cf-surface-raised)] p-3.5 shadow-[var(--cf-shadow)] outline-none"
    >
      <ModePicker layoutId="look-menu" />
      <AccentPicker />
    </div>,
    document.body,
  );
}
