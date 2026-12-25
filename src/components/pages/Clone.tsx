import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import { buttonClass } from "../common/Button";
import { Checkbox } from "../common/Checkbox";
import { Select } from "../common/Select";
import { fieldClass } from "../common/recipes";
import { Page } from "../shell/Page";
import { explain, type Explained } from "../../lib/errors";
import * as git from "../../lib/tauri/commands";
import { onGitProgress } from "../../lib/tauri/events";
import { useT } from "../../state/languageStore";
import { pushErrorToast } from "../../state/toastStore";
import { useUiStore } from "../../state/uiStore";
import type { GitProgress } from "../../types/domain";

const nameFrom = (url: string) => url.trim().replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:\\]/).pop() ?? "";

/** Brings a repository from an address, and says how it goes. */
export function Clone() {
  const t = useT();
  const [url, setUrl] = useState("");
  const [dir, setDir] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [recursive, setRecursive] = useState(true);
  const [depth, setDepth] = useState("");
  const [state, setState] = useState<{ dest: string; progress: GitProgress | null } | null>(null);
  const [error, setError] = useState<Explained | null>(null);
  const folder = name ?? nameFrom(url);
  useEffect(() => void git.defaultCloneDir().then(setDir, () => {}), []);
  useEffect(() => {
    if (!state) return;
    const listening = onGitProgress((progress) => progress.repoPath === state.dest && setState((now) => now && { ...now, progress }));
    return () => void listening.then((stop) => stop());
  }, [state?.dest]);

  const go = async () => {
    setError(null);
    try {
      const dest = await git.joinPath(dir, folder);
      setState({ dest, progress: null });
      const path = await git.gitClone(url.trim(), dest, recursive, depth ? Number(depth) : null);
      await useUiStore.getState().openRepo(path);
    } catch (failure) {
      const told = explain(failure);
      if (told.code !== "cancelled") setError(told);
    } finally {
      setState(null);
    }
  };
  const label = "flex flex-col gap-1.5 text-[12.5px] font-medium";
  return (
    <Page title={t("clone.title")}>
      <form
        className="mx-auto flex w-full max-w-[680px] flex-col gap-4 overflow-y-auto px-6 py-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (!state && url.trim() && dir && folder) void go();
        }}
      >
        <label className={label}>
          {t("clone.url")}
          <input autoFocus value={url} disabled={!!state} spellCheck={false} placeholder="https://… · git@…" onChange={(event) => setUrl(event.target.value)} className={fieldClass({ size: "lg", className: "font-mono !text-[12.5px]" })} />
          <span className="text-[12px] font-normal leading-snug text-[var(--cf-text-muted)]">{t("clone.urlHint")}</span>
        </label>
        <label className={label}>
          {t("clone.into")}
          <span className="flex gap-1.5">
            <input value={dir} title={dir} disabled={!!state} spellCheck={false} onChange={(event) => setDir(event.target.value)} className={fieldClass({ size: "lg", className: "flex-1" })} />
            <button type="button" disabled={!!state} className={buttonClass({ size: "lg" })} onClick={() => void git.pickFolder().then((picked) => picked && setDir(picked), pushErrorToast)}><FolderOpen size={14} />{t("common.choose")}</button>
          </span>
        </label>
        <label className={label}>
          {t("clone.name")}
          <input value={folder} disabled={!!state} spellCheck={false} onChange={(event) => setName(event.target.value)} className={fieldClass({ size: "lg" })} />
        </label>
        <div className={label}>
          {t("clone.depth")}
          <Select ariaLabel={t("clone.depth")} disabled={!!state} value={depth} onChange={setDepth} options={[{ value: "", label: t("clone.all") }, ...["1", "100", "1000"].map((value) => ({ value, label: t("clone.last", { n: Number(value) }) }))]} />
          {depth && <span className="text-[12px] font-normal leading-snug text-[var(--cf-text-muted)]">{t("clone.depthHint")}</span>}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[12.5px]">
          <Checkbox checked={recursive} disabled={!!state} onChange={setRecursive} />
          {t("clone.recursive")}
        </label>
        {state && (
          <div role="status" className="space-y-1.5">
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--cf-hover)]">
              <div className={`h-full rounded-full bg-[var(--cf-accent-fill)] ${state.progress?.percent == null ? "cf-wire w-full !bg-transparent" : ""}`} style={{ width: state.progress?.percent == null ? undefined : `${state.progress.percent}%` }} />
            </div>
            <p className="truncate text-[12px] text-[var(--cf-text-muted)]">{state.progress ? `${state.progress.phase ?? state.progress.line} ${state.progress.percent != null ? `${state.progress.percent} %` : ""}` : t("clone.starting")}</p>
          </div>
        )}
        {error && (
          <div role="alert" className="text-[12.5px]">
            <p className="font-medium text-[var(--cf-danger)]">{error.message}</p>
            {error.detail && <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--cf-border)] p-2.5 font-mono text-[11.5px] text-[var(--cf-text-muted)]">{error.detail}</pre>}
          </div>
        )}
        <div className="flex justify-end">
          {state ? <button type="button" className={buttonClass({ size: "lg" })} onClick={() => void git.gitCancel(state.dest).catch(pushErrorToast)}>{t("common.cancel")}</button>
            : <button type="submit" disabled={!url.trim() || !dir || !folder} className={buttonClass({ variant: "primary", size: "lg" })}>{t("clone.go")}</button>}
        </div>
      </form>
    </Page>
  );
}
