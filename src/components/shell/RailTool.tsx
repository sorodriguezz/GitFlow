import type { ComponentType } from "react";
import { Tooltip } from "../common/Tooltip";

export const PILL = "flex h-7 w-11 shrink-0 items-center justify-center rounded-lg transition-colors duration-100";
export const QUIET = "text-[var(--cf-text-muted)] hover:bg-[var(--cf-frame-hover)] hover:text-[var(--cf-text)]";

/** A tool in one of the rails at the window's edges: the icon alone, its name on hover. */
export function RailTool({ icon: Icon, label, title = label, active, dot, side = "right", onClick }: {
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  label: string;
  title?: string;
  active?: boolean;
  /** Something in it waits for the user. */
  dot?: boolean;
  /** Where its name comes out: away from the edge the rail is at. */
  side?: "left" | "right";
  onClick: () => unknown;
}) {
  return (
    <Tooltip label={title} rail side={side}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        onClick={() => onClick()}
        className={`relative ${PILL} ${active ? "bg-[var(--cf-accent-fill)] text-[var(--cf-on-accent)]" : QUIET}`}
      >
        <Icon size={18} strokeWidth={1.75} />
        {dot && <span aria-hidden data-dot className="absolute right-2 top-0.5 h-2 w-2 rounded-full bg-[var(--cf-warning)]" />}
      </button>
    </Tooltip>
  );
}
