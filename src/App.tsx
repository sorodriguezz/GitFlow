import { lazy, Suspense, useEffect, useState } from "react";
import { ConfirmModal } from "./components/common/ConfirmModal";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { PromptPopover } from "./components/common/PromptPopover";
import { TextMenu } from "./components/common/TextMenu";
import { TitleTooltips } from "./components/common/TitleTooltips";
import { ToastContainer } from "./components/common/Toast";
import { buttonClass } from "./components/common/Button";
import { DragLayer } from "./components/graph/DragLayer";
import { Clone } from "./components/pages/Clone";
import { Home } from "./components/pages/Home";
import { Import } from "./components/pages/Import";
import { ActivityPanel } from "./components/shell/ActivityPanel";
import { CommandPalette } from "./components/shell/CommandPalette";
import { PlanDialog } from "./components/shell/PlanDialog";
import { Rail } from "./components/shell/Rail";
import { RepoView } from "./components/shell/RepoView";
import { TabStrip } from "./components/shell/TabStrip";
import { TopBar } from "./components/shell/TopBar";
import { APP_ACTIONS, goHead, goWorking, toggleInspector, toggleRefs } from "./lib/appActions";
import { onPatchPasted } from "./lib/clipboard";
import { startLive } from "./lib/live";
import { startShortcuts } from "./lib/shortcuts";
import { useShortcutHandlers } from "./lib/shortcutHandlers";
import { onMenuAction } from "./lib/tauri/events";
import { applyPatch } from "./state/actions";
import { useActivityStore } from "./state/activityStore";
import { useLanguageStore, useT } from "./state/languageStore";
import { useLayoutStore } from "./state/layoutStore";
import { useProfileStore } from "./state/profileStore";
import { useRepoStore } from "./state/repoStore";
import { useThemeStore } from "./state/themeStore";
import { errorText, pushErrorToast } from "./state/toastStore";
import { startUpdates } from "./state/updateStore";
import { activePath, useActivePath, useUiStore } from "./state/uiStore";

const SettingsDialog = lazy(() => import("./components/settings/SettingsDialog").then((m) => ({ default: m.SettingsDialog })));

async function boot(): Promise<void> {
  const single = new URLSearchParams(window.location.search).get("repo");
  await useProfileStore.getState().load();
  useLanguageStore.getState().init();
  useThemeStore.getState().init();
  useLayoutStore.getState().init(single ? "repo" : "main");
  void useActivityStore.getState().start().catch(() => {});
  await useUiStore.getState().start(single);
}

let booting: Promise<void> | null = null;
const act = (action: keyof typeof APP_ACTIONS) => () => void Promise.resolve(APP_ACTIONS[action]()).catch(pushErrorToast);

/** The tab beside this one, round the end. */
function turn(by: 1 | -1) {
  const { tabs, activate } = useUiStore.getState();
  const mine = tabs[useProfileStore.getState().activeWorkspaceId ?? ""];
  if (!mine || mine.open.length < 2) return;
  activate(mine.open[(mine.open.indexOf(mine.active ?? "") + by + mine.open.length) % mine.open.length]);
}

function Body() {
  const page = useUiStore((s) => s.page);
  const activity = useUiStore((s) => s.activity);
  const path = useActivePath();
  const known = useRepoStore((s) => !!path && path in s.repos);
  return (
    <div className="flex h-full min-w-0 flex-col">
      <TabStrip />
      <div className="min-h-0 flex-1">
        <ErrorBoundary key={page ?? path ?? "home"}>
          {page === "clone" ? <Clone /> : page === "import" ? <Import /> : page === "home" || !path ? <Home /> : known && <RepoView key={path} path={path} />}
        </ErrorBoundary>
      </div>
      {activity && <ActivityPanel key={path ?? ""} path={page ? null : path} />}
    </div>
  );
}

export function App() {
  const t = useT();
  const [state, setState] = useState<"loading" | "ready" | { failed: string }>("loading");
  const settings = useUiStore((s) => s.settings);
  const palette = useUiStore((s) => s.palette);
  const single = useUiStore((s) => s.single);

  useEffect(() => {
    // Once, however many times the effect runs.
    booting ??= boot();
    booting.then(
      () => setState("ready"),
      (error: unknown) => setState({ failed: errorText(error) }),
    );
    return startShortcuts();
  }, []);

  useEffect(() => {
    if (state !== "ready") return;
    const listening = onMenuAction((action) => act(action)());
    // The menu is answered from now on.
    void listening.then(() => (document.documentElement.dataset.ready = ""));
    const live = startLive();
    const updates = startUpdates(!useUiStore.getState().single);
    const pasted = onPatchPasted((text) => {
      const path = activePath();
      if (path && !useUiStore.getState().page) void applyPatch(path, text);
    });
    return () => {
      live();
      updates();
      pasted();
      void listening.then((stop) => stop());
    };
  }, [state]);

  useShortcutHandlers({
    "app.palette": () => useUiStore.getState().setPalette(!useUiStore.getState().palette),
    "app.open": act("open"),
    "app.closeTab": act("close-tab"),
    "app.reopenTab": act("reopen-tab"),
    "app.nextTab": () => turn(1),
    "app.prevTab": () => turn(-1),
    "app.toggleRefs": toggleRefs,
    "app.toggleInspector": toggleInspector,
    "app.settings": act("settings"),
    "graph.search": act("search"),
    "graph.head": () => void goHead(),
    "graph.working": () => void goWorking(),
    "graph.refs": () => {
      useLayoutStore.getState().setPanelCollapsed("refs", false);
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>("[data-refs-filter]")?.select());
    },
    "git.message": act("commit"),
    "git.fetch": act("fetch"),
    "git.pull": act("pull"),
    "git.push": act("push"),
    "git.branch": act("branch"),
    "git.tag": act("tag"),
    "git.stash": act("stash"),
    "git.undo": act("undo-git"),
    "git.redo": act("redo-git"),
  });

  if (state === "loading") return <p role="status" className="flex h-full items-center justify-center text-[13px] text-[var(--cf-text-muted)]">{t("app.boot.loading")}</p>;
  if (state !== "ready") {
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-[14px] font-medium">{t("app.boot.failed")}</p>
        <pre className="max-w-xl whitespace-pre-wrap text-[12px] text-[var(--cf-text-muted)]">{state.failed}</pre>
        <button type="button" className={buttonClass({ variant: "primary" })} onClick={() => window.location.reload()}>{t("app.crash.reload")}</button>
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <Rail />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main data-single={single ? "" : undefined} className="mb-1.5 mr-1.5 min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-[var(--cf-border)]">
          <Body />
        </main>
      </div>
      {palette && <CommandPalette />}
      <Suspense>{settings && <SettingsDialog section={settings} />}</Suspense>
      <DragLayer />
      <PlanDialog />
      <PromptPopover />
      <ConfirmModal />
      <ToastContainer />
      <TextMenu />
      <TitleTooltips />
    </div>
  );
}
