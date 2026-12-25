import type { ReactNode } from "react";
import { X } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { ScrollStrip } from "../common/ScrollStrip";
import { useT } from "../../state/languageStore";
import { useUiStore } from "../../state/uiStore";

/** A part of the app that takes the whole body: its name, what can be done with it, and the way back. */
export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  const t = useT();
  return (
    <section aria-label={title} data-page className="flex h-full min-w-0 flex-col overflow-hidden">
      {/* As tall as the head of the panel beside it: the line under both is one. */}
      <header className="flex h-10 shrink-0 items-center gap-3 border-b border-[var(--cf-border)] pl-5 pr-2">
        <h1 className="shrink-0 text-[13px] font-semibold">{title}</h1>
        <p title={subtitle} className="min-w-0 flex-1 truncate text-[12px] text-[var(--cf-text-muted)]">{subtitle}</p>
        {actions && <ScrollStrip row="items-center gap-2">{actions}</ScrollStrip>}
        <button type="button" onClick={() => useUiStore.getState().setPage(null)} title={t("common.close")} aria-label={t("common.close")} className={iconButtonClass()}>
          <X size={15} />
        </button>
      </header>
      {children}
    </section>
  );
}
