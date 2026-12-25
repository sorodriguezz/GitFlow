import { FolderTree, List, X } from "lucide-react";
import type { ReactNode } from "react";
import { iconButtonClass } from "../common/Button";
import { useLook } from "../../state/look";
import { useT } from "../../state/languageStore";
import { useUiStore } from "../../state/uiStore";
import { NARROW } from "../../state/layoutStore";
import { useWidth } from "../../lib/useWidth";

/** The name of what is inspected and what can be done with it as a whole. */
export function PaneHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const t = useT();
  const narrow = useWidth() < NARROW;
  return (
    <header className="flex h-9 shrink-0 items-center gap-1 border-b border-[var(--cf-border)] pl-3 pr-1.5">
      <h2 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{title}</h2>
      {children}
      {narrow && (
        <button type="button" aria-label={t("common.close")} title={t("common.close")} onClick={() => useUiStore.getState().showInspector(false)} className={iconButtonClass()}>
          <X size={15} />
        </button>
      )}
    </header>
  );
}

export function FilesHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-1 pl-3 pr-1.5">
      <h3 className="min-w-0 flex-1 truncate text-[12px] font-semibold">{title}</h3>
      {children}
    </div>
  );
}

export function TreeToggle() {
  const t = useT();
  const [look, setLook] = useLook();
  const label = t(look.tree ? "files.list" : "files.tree");
  return (
    <button type="button" title={label} aria-label={label} onClick={() => setLook({ tree: !look.tree })} className={iconButtonClass({ size: "xs" })}>
      {look.tree ? <List size={13} /> : <FolderTree size={13} />}
    </button>
  );
}

/** «+12 −3» */
export const Counts = ({ additions, deletions }: { additions: number; deletions: number }) => (
  <span className="shrink-0 font-mono text-[11px] font-normal">
    <span className="text-[var(--cf-success)]">+{additions}</span> <span className="text-[var(--cf-danger)]">−{deletions}</span>
  </span>
);
