import { useMemo, useState, type ReactNode } from "react";
import { BadgeCheck, CircleHelp, CloudCheck, Ellipsis, ShieldAlert, Archive } from "lucide-react";
import { buttonClass, iconButtonClass } from "../common/Button";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { Segmented } from "../common/Segmented";
import { Spinner } from "../common/Spinner";
import { Counts, FilesHead, PaneHead, TreeToggle } from "./parts";
import { FileList } from "./FileList";
import { CopyButton } from "../common/CopyButton";
import { fieldClass } from "../common/recipes";
import { fileMenu, treeFileMenu } from "../../lib/fileMenus";
import type { FileItem } from "../../lib/fileTree";
import { commitMenu, stashMenu } from "../../lib/menus";
import * as git from "../../lib/tauri/commands";
import { authorDate, fullDate } from "../../lib/time";
import { useLoaded } from "../../lib/useLoaded";
import { bringStash, deepen, MORE } from "../../state/actions";
import { openDiff, sourceKey, useChanges } from "../../state/changes";
import { useLanguageStore, useT } from "../../state/languageStore";
import { loadedCommit, patch, repoState, reveal } from "../../state/repoStore";
import { errorText } from "../../state/toastStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import type { CommitInfo, DiffSource } from "../../types/domain";

/** The files of something that is already written, and which of them is open in the middle. */
export function Files({ source, title, toggle }: { source: DiffSource; title?: string; toggle?: ReactNode }) {
  const t = useT();
  const path = usePath();
  const centre = useRepo((repo) => repo.centre);
  const { data, error, loading } = useChanges(path, source, 0);
  const shown = centre.kind === "diff" && sourceKey(centre.source) === sourceKey(source) ? centre.path : null;
  return (
    <>
      <FilesHead title={title ?? (data ? t("files.changed", { n: data.files.length }) : t("files.title"))}>
        {loading && <Spinner size={12} />}
        {data && <Counts additions={data.additions} deletions={data.deletions} />}
        <TreeToggle />
        {toggle}
      </FilesHead>
      {error ? <p role="alert" className="px-3 text-[12px] text-[var(--cf-danger)]">{errorText(error)}</p> : (
        <FileList
          files={data?.files ?? []}
          label={t("files.title")}
          shown={shown}
          onOpen={(file) => openDiff(path, source, file)}
          menu={(files) => fileMenu(path, files, source, { x: window.innerWidth / 2, y: 200 }, t)}
        />
      )}
    </>
  );
}

function Signed({ oid }: { oid: string }) {
  const t = useT();
  const path = usePath();
  const { data, error } = useLoaded(`signature ${path} ${oid}`, "", () => git.verifySignature(path, oid));
  const status = data?.status ?? (error ? "error" : null);
  const Icon = status === "good" ? BadgeCheck : status === "bad" || status === "revoked" ? ShieldAlert : CircleHelp;
  const color = status === "good" ? "var(--cf-success)" : status === "bad" || status === "revoked" ? "var(--cf-danger)" : "var(--cf-text-muted)";
  return (
    <p className="flex items-start gap-1.5 text-[12px]" style={{ color }}>
      <Icon size={14} className="mt-px shrink-0" />
      <span className="min-w-0 break-words">{status ? t(`signature.${status}` as "signature.good", { signer: data?.signer ?? data?.key ?? "" }) : t("signature.checking")}</span>
    </p>
  );
}

/** Every file there was at a commit, to read any of them as it was. */
function AllFiles({ oid, toggle }: { oid: string; toggle: ReactNode }) {
  const t = useT();
  const path = usePath();
  const centre = useRepo((repo) => repo.centre);
  const [query, setQuery] = useState("");
  const { data, error, loading } = useLoaded(`tree ${path} ${oid}`, "", () => git.listFilesAt(path, oid));
  const files = useMemo(() => (data?.paths ?? []).map((one): FileItem => ({ path: one, oldPath: null, status: "", submodule: false })), [data]);
  const words = query.trim().toLowerCase();
  const found = useMemo(() => (words ? files.filter((one) => one.path.toLowerCase().includes(words)) : files), [files, words]);
  const shown = centre.kind === "then" && centre.rev === oid ? centre.path : null;
  return (
    <>
      <FilesHead title={data ? t("files.changed", { n: found.length }) : t("files.title")}>
        {loading && <Spinner size={12} />}
        {toggle}
      </FilesHead>
      <div className="shrink-0 px-2 pb-1.5">
        <input value={query} aria-label={t("files.filter")} placeholder={t("files.filter")} spellCheck={false} onChange={(event) => setQuery(event.target.value)} className={fieldClass({ size: "sm", className: "w-full" })} />
      </div>
      {error ? <p role="alert" className="px-3 text-[12px] text-[var(--cf-danger)]">{errorText(error)}</p> : data && (
        <FileList key={words ? "found" : "all"} tree={!words} files={found} label={t("files.title")} shown={shown} onOpen={(file) => patch(path, { centre: { kind: "then", path: file.path, rev: oid } })} menu={(chosen) => treeFileMenu(path, chosen, oid, t)} />
      )}
      {data?.cut && <p className="shrink-0 px-3 py-1.5 text-[12px] text-[var(--cf-text-muted)]">{t("files.cut", { n: data.paths.length })}</p>}
    </>
  );
}

/** A commit in full: what it says, who wrote it, where it comes from and what it changes. */
export function CommitPane({ oid }: { oid: string }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const snapshot = useSnapshot();
  const picked = useRepo((repo) => repo.picked);
  const busy = useRepo((repo) => repo.busy);
  const tip = snapshot?.branches.find((one) => one.is_head)?.upstream ?? "";
  const { data: commit, error } = useLoaded(`commit ${path} ${oid}`, `${tip} ${snapshot?.branches.filter((one) => one.is_remote).map((one) => one.target?.slice(0, 8)).join() ?? ""}`, () => git.getCommit(path, oid));
  const [parent, setParent] = useState(1);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  if (!snapshot) return null;
  if (error) return <><PaneHead title={oid.slice(0, 7)} /><p role="alert" className="p-3 text-[12px] text-[var(--cf-danger)]">{errorText(error)}</p></>;
  const body = commit?.message.slice(commit.message.indexOf("\n") < 0 ? commit.message.length : commit.message.indexOf("\n")).trim();
  const merge = (commit?.parents.length ?? 0) > 1;
  const side = merge ? Math.min(parent, commit!.parents.length) : null;
  const same = commit && commit.author.email === commit.committer.email && Math.abs(commit.author.time - commit.committer.time) < 60;
  const toggle = <Segmented size="sm" layoutId="which-files" ariaLabel={t("files.which")} value={all ? "all" : "changes"} onChange={(value) => setAll(value === "all")} options={[{ value: "changes", label: t("files.changes") }, { value: "all", label: t("files.all") }]} />;
  const chosen = (): CommitInfo[] => {
    const state = repoState(path)!;
    const list = picked.length > 1 ? picked.map((one) => loadedCommit(state, one)).filter((one): one is CommitInfo => !!one) : [];
    return list.length > 1 ? list.sort((a, b) => b.timestamp - a.timestamp) : commit ? [commit] : [];
  };
  return (
    <>
      <PaneHead title={picked.length > 1 ? t("commit.many", { n: picked.length }) : t("commit.title")}>
        <CopyButton text={oid} label={t("common.copyHash")} size={12} className="flex h-6 items-center gap-1.5 rounded-md px-1.5 font-mono text-[11.5px] text-[var(--cf-text-muted)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]">
          {oid.slice(0, 7)}
        </CopyButton>
        <button type="button" aria-haspopup="menu" title={t("common.actions")} aria-label={t("common.actions")} disabled={!commit} onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setMenu({ x: box.right, y: box.bottom + 4, items: commitMenu({ path, snapshot, anchor: event.currentTarget, t }, chosen()) });
        }} className={iconButtonClass()}><Ellipsis size={15} /></button>
      </PaneHead>
      <div className="max-h-[46%] shrink-0 select-text space-y-2 overflow-y-auto border-b border-[var(--cf-border)] px-3 py-2.5 text-[12.5px]">
        {picked.length > 2 && <p className="text-[12px] text-[var(--cf-text-muted)]">{t("commit.manyHint")}</p>}
        {commit && (
          <>
            <p className="break-words text-[13px] font-semibold leading-snug">{commit.summary || "—"}</p>
            {body && <p className="whitespace-pre-wrap break-words leading-relaxed">{body}</p>}
            <div className="text-[12px]">
              <p className="break-words"><span className="font-medium">{commit.author.name}</span> <span className="text-[var(--cf-text-muted)]">&lt;{commit.author.email}&gt;</span></p>
              <p title={fullDate(commit.author.time, language)} className="text-[var(--cf-text-muted)]">{authorDate(commit.author.time, commit.author.offset, language)}</p>
              {!same && <p className="text-[var(--cf-text-muted)]">{t("commit.committer", { name: commit.committer.name, when: authorDate(commit.committer.time, commit.committer.offset, language) })}</p>}
            </div>
            <div hidden={commit.shallow} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12px] [&[hidden]]:hidden">
              <span className="text-[var(--cf-text-muted)]">{t("commit.parents", { n: commit.parents.length })}</span>
              {commit.parents.map((one) => (
                <button key={one.oid} type="button" title={one.summary ?? t("commit.parentGone")} disabled={!one.summary} onClick={() => void reveal(path, one.oid)} className="rounded font-mono text-[11.5px] underline decoration-[var(--cf-border-strong)] underline-offset-2 hover:decoration-[var(--cf-text)] disabled:no-underline">
                  {one.shortId}
                </button>
              ))}
              {commit.parents.length === 0 && <span>{t("commit.root")}</span>}
            </div>
            {commit.shallow && (
              <div className="text-[12px]">
                <p className="text-[var(--cf-warning)]">{t("commit.shallow")}</p>
                <div className="-ml-2 flex flex-wrap">
                  {[MORE, 0].map((n) => (
                    <button key={n} type="button" disabled={busy.includes("fetch")} onClick={() => void deepen(path, n)} className={buttonClass({ variant: "ghost", size: "sm" })}>{n ? t("fetch.deepen", { n }) : t("fetch.unshallow")}</button>
                  ))}
                </div>
              </div>
            )}
            {commit.signed && <Signed oid={oid} />}
            {commit.published && <p className="flex items-center gap-1.5 text-[12px] text-[var(--cf-text-muted)]"><CloudCheck size={14} />{t("commit.published")}</p>}
          </>
        )}
      </div>
      {merge && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 pt-2 text-[12px] text-[var(--cf-text-muted)]">
          {t("commit.against")}
          <Segmented size="sm" layoutId="parent" ariaLabel={t("commit.against")} value={String(side)} onChange={(value) => setParent(Number(value))} options={commit!.parents.map((one, i) => ({ value: String(i + 1), label: t("commit.parentN", { n: i + 1, oid: one.shortId }), title: one.summary ?? undefined }))} />
        </div>
      )}
      {all ? <AllFiles key={oid} oid={oid} toggle={toggle} /> : <Files source={{ kind: "commit", oid, parent: side }} toggle={toggle} />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  );
}

export function StashPane({ oid }: { oid: string }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const snapshot = useSnapshot();
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const stash = snapshot?.stashes.find((one) => one.oid === oid);
  if (!snapshot || !stash) return null;
  return (
    <>
      <PaneHead title={<span className="inline-flex items-center gap-1.5"><Archive size={13} />Stash</span>}>
        <button type="button" aria-haspopup="menu" title={t("common.actions")} aria-label={t("common.actions")} onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setMenu({ x: box.right, y: box.bottom + 4, items: stashMenu({ path, snapshot, anchor: event.currentTarget, t }, stash) });
        }} className={iconButtonClass()}><Ellipsis size={15} /></button>
      </PaneHead>
      <div className="shrink-0 space-y-2 border-b border-[var(--cf-border)] px-3 py-2.5 text-[12.5px]">
        <p className="select-text break-words text-[13px] font-semibold leading-snug">{stash.message}</p>
        <p className="text-[12px] text-[var(--cf-text-muted)]">{fullDate(stash.timestamp, language)}</p>
        {stash.base_id && (
          <p className="text-[12px] text-[var(--cf-text-muted)]">
            {t("stash.base")}{" "}
            <button type="button" onClick={() => void reveal(path, stash.base_id!)} className="rounded font-mono text-[11.5px] text-[var(--cf-text)] underline decoration-[var(--cf-border-strong)] underline-offset-2">{stash.base_id.slice(0, 7)}</button>
          </p>
        )}
        <div className="flex gap-1.5">
          <button type="button" className={buttonClass({ variant: "primary", size: "sm" })} disabled={!!snapshot.operation.kind} onClick={() => void bringStash(path, oid, "apply")}>{t("stash.apply")}</button>
          <button type="button" className={buttonClass({ size: "sm" })} disabled={!!snapshot.operation.kind} onClick={() => void bringStash(path, oid, "pop")}>{t("stash.pop")}</button>
        </div>
      </div>
      <Files source={{ kind: "stash", oid }} />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  );
}
