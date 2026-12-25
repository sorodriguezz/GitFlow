import { createPortal } from "react-dom";
import { ArrowRight, CopyPlus, FastForward, GitCompare, GitMerge, GitPullRequestArrow, Archive, Upload } from "lucide-react";
import { ContextMenu } from "../common/ContextMenu";
import { useDragStore } from "../../lib/drag";
import type { Offer, OfferId } from "../../lib/offers";
import { follow } from "../../state/actions";
import { useT, type Translate } from "../../state/languageStore";
import type { CommitInfo } from "../../types/domain";

const ICONS: Record<OfferId, typeof GitMerge> = {
  rebase: GitPullRequestArrow, merge: GitMerge, advance: FastForward, publish: Upload, "cherry-pick": CopyPlus, "stash-apply": Archive, compare: GitCompare,
};

/** The offers as entries of a menu. One that cannot be done now is there and says why. */
export const offerItems = (path: string, list: Offer[], t: Translate, commits: CommitInfo[] = []) =>
  list.map((offer) => ({
    label: t(offer.text, offer.params),
    icon: ICONS[offer.id],
    note: offer.blocked ? t(offer.blocked.text, offer.blocked.params) : undefined,
    disabled: offer.blocked !== null,
    separated: offer.id === "compare" && list.length > 1,
    onClick: () => void follow(path, offer, commits),
  }));

/** What is held, under the pointer; and once left on something, what can be done with the two. */
export function DragLayer() {
  const t = useT();
  const { held, dropped } = useDragStore();
  return (
    <>
      {held && createPortal(
        <div aria-hidden style={{ left: held.x + 14, top: held.y + 12 }} className="pointer-events-none fixed z-[9999] flex max-w-[420px] items-center gap-1.5 rounded-lg border border-[var(--cf-border)] bg-[var(--cf-surface-raised)] px-2.5 py-1 text-[12px] font-medium shadow-[var(--cf-shadow)]">
          <span className="truncate">{held.from.name}</span>
          {held.to && (
            <>
              <ArrowRight size={13} className="shrink-0 text-[var(--cf-text-muted)]" />
              <span className="truncate">{held.to.name}</span>
            </>
          )}
        </div>,
        document.body,
      )}
      {dropped && (
        <ContextMenu
          x={dropped.x}
          y={dropped.y}
          heading={`${dropped.from.name} → ${dropped.to.name}`}
          items={offerItems(dropped.path, dropped.offers, t, dropped.commits)}
          onClose={() => useDragStore.setState({ dropped: null })}
        />
      )}
    </>
  );
}
