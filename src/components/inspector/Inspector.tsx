import { CommitPane, StashPane } from "./CommitPane";
import { ComparePane } from "./ComparePane";
import { Working } from "./Working";
import { useT } from "../../state/languageStore";
import { useRepo } from "../../state/useRepo";

/** What is chosen, in full. */
export function Inspector() {
  const t = useT();
  const selection = useRepo((repo) => repo.selection);
  return (
    <aside aria-label={t("inspector.title")} data-inspector className="flex h-full min-w-0 flex-col bg-[var(--cf-surface)]">
      {selection.kind === "working" && <Working />}
      {selection.kind === "commit" && <CommitPane key={selection.oid} oid={selection.oid} />}
      {selection.kind === "stash" && <StashPane key={selection.oid} oid={selection.oid} />}
      {selection.kind === "compare" && <ComparePane from={selection.from} to={selection.to} mergeBase={selection.mergeBase} />}
    </aside>
  );
}
