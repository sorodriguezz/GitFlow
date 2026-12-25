import { Download, FileClock, History } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { EmptyState } from "../common/EmptyState";
import { Side } from "../diff/BinaryDiff";
import { CentreHead } from "./CentreHead";
import { Lines } from "./FileView";
import * as git from "../../lib/tauri/commands";
import { useLoaded } from "../../lib/useLoaded";
import { saveFileAt } from "../../state/actions";
import { useT } from "../../state/languageStore";
import { patch } from "../../state/repoStore";
import { errorText } from "../../state/toastStore";
import { usePath } from "../../state/useRepo";

/** A file as it was at a commit, whether the commit changed it or not. */
export function Then({ file, rev }: { file: string; rev: string }) {
  const t = useT();
  const path = usePath();
  const short = rev.slice(0, 7);
  const text = useLoaded(`then ${path} ${rev} ${file}`, "", () => git.fileAtRevision(path, rev, file));
  const side = useLoaded(text.data === null ? `side ${path} ${rev} ${file}` : null, "", () => git.gitFileSide(path, file, rev));
  const error = text.error ?? side.error;
  return (
    <section aria-label={file} data-centre="then" className="flex h-full min-w-0 flex-col">
      <CentreHead title={file} subtitle={t("file.at", { rev: short })}>
        <button type="button" title={t("file.history")} aria-label={t("file.history")} onClick={() => patch(path, { centre: { kind: "file", path: file, tab: "history" } })} className={iconButtonClass()}><History size={14} /></button>
        <button type="button" title={t("file.saveAt")} aria-label={t("file.saveAt")} onClick={() => void saveFileAt(path, rev, file)} className={iconButtonClass()}><Download size={14} /></button>
      </CentreHead>
      <div className="flex min-h-0 flex-1 flex-col">
        {error ? <EmptyState icon={FileClock} title={errorText(error)} /> : typeof text.data === "string" ? <Lines file={file} text={text.data} rev={rev} /> : side.data && <Side path={file} title={short} side={side.data} />}
      </div>
    </section>
  );
}
