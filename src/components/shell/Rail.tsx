import { useCallback, useRef, useState, type MouseEvent } from "react";
import { Contrast, Pencil, Plus, Settings, Trash2, UserRound } from "lucide-react";
import { LookMenu } from "./LookMenu";
import { PILL, QUIET, RailTool } from "./RailTool";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { Tooltip } from "../common/Tooltip";
import { newWorkspace } from "../../lib/appActions";
import { monograms } from "../../lib/monogram";
import { isMac } from "../../lib/platform";
import { setDragCursor, DRAG_THRESHOLD } from "../../lib/pointerDrag";
import { useShortcutHint } from "../../lib/useShortcutHint";
import { confirmAction } from "../../state/confirmStore";
import { translate, useT } from "../../state/languageStore";
import { COLORS, useProfileStore } from "../../state/profileStore";
import { ask, askName } from "../../state/promptStore";
import { pushErrorToast, pushWarningToast } from "../../state/toastStore";
import { useUiStore } from "../../state/uiStore";
import type { Workspace } from "../../types/domain";

const TILE = "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[13px] font-semibold transition-colors duration-100";

async function identityOf(workspace: Workspace, anchor: Element): Promise<void> {
  const answer = await ask({
    anchor, title: translate("workspace.identityTitle", { name: workspace.name }), confirmLabel: translate("common.save"),
    fields: [
      { id: "name", label: translate("identity.name"), initial: workspace.identityName ?? "", optional: true },
      { id: "email", label: translate("identity.email"), initial: workspace.identityEmail ?? "", optional: true },
    ],
  });
  if (!answer) return;
  const failed = await useProfileStore.getState().updateWorkspace({ ...workspace, identityName: answer.values.name || null, identityEmail: answer.values.email || null });
  if (failed.length) pushWarningToast(translate("workspace.identityFailed", { paths: failed.join(", ") }));
}

function menuOf(one: Workspace, tile: Element): MenuItem[] {
  const t = translate;
  const { updateWorkspace, deleteWorkspace, workspaces } = useProfileStore.getState();
  const rename = async () => {
    const name = await askName(t("workspace.name"), { anchor: tile, initial: one.name, confirmLabel: t("common.rename") });
    if (name && name !== one.name) await updateWorkspace({ ...one, name });
  };
  const remove = async () => {
    if (await confirmAction(t("workspace.deleteAsk", { name: one.name }), t("workspace.delete"))) await deleteWorkspace(one.id);
  };
  const go = (what: () => Promise<unknown>) => () => void what().catch(pushErrorToast);
  return [
    { label: t("common.rename"), icon: Pencil, onClick: go(rename) },
    { label: t("workspace.identity"), icon: UserRound, onClick: go(() => identityOf(one, tile)) },
    {
      label: t("common.color"), swatch: one.color ?? undefined, onClick: () => {},
      children: [
        { label: t("common.noColor"), checked: !one.color, onClick: go(() => updateWorkspace({ ...one, color: null })) },
        ...COLORS.map((color): MenuItem => ({ label: color, swatch: color, checked: one.color === color, onClick: go(() => updateWorkspace({ ...one, color })) })),
      ],
    },
    { label: t("workspace.delete"), icon: Trash2, danger: true, separated: true, disabled: workspaces.length < 2, onClick: go(remove) },
  ];
}

/** The workspaces, and the few things that belong to none of them. */
export function Rail() {
  const t = useT();
  const hint = useShortcutHint();
  const { workspaces, activeWorkspaceId, setActiveWorkspace } = useProfileStore();
  const [menu, setMenu] = useState<{ x: number; y: number; of: Workspace; tile: Element } | null>(null);
  const [look, setLook] = useState<DOMRect | null>(null);
  const closeLook = useCallback(() => setLook(null), []);
  const list = useRef<HTMLUListElement>(null);
  const letters = monograms(workspaces.map((one) => one.name));

  const openMenu = (event: MouseEvent<HTMLElement>, of: Workspace) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, of, tile: event.currentTarget });
  };

  /** Dragged up and down, a tile takes the place it is left at. */
  const drag = (event: React.PointerEvent, id: string) => {
    if (event.button !== 0) return;
    const from = event.clientY;
    let moved = false;
    const move = (e: PointerEvent) => {
      if (!moved && Math.abs(e.clientY - from) < DRAG_THRESHOLD) return;
      if (!moved) setDragCursor((moved = true));
      const tiles = [...(list.current?.querySelectorAll<HTMLElement>("li[data-id]") ?? [])];
      const ids = tiles.map((one) => one.dataset.id!).filter((one) => one !== id);
      const at = tiles.filter((one) => one.dataset.id !== id && one.getBoundingClientRect().top + 22 < e.clientY).length;
      ids.splice(at, 0, id);
      if (ids.join() !== tiles.map((one) => one.dataset.id).join()) void useProfileStore.getState().reorder("workspaces", ids).catch(pushErrorToast);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved) setDragCursor(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <nav
      aria-label={t("rail.workspaces")}
      data-tauri-drag-region
      className={`flex w-[76px] shrink-0 flex-col items-center gap-3 pb-2 ${isMac() ? "pt-[52px]" : "pt-3"}`}
    >
      <ul ref={list} data-tauri-drag-region className="flex min-h-0 w-full flex-1 flex-col gap-2 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {workspaces.map((one, at) => {
          const active = one.id === activeWorkspaceId;
          return (
            <li key={one.id} data-id={one.id} className="group relative flex shrink-0 justify-center">
              <span aria-hidden className={`absolute left-0 top-1/2 w-1 -translate-y-1/2 rounded-r-full bg-[var(--cf-text)] transition-[height] duration-100 ${active ? "h-6" : "h-0 group-hover:h-2"}`} />
              <Tooltip label={one.name} rail>
                <button
                  type="button"
                  data-workspace={one.id}
                  aria-label={one.name}
                  aria-current={active || undefined}
                  onPointerDown={(event) => drag(event, one.id)}
                  onClick={() => {
                    setActiveWorkspace(one.id);
                    useUiStore.getState().setPage(null);
                  }}
                  onContextMenu={(event) => openMenu(event, one)}
                  className={`${TILE} relative ${active ? "bg-[var(--cf-accent-fill)] text-[var(--cf-on-accent)]" : "bg-[var(--cf-frame-hover)] text-[var(--cf-text)] hover:bg-[color-mix(in_oklab,var(--cf-text)_18%,transparent)]"}`}
                >
                  {letters[at]}
                  {one.color && <span aria-hidden className="absolute bottom-1 h-[3px] w-4 rounded-full" style={{ background: one.color }} />}
                </button>
              </Tooltip>
            </li>
          );
        })}
        <li className="flex shrink-0 justify-center">
          <Tooltip label={t("workspace.new")} rail>
            <button
              type="button"
              data-workspace="new"
              aria-label={t("workspace.new")}
              onClick={() => void newWorkspace()}
              className={`${TILE} border border-dashed border-[var(--cf-border-strong)] ${QUIET}`}
            >
              <Plus size={18} strokeWidth={1.75} />
            </button>
          </Tooltip>
        </li>
      </ul>

      <div className="flex shrink-0 flex-col items-center gap-1">
        <Tooltip label={t("app.look.title")} rail disabled={look !== null}>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={look !== null}
            aria-label={t("app.look.title")}
            onClick={(event) => setLook(look ? null : event.currentTarget.getBoundingClientRect())}
            className={`${PILL} ${QUIET}`}
          >
            <Contrast size={18} strokeWidth={1.75} />
          </button>
        </Tooltip>
        <RailTool icon={Settings} label={t("settings.title")} title={hint("app.settings", t("settings.title"))} onClick={() => useUiStore.getState().openSettings()} />
      </div>
      {look && <LookMenu anchor={look} onClose={closeLook} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} heading={menu.of.name} items={menuOf(menu.of, menu.tile)} onClose={() => setMenu(null)} />}
    </nav>
  );
}
