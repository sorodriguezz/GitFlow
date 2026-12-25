import { useEffect, useState } from "react";
import { ChevronRight, CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { useToastStore, type Toast } from "../../state/toastStore";
import { Button, iconButtonClass } from "./Button";
import { CopyButton } from "./CopyButton";
import { useT } from "../../state/languageStore";

const LOOK = {
  error: [CircleAlert, "text-[var(--cf-danger)]"],
  warning: [TriangleAlert, "text-[var(--cf-warning)]"],
  success: [CircleCheck, "text-[var(--cf-success)]"],
  info: [Info, "text-[var(--cf-accent)]"],
} as const;

function ToastCard({ toast }: { toast: Toast }) {
  const t = useT();
  const dismiss = useToastStore((s) => s.dismissToast);
  const [held, setHeld] = useState(false);
  const [open, setOpen] = useState(false);
  const lifetime = toast.lifetimeMs ?? (toast.type === "error" ? 9000 : 5000);

  useEffect(() => {
    if (held || open) return;
    const timer = setTimeout(() => dismiss(toast.id), lifetime);
    return () => clearTimeout(timer);
  }, [held, open, lifetime, dismiss, toast.id]);

  const [Icon, tone] = LOOK[toast.type];
  return (
    <div
      role={toast.type === "error" ? "alert" : "status"}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="cf-rise pointer-events-auto w-[380px] max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--cf-border)] bg-[var(--cf-surface-raised)] py-3.5 pl-4 pr-3 text-[13px] leading-[1.5] shadow-[var(--cf-shadow)]"
    >
      <div className="flex items-start gap-3">
        <Icon size={17} className={`mt-px shrink-0 ${tone}`} />
        <p className="max-h-40 min-w-0 flex-1 select-text overflow-y-auto pr-1 whitespace-pre-wrap break-words">{toast.message}</p>
        <button
          type="button"
          aria-label={t("common.close")}
          onClick={() => dismiss(toast.id)}
          className={iconButtonClass({ size: "xs", className: "-mt-px" })}
        >
          <X size={14} />
        </button>
      </div>
      {(toast.detail || toast.action) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-[29px]">
          {toast.action && (
            <Button
              onClick={() => {
                dismiss(toast.id);
                toast.action?.run();
              }}
            >
              {toast.action.label}
            </Button>
          )}
          {toast.detail && (
            <Button variant="ghost" aria-expanded={open} className={toast.action ? "" : "-ml-2 !pl-2"} onClick={() => setOpen((value) => !value)}>
              <ChevronRight size={13} className={open ? "rotate-90" : ""} />
              {t("app.toast.detail")}
            </Button>
          )}
        </div>
      )}
      {toast.detail && open && (
        <div className="relative ml-[29px] mr-1 mt-2 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-surface)]">
          <pre className="max-h-48 select-text overflow-auto whitespace-pre-wrap break-words py-2.5 pl-3 pr-9 font-mono text-[12px] leading-[1.55]">{toast.detail}</pre>
          <CopyButton text={toast.detail} label={t("app.toast.copyDetail")} size={13} className={iconButtonClass({ size: "xs", className: "absolute right-1.5 top-1.5" })} />
        </div>
      )}
    </div>
  );
}

export function ToastContainer() {
  const toasts = useToastStore((s) => s.toasts);
  // Over the refs: away from the buttons of a dialog, a conflict or a commit, which are what comes next.
  return (
    <div className="pointer-events-none fixed bottom-11 left-[86px] z-[80] flex flex-col gap-2.5">
      {toasts.slice(-3).map((toast) => (
        <ToastCard key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
