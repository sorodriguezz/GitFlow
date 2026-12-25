import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { iconButtonClass } from "../common/Button";
import { useT } from "../../state/languageStore";
import { patch } from "../../state/repoStore";
import { usePath } from "../../state/useRepo";

/** The head of whatever is over the graph: the way back to it, first. */
export function CentreHead({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  const t = useT();
  const path = usePath();
  return (
    <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-[var(--cf-border)] px-1.5">
      <button type="button" onClick={() => patch(path, { centre: { kind: "graph" } })} title={`${t("diff.back")} (Esc)`} aria-label={t("diff.back")} className={iconButtonClass()}>
        <ArrowLeft size={15} />
      </button>
      <h2 className="min-w-0 shrink truncate text-[13px] font-semibold">{title}</h2>
      <p className="min-w-0 flex-1 truncate text-[12px] text-[var(--cf-text-muted)]">{subtitle}</p>
      {children}
    </header>
  );
}
