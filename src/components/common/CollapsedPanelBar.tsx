import type { ComponentProps } from "react";
import { ChevronsRight } from "lucide-react";
import { ResizeHandle } from "./ResizeHandle";
import { explorerClass } from "./recipes";
import { LAYOUT_DEFAULTS, useLayoutStore, type LayoutKey } from "../../state/layoutStore";

/** A side panel folded to a bar: the whole of it is one button that unfolds the panel. */
export function CollapsedPanelBar({
  label,
  title,
  onExpand,
}: {
  label: string;
  /** Accessible name of the button. */
  title: string;
  onExpand: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label={title}
      aria-expanded={false}
      className={`${explorerClass} group flex h-full w-[28px] shrink-0 select-none flex-col items-center gap-3 overflow-hidden py-3 text-[var(--cf-text-muted)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]`}
    >
      <ChevronsRight size={14} className="shrink-0 group-hover:text-[var(--cf-accent)]" />
      <span className="text-[12px] font-medium [writing-mode:vertical-rl]">{label}</span>
    </button>
  );
}

/** Folding for a side panel whose width is a `LayoutKey`: whether it is folded, how wide, and the moves. */
export function useCollapsiblePanel(key: LayoutKey) {
  const shut = useLayoutStore((s) => s.collapsedPanels.includes(key));
  const width = useLayoutStore((s) => s.sizes[key]);
  const { setPanelCollapsed, setSize, commitSize } = useLayoutStore.getState();
  return {
    collapsed: shut,
    width,
    /** Dragged 80px past the minimum, it folds. */
    handleProps: { collapseBeyond: 80, onCollapse: () => setPanelCollapsed(key, true) },
    expand: () => {
      if (shut) {
        setSize(key, LAYOUT_DEFAULTS[key]);
        commitSize(key, LAYOUT_DEFAULTS[key]);
      }
      setPanelCollapsed(key, false);
    },
    close: () => setPanelCollapsed(key, true),
  };
}

export type PanelFold = ReturnType<typeof useCollapsiblePanel>;

export function PanelSeam({ fold, ...handle }: { fold: PanelFold } & ComponentProps<typeof ResizeHandle>) {
  return <ResizeHandle {...fold.handleProps} {...handle} />;
}
