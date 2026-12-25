import { useEffect, useState } from "react";
import { Archive, ArrowDownToLine, ArrowUpFromLine, ChevronDown, CloudDownload, GitBranch, GitBranchPlus, Lock, PanelLeft, PanelRight, Redo2, Undo2, X, type LucideIcon } from "lucide-react";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { Spinner } from "../common/Spinner";
import { Tooltip } from "../common/Tooltip";
import { iconButtonClass } from "../common/Button";
import { anchorOf, toggleInspector, toggleRefs } from "../../lib/appActions";
import { stashesMenu } from "../../lib/menus";
import * as git from "../../lib/tauri/commands";
import { useShortcutChord } from "../../lib/useShortcutHint";
import type { ShortcutId } from "../../lib/shortcuts";
import { advance, cancel, checkout, choosePull, deepen, fetchAll, MORE, newBranch, newStash, planForce, publish, pull, push, pushTag, undo } from "../../state/actions";
import { useT } from "../../state/languageStore";
import { NARROW, useLayoutStore } from "../../state/layoutStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import { useUiStore } from "../../state/uiStore";
import { useWidth } from "../../lib/useWidth";
import type { PullMode, PushTarget } from "../../types/domain";

const BUTTON = "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] transition-colors duration-100 hover:bg-[var(--cf-hover)] disabled:pointer-events-none disabled:opacity-40";
const NETWORK = ["fetch", "pull", "push", "clone", "submodule"];

function Tool({ act, icon: Icon, label, description, shortcut, count, busy, disabled, wide, onClick }: {
  act: string; icon: LucideIcon; label: string; description?: string; shortcut?: ShortcutId; count?: number; busy?: boolean; disabled?: boolean;
  /** There is room to write what it is. */
  wide: boolean; onClick: () => void;
}) {
  const chord = useShortcutChord();
  return (
    <Tooltip label={label} description={description} trailing={shortcut ? chord(shortcut) : undefined} side="bottom">
      <button type="button" data-act={act} aria-label={count ? `${label} (${count})` : label} disabled={disabled} onClick={onClick} className={BUTTON}>
        {busy ? <Spinner size={15} /> : <Icon size={15} strokeWidth={1.75} className="text-[var(--cf-text-muted)]" />}
        {wide && <span>{label}</span>}
        {!!count && <span className="rounded-full bg-[var(--cf-accent-soft)] px-1.5 text-[11px] font-medium tabular-nums">{count}</span>}
      </button>
    </Tooltip>
  );
}

const More = ({ label, onOpen }: { label: string; onOpen: (box: DOMRect) => void }) => (
  <button type="button" aria-haspopup="menu" aria-label={label} title={label} onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())} className="-ml-1 flex h-7 w-4 shrink-0 items-center justify-center rounded text-[var(--cf-text-faint)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]">
    <ChevronDown size={12} />
  </button>
);

/** Where one is, and what is done most: undo, the network, a branch, a stash. */
export function Toolbar() {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const busy = useRepo((repo) => repo.busy);
  const progress = useRepo((repo) => repo.progress);
  const width = useWidth();
  const refsShut = useLayoutStore((s) => s.collapsedPanels.includes("refs"));
  const inspectorShut = useLayoutStore((s) => s.collapsedPanels.includes("inspector"));
  const over = useUiStore((s) => s.inspector);
  const [menu, setMenu] = useState<{ box: DOMRect; items: MenuItem[]; heading?: string; search?: string } | null>(null);
  const branch = snapshot?.branches.find((one) => one.is_head) ?? null;
  const wide = width >= 1180;
  const working = NETWORK.find((op) => busy.includes(op));
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!working) return setSlow(false);
    // What ends at once needs no way to stop it, and a button that comes and goes is worse than none.
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, [working]);

  if (!snapshot) return <div className="h-10 shrink-0 border-b border-[var(--cf-border)]" />;
  const { status, operation, undo: undoable, redo } = snapshot;
  // A rebase takes HEAD off the branch while it works on it: it is still the branch one is on.
  const rebased = operation.kind === "rebase" ? operation.sides?.theirs.branch : null;
  const here = status.current_branch ?? rebased ?? status.head_oid?.slice(0, 7) ?? "HEAD";
  const dirty = status.staged.length + status.unstaged.length + status.untracked.length > 0;
  const locked = branch?.is_locked;

  const branches = (box: DOMRect) =>
    setMenu({
      box, search: t("branch.find"),
      items: [
        ...snapshot.branches.filter((one) => !one.is_remote).map((one): MenuItem => ({
          label: one.name, icon: one.is_locked ? Lock : GitBranch, checked: one.is_head,
          hint: [one.ahead ? `↑${one.ahead}` : "", one.behind ? `↓${one.behind}` : ""].join(" ").trim() || undefined,
          onClick: () => void checkout(path, one.name),
        })),
      ],
    });

  const pullMenu = (box: DOMRect) => {
    const mode = (value: PullMode) => () => void pull(path, value);
    const keep = (value: PullMode) => () => void pull(path, value, true);
    const modes: [PullMode, string][] = [["merge", t("pull.merge")], ["rebase", t("pull.rebase")], ["ff_only", t("pull.ff")]];
    setMenu({
      box, heading: branch?.upstream ? t("pull.from", { upstream: branch.upstream, branch: branch.name }) : t("push.noUpstream", { branch: here }),
      items: [
        ...modes.map(([value, label]): MenuItem => ({ label, disabled: !branch?.upstream, onClick: mode(value) })),
        { label: t("pull.always"), separated: true, disabled: !branch?.upstream, onClick: () => {}, children: modes.map(([value, label]) => ({ label, onClick: keep(value) })) },
        { label: t("pull.compareHow"), disabled: !branch?.upstream || !(branch.ahead && branch.behind), onClick: () => choosePull(path) },
        ...snapshot.branches.filter((one) => !one.is_remote && !one.is_head && one.behind > 0 && one.ahead === 0).slice(0, 6).map((one, i): MenuItem => ({ label: t("offer.advance", { to: one.name, from: one.upstream ?? "", n: one.behind }), separated: i === 0, onClick: () => void advance(path, one.name) })),
      ],
    });
  };

  const pushMenu = async (box: DOMRect) => {
    let target: PushTarget | null = null;
    if (branch) target = await git.getPushTarget(path, branch.name).catch(() => null);
    setMenu({
      box, heading: target ? `${target.remote} · ${target.url}\n→ ${target.remoteRef}` : t("push.noUpstream", { branch: here }),
      items: [
        { label: branch?.upstream ? t("push.normal", { branch: here }) : t("push.publish", { branch: here }), disabled: !branch, onClick: () => void push(path) },
        { label: t("push.elsewhere"), disabled: !branch || snapshot.remotes.length === 0, onClick: () => void publish(path, here) },
        { label: t("push.allTags"), disabled: snapshot.tags.length === 0 || snapshot.remotes.length === 0, onClick: () => void pushTag(path, null) },
        { label: t("push.replace"), danger: true, separated: true, disabled: !branch?.upstream, onClick: () => void planForce(path) },
      ],
    });
  };

  const fetchMenu = (box: DOMRect) =>
    setMenu({
      box, items: [
        ...snapshot.remotes.map((one): MenuItem => ({ label: t("fetch.of", { remote: one.name }), hint: one.url, onClick: () => void fetchAll(path, one.name) })),
        ...(snapshot.shallow ? [
          { label: t("fetch.deepen", { n: MORE }), separated: true, onClick: () => void deepen(path, MORE) },
          { label: t("fetch.unshallow"), onClick: () => void deepen(path, 0) },
        ] : []),
      ],
    });

  return (
    <div className="relative flex h-10 shrink-0 items-center gap-0.5 border-b border-[var(--cf-border)] px-1.5">
      <button type="button" aria-pressed={!refsShut} aria-label={t("refs.toggle")} title={t("refs.toggle")} onClick={toggleRefs} className={iconButtonClass()}>
        <PanelLeft size={15} />
      </button>
      <button
        type="button"
        data-act="current-branch"
        aria-haspopup="menu"
        aria-label={t("branch.current", { branch: here })}
        onClick={(event) => branches(event.currentTarget.getBoundingClientRect())}
        className={`${BUTTON} max-w-[240px] font-medium`}
      >
        <GitBranch size={15} strokeWidth={1.75} className="shrink-0 text-[var(--cf-text-muted)]" />
        <span className="truncate">{here}</span>
        {(status.is_detached || operation.kind) && <span className="shrink-0 rounded bg-[color-mix(in_oklab,var(--cf-warning)_15%,transparent)] px-1.5 text-[11px] text-[var(--cf-warning)]">{operation.kind ? t(`op.${operation.kind}`) : t("head.detached")}</span>}
        {locked && <Lock size={12} aria-label={t("branch.locked")} className="shrink-0 text-[var(--cf-warning)]" />}
        <ChevronDown size={12} className="shrink-0 text-[var(--cf-text-faint)]" />
      </button>
      <span aria-hidden className="mx-1 h-4 w-px bg-[var(--cf-border)]" />
      <Tool act="undo" wide={false} icon={Undo2} label={t("undo.title")} description={undoable ? `${t(`activity.op.${undoable.op}` as "activity.op.commit")}: ${undoable.message}` : t("undo.nothing")} shortcut="git.undo" disabled={!undoable} onClick={() => void undo(path)} />
      <Tool act="redo" wide={false} icon={Redo2} label={t("undo.redoTitle")} description={redo ? `${t(`activity.op.${redo.op}` as "activity.op.commit")}: ${redo.message}` : t("undo.nothingToRedo")} shortcut="git.redo" disabled={!redo} onClick={() => void undo(path, true)} />
      <span aria-hidden className="mx-1 h-4 w-px bg-[var(--cf-border)]" />
      <Tool act="fetch" wide={wide} icon={CloudDownload} label="Fetch" description={t("fetch.hint")} shortcut="git.fetch" busy={busy.includes("fetch")} disabled={!!working || snapshot.remotes.length === 0} onClick={() => void fetchAll(path)} />
      {(snapshot.remotes.length > 1 || (snapshot.shallow && snapshot.remotes.length > 0)) && <More label={t("fetch.more")} onOpen={fetchMenu} />}
      <Tool act="pull" wide={wide} icon={ArrowDownToLine} label="Pull" description={branch?.upstream ? t("pull.from", { upstream: branch.upstream, branch: here }) : t("push.noUpstream", { branch: here })} shortcut="git.pull" count={branch?.behind} busy={busy.includes("pull")} disabled={!!working || !branch?.upstream} onClick={() => void pull(path)} />
      <More label={t("pull.more")} onOpen={pullMenu} />
      <Tool act="push" wide={wide} icon={ArrowUpFromLine} label="Push" description={branch?.upstream ? t("push.to", { upstream: branch.upstream, branch: here }) : branch ? t("push.publish", { branch: here }) : t("push.detached")} shortcut="git.push" count={branch?.ahead} busy={busy.includes("push")} disabled={!!working || !branch || snapshot.remotes.length === 0} onClick={() => void push(path)} />
      <More label={t("push.more")} onOpen={(box) => void pushMenu(box)} />
      <span aria-hidden className="mx-1 h-4 w-px bg-[var(--cf-border)]" />
      <Tool act="branch" wide={wide} icon={GitBranchPlus} label={t("branch.short")} description={t("branch.newFrom", { from: here })} shortcut="git.branch" disabled={!status.head_oid} onClick={() => void newBranch(path, anchorOf("branch"))} />
      <Tool act="stash" wide={wide} icon={Archive} label="Stash" description={dirty ? t("stash.hint") : t("work.clean")} shortcut="git.stash" disabled={!dirty || !status.head_oid} onClick={() => void newStash(path, anchorOf("stash"))} />
      <More label={t("stash.more")} onOpen={(box) => setMenu({ box, items: stashesMenu({ path, snapshot, anchor: anchorOf("stash"), t }) })} />
      <div className="ml-auto flex min-w-0 items-center gap-1">
        {working && slow && (
          <>
            <span role="status" className="min-w-0 truncate text-[12px] text-[var(--cf-text-muted)]">
              {progress?.phase ?? working}
              {progress?.percent != null && ` ${progress.percent} %`}
            </span>
            <button type="button" onClick={() => cancel(path)} className={`${BUTTON} text-[var(--cf-danger)]`}>
              <X size={14} />
              {t("common.cancel")}
            </button>
          </>
        )}
        <button type="button" aria-pressed={width < NARROW ? over : !inspectorShut} aria-label={t("inspector.toggle")} title={t("inspector.toggle")} onClick={toggleInspector} className={iconButtonClass()}>
          <PanelRight size={15} />
        </button>
      </div>
      {(working || busy.length > 0) && <div aria-hidden className="cf-wire absolute inset-x-0 -bottom-px" />}
      {menu && <ContextMenu x={menu.box.left} y={menu.box.bottom} anchor={{ top: menu.box.top, bottom: menu.box.bottom, left: menu.box.left, right: menu.box.right, align: "start" }} heading={menu.heading} searchPlaceholder={menu.search} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
