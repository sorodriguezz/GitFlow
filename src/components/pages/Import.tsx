import { useState } from "react";
import { FileInput, FolderSearch } from "lucide-react";
import { buttonClass } from "../common/Button";
import { Checkbox } from "../common/Checkbox";
import { Page } from "../shell/Page";
import * as git from "../../lib/tauri/commands";
import { tidy } from "../../lib/names";
import { useT } from "../../state/languageStore";
import { useProfileStore } from "../../state/profileStore";
import { pushErrorToast, pushSuccessToast } from "../../state/toastStore";
import { useUiStore } from "../../state/uiStore";
import type { FolderScan, ImportFound } from "../../types/domain";

type Found = { kind: "codeflow"; list: ImportFound[] } | { kind: "folder"; path: string; scan: FolderScan };

/** Several repositories at once: the ones under a folder, or the ones CodeFlow knew. Only their names and
 *  places come; nothing of what CodeFlow trusted, connected to or was identified with. */
export function Import() {
  const t = useT();
  const workspace = useProfileStore((s) => s.activeWorkspaceId) ?? "";
  const [found, setFound] = useState<Found | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const attempt = (what: () => Promise<unknown>) => {
    setBusy(true);
    void what().catch(pushErrorToast).finally(() => setBusy(false));
  };
  const fromCodeflow = () => attempt(async () => {
    const file = await git.pickFile();
    if (!file) return;
    setFound({ kind: "codeflow", list: await git.previewCodeflow(file) });
    setOff(new Set());
  });
  const fromFolder = () => attempt(async () => {
    const path = await git.pickFolder();
    if (!path) return;
    const scan = await git.scanFolder(workspace, path);
    setFound({ kind: "folder", path, scan });
    setOff(new Set(scan.repos.filter((one) => one.duplicate).map((one) => one.path)));
  });
  const flip = (key: string) => setOff((now) => (now.has(key) ? new Set([...now].filter((one) => one !== key)) : new Set([...now, key])));
  const go = () => attempt(async () => {
    let n = 0;
    if (found?.kind === "codeflow") {
      n = await git.importCodeflow(found.list.map((group) => ({ ...group, repos: group.repos.filter((one) => one.state === "new" && !off.has(`${group.workspace}\n${one.path}`)) })).filter((group) => group.repos.length));
    } else if (found) {
      for (const one of found.scan.repos.filter((repo) => !off.has(repo.path))) {
        await git.addRepo(workspace, one.path, one.name);
        n++;
      }
    }
    await useProfileStore.getState().load();
    pushSuccessToast(t("import.done", { n }));
    useUiStore.getState().setPage("home");
  });
  const row = (key: string, name: string, path: string, note: string | null, disabled: boolean) => (
    <li key={key}>
      <label className={`flex min-h-8 items-center gap-2.5 rounded-md px-2 text-[12.5px] ${disabled ? "text-[var(--cf-text-muted)]" : "cursor-pointer hover:bg-[var(--cf-hover)]"}`}>
        <Checkbox checked={!disabled && !off.has(key)} disabled={disabled} onChange={() => flip(key)} />
        <span className="shrink-0 font-medium">{name}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--cf-text-muted)]">{tidy(path)}</span>
        {note && <span className="shrink-0 text-[12px] text-[var(--cf-text-muted)]">{note}</span>}
      </label>
    </li>
  );
  const count = !found ? 0 : found.kind === "codeflow"
    ? found.list.flatMap((group) => group.repos.filter((one) => one.state === "new" && !off.has(`${group.workspace}\n${one.path}`))).length
    : found.scan.repos.filter((one) => !off.has(one.path)).length;
  return (
    <Page title={t("import.title")}>
      <div className="mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col gap-4 overflow-y-auto px-6 py-8">
        <p className="text-[12.5px] leading-relaxed text-[var(--cf-text-muted)]">{t("import.what")}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={buttonClass({ size: "lg" })} onClick={fromFolder}><FolderSearch size={15} />{t("import.folder")}</button>
          <button type="button" disabled={busy} className={buttonClass({ size: "lg" })} onClick={fromCodeflow}><FileInput size={15} />{t("import.codeflow")}</button>
        </div>
        {found?.kind === "codeflow" && found.list.map((group) => (
          <section key={group.workspace}>
            <h2 className="mb-1 px-2 text-[12.5px] font-semibold">{group.workspace}</h2>
            <ul>{group.repos.map((one) => row(`${group.workspace}\n${one.path}`, one.name, one.path, one.state === "new" ? null : t(`import.${one.state}`), one.state !== "new"))}</ul>
          </section>
        ))}
        {found?.kind === "folder" && (
          <section>
            <h2 className="mb-1 px-2 text-[12.5px] font-semibold">{t("import.found", { n: found.scan.repos.length, path: tidy(found.path) })}</h2>
            <ul>{found.scan.repos.map((one) => row(one.path, one.name, one.path, one.duplicate ? t(`import.duplicate.${one.duplicate}`) : null, false))}</ul>
            {found.scan.truncated && <p className="px-2 pt-2 text-[12px] text-[var(--cf-warning)]">{t("import.truncated")}</p>}
          </section>
        )}
        {found && <div className="flex justify-end"><button type="button" disabled={busy || count === 0} className={buttonClass({ variant: "primary", size: "lg" })} onClick={go}>{t("import.go", { n: count })}</button></div>}
      </div>
    </Page>
  );
}
