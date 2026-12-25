import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  Archive, Box, Check, ChevronDown, ChevronRight, Cloud, Ellipsis, Eye, EyeOff, FolderTree, GitBranch, Lock, Plus, Search, Star, Tag, X, type LucideIcon,
} from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { fieldClass } from "../common/recipes";
import { useWindowed } from "../../lib/useWindowed";
import { placeProps, startDrag, wasDrag } from "../../lib/drag";
import { branchesMenu, branchMenu, placeOf, remoteMenu, seeing, stashesMenu, stashMenu, submoduleMenu, tagMenu, worktreeMenu } from "../../lib/menus";
import { baseName, tidy } from "../../lib/names";
import type { Place } from "../../lib/offers";
import { refRows, type RefRow, type SectionId } from "../../lib/refTree";
import { addRemote, checkout, checkoutRemote, newTag, newWorktree } from "../../state/actions";
import { useT } from "../../state/languageStore";
import { patch, reveal, setPrefs } from "../../state/repoStore";
import { pushErrorToast, pushInfoToast } from "../../state/toastStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import { useUiStore } from "../../state/uiStore";

const HEIGHT = 26;
const ICONS: Record<SectionId, LucideIcon> = { favorites: Star, local: GitBranch, remote: Cloud, tags: Tag, stashes: Archive, worktrees: FolderTree, submodules: Box };

/** Everything with a name in the repository. A click shows where it is; two go there. */
export function RefsPanel() {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const prefs = useRepo((repo) => repo.prefs);
  const selection = useRepo((repo) => repo.selection);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; heading?: string } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => (snapshot ? refRows(snapshot, prefs.folded, prefs.favorites, query) : []), [snapshot, prefs.folded, prefs.favorites, query]);
  const { from, to } = useWindowed(list, rows.length, HEIGHT);
  if (!snapshot) return null;

  const fold = (key: string) => void setPrefs(path, { folded: prefs.folded.includes(key) ? prefs.folded.filter((one) => one !== key) : [...prefs.folded, key] }).catch(pushErrorToast);
  const show = async (rev: string) => {
    if (!(await reveal(path, rev))) pushInfoToast(t("refs.notShown"), { label: t("refs.showAll"), run: () => void setPrefs(path, { hidden: [], solo: [], currentOnly: false }).then(() => reveal(path, rev)).catch(pushErrorToast) });
  };
  const press = (row: RefRow) => {
    setActive(row.key);
    switch (row.kind) {
      case "section": case "folder": return fold(row.key);
      case "branch": return void show(row.branch.full_ref);
      case "tag": return void show(`refs/tags/${row.tag.name}`);
      case "stash": return void show(row.stash.oid).then(() => patch(path, { selection: { kind: "stash", oid: row.stash.oid } }));
      default: return;
    }
  };
  const open = (row: RefRow) => {
    if (row.kind === "branch") void (row.branch.is_remote ? checkoutRemote(path, row.branch.name) : checkout(path, row.branch.name));
    else if (row.kind === "worktree") void useUiStore.getState().openRepo(row.worktree.path);
    else if (row.kind === "submodule") void useUiStore.getState().openRepo(row.submodule.abs_path);
  };
  const itemsOf = (row: RefRow, x: number, y: number): MenuItem[] => {
    const asked = { path, snapshot, anchor: { x, y }, t };
    switch (row.kind) {
      case "branch": return branchMenu(asked, row.branch);
      case "tag": return tagMenu(asked, row.tag);
      case "stash": return stashMenu(asked, row.stash);
      case "worktree": return worktreeMenu(asked, row.worktree);
      case "submodule": return submoduleMenu(asked, row.submodule);
      case "folder": return row.remote ? remoteMenu(asked, row.remote) : seeing(asked, row.full, true);
      case "section": return row.section === "local" ? branchesMenu(asked) : row.section === "stashes" ? stashesMenu(asked) : [];
    }
  };
  const context = (event: MouseEvent, row: RefRow) => {
    event.preventDefault();
    setActive(row.key);
    const items = itemsOf(row, event.clientX, event.clientY);
    if (items.length) setMenu({ x: event.clientX, y: event.clientY, items, heading: "name" in row ? (row.kind === "branch" ? row.branch.name : row.name) : undefined });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const at = rows.findIndex((one) => one.key === active);
    const row = rows[at];
    const to = (next: number) => {
      const there = rows[Math.max(0, Math.min(rows.length - 1, next))];
      if (!there) return;
      setActive(there.key);
      const y = rows.indexOf(there) * HEIGHT;
      const box = list.current!;
      if (y < box.scrollTop) box.scrollTop = y;
      else if (y + HEIGHT > box.scrollTop + box.clientHeight) box.scrollTop = y + HEIGHT - box.clientHeight;
    };
    const folds = row && (row.kind === "section" || row.kind === "folder");
    if (event.key === "ArrowDown") to(at + 1);
    else if (event.key === "ArrowUp") to(at - 1);
    else if (event.key === "Home") to(0);
    else if (event.key === "End") to(rows.length - 1);
    else if (event.key === "ArrowRight" && folds && !row.open) fold(row.key);
    else if (event.key === "ArrowLeft" && folds && row.open) fold(row.key);
    else if (event.key === "ArrowLeft" && row) to(rows.slice(0, at).findLastIndex((one) => one.depth < row.depth));
    else if (event.key === "Enter" && row) press(row);
    else if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) && row) {
      const box = list.current?.querySelector(`[data-key="${CSS.escape(row.key)}"]`)?.getBoundingClientRect();
      if (box) setMenu({ x: box.left + 40, y: box.bottom, items: itemsOf(row, box.right, box.top) });
    } else return;
    event.preventDefault();
  };

  // A branch and a stash start in the toolbar, right above: only what is nowhere else is added here,
  // and what is about all of them is in their menu.
  const add: Partial<Record<SectionId, { label: string; run: (at: Element) => unknown }>> = {
    remote: { label: t("remote.add"), run: (at) => addRemote(path, at) },
    tags: { label: t("tag.newHead"), run: (at) => snapshot.status.head_oid && newTag(path, at, { oid: snapshot.status.head_oid, name: "HEAD" }) },
    worktrees: { label: t("worktree.new"), run: (at) => newWorktree(path, at) },
  };

  const draw = (row: RefRow) => {
    const full = row.kind === "branch" ? row.branch.full_ref : row.kind === "tag" ? `refs/tags/${row.tag.name}` : row.kind === "folder" ? row.full : null;
    const hidden = full !== null && (prefs.solo.length ? !prefs.solo.some((one) => one === full || (one.endsWith("/") && full.startsWith(one))) : prefs.hidden.some((one) => one === full || (one.endsWith("/") && full.startsWith(one))));
    const place: Place | null = row.kind === "branch" && row.branch.target ? placeOf.branch(row.branch) : row.kind === "tag" ? placeOf.tag(row.tag) : row.kind === "stash" ? placeOf.stash(row.stash) : null;
    const shown = row.kind === "stash" && selection.kind === "stash" && selection.oid === row.stash.oid;
    const section = row.kind === "section";
    const Fold = row.kind === "section" || row.kind === "folder" ? (row.open ? ChevronDown : ChevronRight) : null;
    const Icon: LucideIcon | null =
      row.kind === "section" ? null
        : row.kind === "folder" ? (row.remote ? Cloud : null)
        : row.kind === "branch" ? (row.branch.is_head ? Check : row.branch.is_remote ? Cloud : row.branch.worktree ? FolderTree : GitBranch)
        : ICONS[({ tag: "tags", stash: "stashes", worktree: "worktrees", submodule: "submodules" } as const)[row.kind]];
    const label =
      row.kind === "section" ? t(`refs.${row.section}`)
        : row.kind === "stash" ? row.stash.message
        : row.kind === "worktree" ? baseName(row.worktree.path)
        : row.kind === "submodule" ? row.submodule.path
        : row.name;
    const plus = row.kind === "section" ? add[row.section] : undefined;
    const state =
      row.kind === "branch" ? [row.branch.ahead ? `↑${row.branch.ahead}` : "", row.branch.behind ? `↓${row.branch.behind}` : ""].join(" ").trim()
        : row.kind === "worktree" ? (row.worktree.is_current ? t("worktree.here") : (row.worktree.branch ?? ""))
        : row.kind === "submodule" ? (!row.submodule.initialized ? t("submodule.out") : row.submodule.out_of_sync ? t("submodule.moved") : row.submodule.dirty ? t("submodule.dirty") : "")
        : "";
    const title = row.kind === "worktree" ? tidy(row.worktree.path) : row.kind === "branch" ? [row.branch.name, row.branch.upstream && (row.branch.upstream_gone ? t("sync.gone", { upstream: row.branch.upstream }) : `→ ${row.branch.upstream}`)].filter(Boolean).join("\n") : label;
    return (
      <div
        key={row.key}
        role="treeitem"
        id={`ref-${row.key}`}
        data-key={row.key}
        data-active={active === row.key}
        aria-level={row.depth + 1}
        aria-expanded={Fold ? (row as { open: boolean }).open : undefined}
        aria-selected={active === row.key || shown}
        aria-current={(row.kind === "branch" && row.branch.is_head) || undefined}
        title={title}
        {...(place ? placeProps(place) : {})}
        data-row={place ? "" : undefined}
        onPointerDown={(event) => place && startDrag(event, path, place)}
        onClick={() => !wasDrag() && press(row)}
        onDoubleClick={() => !wasDrag() && open(row)}
        onContextMenu={(event) => context(event, row)}
        style={{ height: HEIGHT, paddingLeft: 6 + row.depth * 12 }}
        className={`group/ref mx-1.5 flex cursor-default items-center gap-1.5 rounded-md pr-1 text-[12.5px] ${shown ? "bg-[var(--cf-accent-soft)]" : "hover:bg-[var(--cf-hover)]"} ${section ? "font-semibold" : ""} ${hidden ? "text-[var(--cf-text-faint)]" : ""}`}
      >
        {Fold ? <Fold size={12} className="shrink-0 text-[var(--cf-text-faint)]" /> : <span className="w-0 shrink-0" />}
        {Icon && <Icon size={13} strokeWidth={row.kind === "branch" && row.branch.is_head ? 2.5 : 1.75} className={`shrink-0 ${row.kind === "branch" && row.branch.is_head ? "text-[var(--cf-accent)]" : "text-[var(--cf-text-muted)]"}`} />}
        <span className={`min-w-0 truncate ${row.kind === "branch" && row.branch.is_head ? "font-semibold" : ""} ${hidden ? "line-through decoration-1" : ""}`}>{label}</span>
        {row.kind === "branch" && row.branch.is_locked && <Lock size={11} aria-label={t("branch.locked")} className="shrink-0 text-[var(--cf-text-faint)]" />}
        {(row.kind === "section" || row.kind === "folder") && <span className="shrink-0 text-[11px] font-normal text-[var(--cf-text-faint)]">{row.count}</span>}
        <span className="flex-1" />
        {state && <span className={`shrink-0 truncate text-[11px] tabular-nums text-[var(--cf-text-muted)] ${full ? "group-hover/ref:hidden" : "max-w-[45%]"}`}>{state}</span>}
        {full && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t(hidden ? "refs.show" : "refs.hide")}
            title={t(hidden ? "refs.show" : "refs.hide")}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              const change = prefs.solo.length
                ? { solo: hidden ? [...prefs.solo, full] : prefs.solo.filter((one) => one !== full) }
                : { hidden: hidden ? prefs.hidden.filter((one) => one !== full && !(one.endsWith("/") && full.startsWith(one))) : [...prefs.hidden, full] };
              void setPrefs(path, change).catch(pushErrorToast);
            }}
            className={`${iconButtonClass({ size: "xs" })} ${hidden ? "" : "!hidden group-hover/ref:!inline-flex"}`}
          >
            {hidden ? <EyeOff size={12} /> : <Eye size={12} />}
          </button>
        )}
        {row.kind === "section" && (row.section === "local" || row.section === "stashes") && (
          <button
            type="button"
            aria-haspopup="menu"
            aria-label={`${t("common.actions")}: ${label}`}
            title={t("common.actions")}
            onClick={(event) => {
              event.stopPropagation();
              const box = event.currentTarget.getBoundingClientRect();
              setMenu({ x: box.left, y: box.bottom + 4, items: itemsOf(row, box.left, box.bottom) });
            }}
            className={iconButtonClass({ size: "xs" })}
          >
            <Ellipsis size={13} />
          </button>
        )}
        {plus && (
          <button
            type="button"
            aria-label={plus.label}
            title={plus.label}
            onClick={(event) => {
              event.stopPropagation();
              void plus.run(event.currentTarget);
            }}
            className={iconButtonClass({ size: "xs" })}
          >
            <Plus size={13} />
          </button>
        )}
      </div>
    );
  };

  return (
    <aside aria-label={t("refs.title")} data-refs className="flex h-full min-w-0 flex-col">
      <div className="relative flex h-9 shrink-0 items-center px-1.5">
        <Search size={13} aria-hidden className="absolute left-3.5 text-[var(--cf-text-faint)]" />
        <input
          data-refs-filter
          value={query}
          aria-label={t("refs.filter")}
          placeholder={t("refs.filter")}
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.stopPropagation();
              setQuery("");
            } else if (event.key === "ArrowDown" || event.key === "Enter") {
              event.preventDefault();
              const first = rows.find((one) => one.kind !== "section" && one.kind !== "folder");
              setActive((first ?? rows[0])?.key ?? null);
              list.current?.focus();
            }
          }}
          className={fieldClass({ size: "sm", className: "w-full !pl-7 !pr-7" })}
        />
        {query && (
          <button type="button" aria-label={t("common.clear")} onClick={() => setQuery("")} className={iconButtonClass({ size: "xs", className: "absolute right-2.5" })}>
            <X size={12} />
          </button>
        )}
      </div>
      <div
        ref={list}
        role="tree"
        aria-label={t("refs.title")}
        aria-activedescendant={active ? `ref-${active}` : undefined}
        tabIndex={0}
        data-drag-scroll
        onKeyDown={onKeyDown}
        onFocus={(event) => event.target === event.currentTarget && active === null && setActive(rows[0]?.key ?? null)}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-2"
      >
        <div style={{ height: rows.length * HEIGHT }}>
          <div style={{ transform: `translateY(${from * HEIGHT}px)` }}>{rows.slice(from, to).map(draw)}</div>
        </div>
        {query && rows.length === 0 && <p className="px-4 py-3 text-[12px] text-[var(--cf-text-muted)]">{t("refs.none")}</p>}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} heading={menu.heading} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  );
}
