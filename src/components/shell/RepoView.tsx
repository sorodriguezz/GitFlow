import { useEffect } from "react";
import { FolderX } from "lucide-react";
import { buttonClass } from "../common/Button";
import { CollapsedPanelBar, PanelSeam, useCollapsiblePanel } from "../common/CollapsedPanelBar";
import { EmptyState } from "../common/EmptyState";
import { ErrorBoundary } from "../common/ErrorBoundary";
import { ResizeHandle } from "../common/ResizeHandle";
import { ConflictEditor } from "../centre/ConflictEditor";
import { FileView } from "../centre/FileView";
import { RebasePlan } from "../centre/RebasePlan";
import { LinesPast } from "../centre/LinesPast";
import { Then } from "../centre/Then";
import { Tidy } from "../centre/Tidy";
import { Recovery } from "../centre/Recovery";
import { DiffView } from "../diff/DiffView";
import { Graph } from "../graph/Graph";
import { Inspector } from "../inspector/Inspector";
import { RefsPanel } from "../refs/RefsPanel";
import { OperationBar } from "./OperationBar";
import { StatusBar } from "./StatusBar";
import { Toolbar } from "./Toolbar";
import { toGraph } from "../../lib/appActions";
import { errorText } from "../../state/toastStore";
import { useT } from "../../state/languageStore";
import { NARROW, useLayoutStore } from "../../state/layoutStore";
import { open, repoState, type Centre } from "../../state/repoStore";
import { RepoPath, useRepo } from "../../state/useRepo";
import { useUiStore } from "../../state/uiStore";
import { useWidth } from "../../lib/useWidth";

function Over({ centre }: { centre: Centre }) {
  switch (centre.kind) {
    case "graph":
      return null;
    case "diff":
      return <DiffView source={centre.source} file={centre.path} oldPath={centre.oldPath} />;
    case "rebase":
      return <RebasePlan key={`${centre.base} ${centre.onto}`} base={centre.base} onto={centre.onto} />;
    case "conflict":
      return <ConflictEditor key={centre.path} file={centre.path} />;
    case "file":
      return <FileView file={centre.path} tab={centre.tab} />;
    case "then":
      return <Then key={`${centre.rev} ${centre.path}`} file={centre.path} rev={centre.rev} />;
    case "lines":
      return <LinesPast key={`${centre.rev} ${centre.from} ${centre.to} ${centre.path}`} file={centre.path} rev={centre.rev} from={centre.from} to={centre.to} />;
    case "tidy":
      return <Tidy />;
    case "recovery":
      return <Recovery tab={centre.tab} />;
  }
}

/** Escape goes back one step: from what covers the graph to the graph, with what was chosen still chosen. */
function useBack(path: string) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      const target = event.target as HTMLElement;
      // Out of what is being written first, and only then out of where it was being written.
      if (target.matches?.("textarea, input:not([type=checkbox])")) return target.blur();
      const ui = useUiStore.getState();
      if (repoState(path)?.centre.kind !== "graph") toGraph(path);
      else if (ui.inspector) ui.showInspector(false);
      else return;
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-graph-scroll]")?.focus({ preventScroll: true }));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [path]);
}

function Body() {
  const t = useT();
  const centre = useRepo((repo) => repo.centre);
  const narrow = useWidth() < NARROW;
  const refs = useCollapsiblePanel("refs");
  const inspector = useCollapsiblePanel("inspector");
  const over = useUiStore((s) => s.inspector);
  const { setSize, commitSize } = useLayoutStore.getState();
  const covered = centre.kind !== "graph";
  const room = window.innerWidth - 76;
  return (
    <div className="relative flex min-h-0 flex-1">
      {refs.collapsed ? (
        <CollapsedPanelBar label={t("refs.title")} title={t("refs.toggle")} onExpand={refs.expand} />
      ) : (
        <>
          <div style={{ width: Math.min(refs.width, room * 0.4) }} className="min-w-0 shrink-0"><RefsPanel /></div>
          <PanelSeam fold={refs} axis="x" value={refs.width} min={170} max={Math.max(180, room * 0.4)} onChange={(value) => setSize("refs", value)} onCommit={(value) => commitSize("refs", value)} />
        </>
      )}
      <div className="relative min-w-0 flex-1">
        {/* It stays as it was under what covers it: its place, what is chosen, everything. */}
        <div className="h-full" inert={covered}><Graph /></div>
        {covered && (
          <div data-centre={centre.kind} className="absolute inset-0 z-10 flex min-w-0 flex-col bg-[var(--cf-surface)]">
            <ErrorBoundary key={centre.kind}><Over centre={centre} /></ErrorBoundary>
          </div>
        )}
      </div>
      {!narrow && !inspector.collapsed && (
        <>
          <PanelSeam fold={inspector} invert axis="x" value={inspector.width} min={280} max={Math.max(300, room * 0.5)} onChange={(value) => setSize("inspector", value)} onCommit={(value) => commitSize("inspector", value)} />
          <div style={{ width: Math.min(inspector.width, room * 0.5) }} className="min-w-0 shrink-0"><Inspector /></div>
        </>
      )}
      {narrow && over && (
        <div data-over className="cf-panel-in absolute inset-y-0 right-0 z-20 flex border-l border-[var(--cf-border)] shadow-[var(--cf-shadow-modal)]" style={{ width: Math.min(inspector.width, room * 0.6) }}>
          <ResizeHandle invert axis="x" value={inspector.width} min={280} max={room * 0.6} seamless onChange={(value) => setSize("inspector", value)} onCommit={(value) => commitSize("inspector", value)} />
          <div className="min-w-0 flex-1"><Inspector /></div>
        </div>
      )}
    </div>
  );
}

function Repo() {
  const t = useT();
  const { path, state, error, snapshot } = useRepo((repo) => repo);
  useBack(path);
  if (state === "failed")
    return (
      <EmptyState
        icon={FolderX}
        title={t("open.failed", { path })}
        subtitle={errorText(error)}
        action={<button type="button" className={buttonClass({ className: "mt-3" })} onClick={() => void open(path)}>{t("common.retry")}</button>}
      />
    );
  if (!snapshot) return <p role="status" className="flex h-full items-center justify-center text-[12.5px] text-[var(--cf-text-muted)]">{t("open.reading")}</p>;
  return (
    <div data-repo={path} className="flex h-full min-w-0 flex-col">
      <Toolbar />
      <OperationBar />
      <Body />
      <StatusBar />
    </div>
  );
}

/** A repository, whole: what can be done, its refs, its history, and what is chosen of it. */
export function RepoView({ path }: { path: string }) {
  return (
    <RepoPath.Provider value={path}>
      <Repo />
    </RepoPath.Provider>
  );
}
