import { Check, Cloud, GitBranch, Lock, Tag, FolderTree } from "lucide-react";
import type { MouseEvent } from "react";
import { Tooltip } from "../common/Tooltip";
import { placeProps, startDrag, wasDrag } from "../../lib/drag";
import type { Place } from "../../lib/offers";
import { useT } from "../../state/languageStore";
import type { CommitInfo, CommitRef, Snapshot } from "../../types/domain";

export interface Label {
  ref: CommitRef;
  place: Place;
  head: boolean;
  /** Its remote branch is at this very commit: one label says both. */
  even: string | null;
  locked: boolean;
  elsewhere: boolean;
  /** What the branch one is on follows. */
  upstream: boolean;
}

const RANK = { branch: 0, tag: 1, remote: 2 };

export function labelsOf(snapshot: Snapshot, commit: CommitInfo): Label[] {
  const names = new Set(commit.refs.filter((one) => one.kind === "remote").map((one) => one.name));
  const told = new Set<string>();
  const follows = snapshot.branches.find((one) => one.is_head)?.upstream;
  const labels = commit.refs.map((ref): Label => {
    const branch = ref.kind === "branch" ? snapshot.branches.find((one) => one.full_ref === ref.full) : undefined;
    const even = branch?.upstream && names.has(branch.upstream) ? branch.upstream : null;
    if (even) told.add(even);
    return {
      ref, even, head: branch?.is_head ?? false, locked: branch?.is_locked ?? false, elsewhere: !!branch?.worktree && !branch.is_head, upstream: ref.kind === "remote" && ref.name === follows,
      place: { kind: ref.kind, name: ref.name, full: ref.full, oid: commit.id },
    };
  });
  return labels
    .filter((one) => one.ref.kind !== "remote" || !told.has(one.ref.name))
    .sort((a, b) => Number(b.head) - Number(a.head) || Number(b.upstream) - Number(a.upstream) || RANK[a.ref.kind] - RANK[b.ref.kind]);
}

const ICON = { branch: GitBranch, remote: Cloud, tag: Tag };

/** The names a commit has. One on its label; the rest, behind a count that opens them. */
export function RefLabels({ path, labels, onMenu, onMore, onOpen }: {
  path: string;
  labels: Label[];
  onMenu: (event: MouseEvent, label: Label) => void;
  onMore: (event: MouseEvent) => void;
  onOpen: (label: Label) => void;
}) {
  const t = useT();
  const [first, ...rest] = labels;
  if (!first) return null;
  const Icon = first.head ? Check : ICON[first.ref.kind];
  return (
    <>
      <Tooltip label={first.ref.name} description={[first.even && t("refs.even", { upstream: first.even }), first.upstream && t("refs.upstream"), first.locked && t("branch.locked"), first.elsewhere && t("branch.elsewhere")].filter(Boolean).join(" · ") || undefined}>
        <span
          {...placeProps(first.place)}
          data-label={first.ref.full}
          onPointerDown={(event) => startDrag(event, path, first.place)}
          onDoubleClick={(event) => {
            event.stopPropagation();
            if (!wasDrag()) onOpen(first);
          }}
          onContextMenu={(event) => onMenu(event, first)}
          className={`flex h-5 min-w-0 cursor-default items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium ${
            first.head
              ? "bg-[var(--cf-accent-fill)] text-[var(--cf-on-accent)]"
              : `${first.upstream ? "shadow-[inset_0_0_0_1.5px_var(--cf-accent)]" : "shadow-[inset_0_0_0_1px_var(--cf-border-strong)]"} ${first.ref.kind === "remote" ? "text-[var(--cf-text-muted)]" : "bg-[var(--cf-surface)]"}`
          }`}
        >
          <Icon size={11} className="shrink-0" />
          <span className="truncate">{first.ref.name}</span>
          {first.even && <Cloud size={11} className="shrink-0 opacity-70" />}
          {first.locked && <Lock size={10} className="shrink-0 opacity-70" />}
          {first.elsewhere && <FolderTree size={10} className="shrink-0 opacity-70" />}
        </span>
      </Tooltip>
      {rest.length > 0 && (
        <Tooltip label={rest.map((one) => one.ref.name).join("\n")}>
          <button type="button" tabIndex={-1} aria-label={t("refs.more", { n: rest.length })} onPointerDown={(event) => event.stopPropagation()} onClick={onMore} className="h-5 shrink-0 rounded-[5px] px-1 text-[11px] font-medium text-[var(--cf-text-muted)] hover:bg-[var(--cf-press)] hover:text-[var(--cf-text)]">
            +{rest.length}
          </button>
        </Tooltip>
      )}
    </>
  );
}
