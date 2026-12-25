import * as git from "./tauri/commands";
import type { MenuAction } from "./tauri/events";
import { applyPatch, askPatch, fetchAll, newBranch, newStash, newTag, pull, push, undo } from "../state/actions";
import { translate } from "../state/languageStore";
import { NARROW, useLayoutStore } from "../state/layoutStore";
import { useProfileStore } from "../state/profileStore";
import { askName, type Anchor } from "../state/promptStore";
import { jumpTo, patch, repoState, search } from "../state/repoStore";
import { useThemeStore } from "../state/themeStore";
import { pushErrorToast } from "../state/toastStore";
import { activePath, useUiStore } from "../state/uiStore";

/** A control by its `data-act`, to ask beside it; the middle of the window when it is not there. */
export function anchorOf(name: string): Anchor {
  const found = document.querySelector(`[data-act="${name}"]`);
  return found && found.getClientRects().length ? found : { x: window.innerWidth / 2 - 160, y: window.innerHeight / 3 };
}

export async function newWorkspace(): Promise<void> {
  const tile = document.querySelector('[data-workspace="new"]');
  tile?.scrollIntoView({ block: "nearest" });
  const name = tile && (await askName(translate("workspace.name"), { anchor: tile, confirmLabel: translate("common.create") }));
  if (name) await useProfileStore.getState().createWorkspace(name).catch(pushErrorToast);
}

export async function openFolder(): Promise<void> {
  const path = await git.pickFolder();
  if (path) await useUiStore.getState().openRepo(path);
}

export async function initFolder(): Promise<void> {
  const path = await git.pickFolder();
  if (!path) return;
  try {
    await useUiStore.getState().openRepo(await git.initRepository(path));
  } catch (error) {
    pushErrorToast(error);
  }
}

export function toggleTheme(): void {
  const { resolved, setPreference } = useThemeStore.getState();
  void setPreference(resolved === "dark" ? "light" : "dark").catch(pushErrorToast);
}

export function toggleRefs(): void {
  const { collapsedPanels, setPanelCollapsed } = useLayoutStore.getState();
  setPanelCollapsed("refs", !collapsedPanels.includes("refs"));
}

export function toggleInspector(): void {
  const { inspector, showInspector } = useUiStore.getState();
  showInspector(window.innerWidth < NARROW ? !inspector : useLayoutStore.getState().collapsedPanels.includes("inspector"));
}

/** Runs it on the repository on show. Without one there is nothing to do it to. */
const here = (what: (path: string) => unknown) => () => {
  const path = activePath();
  return path && repoState(path)?.snapshot ? what(path) : undefined;
};

export const toGraph = (path: string) => patch(path, { centre: { kind: "graph" } });

export const goHead = here((path) => {
  const head = repoState(path)?.graph?.head;
  const oid = repoState(path)?.snapshot?.status.head_oid;
  if (head == null || !oid) return;
  patch(path, { selection: { kind: "commit", oid }, picked: [oid], centre: { kind: "graph" }, search: null });
  jumpTo(path, head + 1);
});

export const goWorking = here((path) => {
  patch(path, { selection: { kind: "working" }, picked: [], centre: { kind: "graph" } });
  jumpTo(path, 0);
  useUiStore.getState().showInspector(true);
});

export const openSearch = here((path) => {
  toGraph(path);
  if (!repoState(path)?.search) void search(path);
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>("[data-graph-search]")?.select());
});

export const writeMessage = here((path) => {
  patch(path, { selection: { kind: "working" } });
  useUiStore.getState().showInspector(true);
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("[data-commit-subject]")?.focus());
});

/** What each item of the application menu does, for whoever else offers it. */
export const APP_ACTIONS: Record<MenuAction, () => unknown> = {
  about: () => useUiStore.getState().openSettings("about"),
  settings: () => useUiStore.getState().openSettings(),
  open: openFolder,
  clone: () => useUiStore.getState().setPage("clone"),
  init: initFolder,
  "new-workspace": newWorkspace,
  "new-window": here((path) => git.openWindow(path)),
  "close-tab": () => {
    const path = activePath();
    if (path) useUiStore.getState().closeTab(path);
  },
  "reopen-tab": () => useUiStore.getState().reopenTab(),
  import: () => useUiStore.getState().setPage("import"),
  commit: writeMessage,
  branch: here((path) => newBranch(path, anchorOf("branch"))),
  // On the commit chosen in the graph; on HEAD when there is none.
  tag: here((path) => {
    const { selection, snapshot } = repoState(path)!;
    const oid = selection.kind === "commit" ? selection.oid : snapshot?.status.head_oid;
    return oid && newTag(path, anchorOf("branch"), { oid, name: oid === snapshot?.status.head_oid ? "HEAD" : oid.slice(0, 7) });
  }),
  tidy: here((path) => patch(path, { centre: { kind: "tidy" } })),
  patch: here((path) => applyPatch(path)),
  "paste-patch": here((path) => askPatch(path, anchorOf("commit"))),
  stash: here((path) => newStash(path, anchorOf("stash"))),
  fetch: here((path) => fetchAll(path)),
  pull: here((path) => pull(path)),
  push: here((path) => push(path)),
  "undo-git": here((path) => undo(path)),
  "redo-git": here((path) => undo(path, true)),
  reflog: here((path) => patch(path, { centre: { kind: "recovery", tab: "moves" } })),
  activity: () => useUiStore.getState().setActivity(!useUiStore.getState().activity),
  palette: () => useUiStore.getState().setPalette(true),
  search: openSearch,
  "go-head": goHead,
  "toggle-sidebar": toggleRefs,
  "toggle-inspector": toggleInspector,
  "toggle-theme": toggleTheme,
};
