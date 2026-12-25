import { useState } from "react";
import { FileClock, UserSearch } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { EmptyState } from "../common/EmptyState";
import { Spinner } from "../common/Spinner";
import { DiffLines } from "../diff/DiffLines";
import { CentreHead } from "./CentreHead";
import { Commits } from "./FileView";
import { lineHistory } from "../../lib/tauri/commands";
import { useLoaded } from "../../lib/useLoaded";
import { useT } from "../../state/languageStore";
import { useLook } from "../../state/look";
import { patch } from "../../state/repoStore";
import { errorText } from "../../state/toastStore";
import { usePath } from "../../state/useRepo";

/** Some lines through time: the commits that changed them, and what each did to them and nothing else. */
export function LinesPast({ file, rev, from, to }: { file: string; rev: string; from: number; to: number }) {
  const t = useT();
  const path = usePath();
  const [look] = useLook();
  const [at, setAt] = useState(0);
  const { data, error } = useLoaded(`lines ${path} ${rev} ${from} ${to} ${file}`, "", () => lineHistory(path, file, rev, from, to));
  const one = data?.[at];
  return (
    <section aria-label={file} data-centre="lines" className="flex h-full min-w-0 flex-col">
      <CentreHead title={file} subtitle={t("lines.of", { n: to - from + 1, from, to, rev: rev.slice(0, 7) })}>
        <button type="button" title={t("file.blame")} aria-label={t("file.blame")} onClick={() => patch(path, { centre: { kind: "file", path: file, tab: "blame" } })} className={iconButtonClass()}><UserSearch size={14} /></button>
      </CentreHead>
      {error ? <EmptyState icon={FileClock} title={errorText(error)} /> : !data ? (
        <p role="status" className="flex items-center gap-2 px-3 py-3 text-[12.5px] text-[var(--cf-text-muted)]"><Spinner size={13} />{t("lines.looking")}</p>
      ) : !one ? <EmptyState icon={FileClock} title={t("file.noHistory")} /> : (
        <>
          <Commits commits={data} file={file} at={at} onChange={setAt} />
          <p className="shrink-0 truncate border-b border-[var(--cf-border)] px-3 py-2 text-[12px] text-[var(--cf-text-muted)]"><span className="font-mono">{one.short_id}</span> {one.summary}</p>
          <div className="min-h-0 flex-1">
            <DiffLines key={one.id} hunks={one.hunks} split={look.split} headers actions={null} label={file} file={one.path} />
          </div>
        </>
      )}
    </section>
  );
}
