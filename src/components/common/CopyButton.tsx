import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { writeClipboardText } from "../../lib/clipboard";
import { useT } from "../../state/languageStore";
import { pushErrorToast } from "../../state/toastStore";
import { iconButtonClass } from "./Button";
import { TooltipBubble } from "./Tooltip";

/** Copies, and says that it did where it was pressed: its mark turns into a tick and its label into
 *  «Copied», for as long as it takes to read. */
export function CopyButton({ text, label, size = 14, disabled, className = iconButtonClass(), children }: {
  text: string | (() => string);
  label: string;
  /** Of the mark. */
  size?: number;
  disabled?: boolean;
  className?: string;
  /** Before the mark: what is copied, when it is in sight. */
  children?: ReactNode;
}) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const Mark = copied ? Check : Copy;
  return (
    <>
      <button
        ref={button}
        type="button"
        data-copied={copied ? "" : undefined}
        title={copied ? undefined : label}
        aria-label={copied ? t("common.copied") : label}
        disabled={disabled}
        onClick={() => void writeClipboardText(typeof text === "string" ? text : text()).then(() => button.current && setCopied(button.current.getBoundingClientRect()), pushErrorToast)}
        className={className}
      >
        {children}
        <Mark size={size} strokeWidth={copied ? 2.5 : undefined} className={copied ? "text-[var(--cf-success)]" : undefined} />
      </button>
      <span role="status" className="sr-only">{copied && t("common.copied")}</span>
      {copied && <TooltipBubble anchor={copied} label={t("common.copied")} />}
    </>
  );
}
