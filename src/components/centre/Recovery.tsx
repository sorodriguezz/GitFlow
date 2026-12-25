import { useState } from "react";
import { FileClock, GitBranchPlus, History, RotateCcw, Trash2 } from "lucide-react";
import { buttonClass, iconButtonClass } from "../common/Button";
import { EmptyState } from "../common/EmptyState";
import { Segmented } from "../common/Segmented";
import { CentreHead } from "./CentreHead";
import { bytes } from "../../lib/fileStatus";
import * as git from "../../lib/tauri/commands";
import { ago, fullDate } from "../../lib/time";
import { useLoaded } from "../../lib/useLoaded";
import { complain, newBranch, restoreCopy } from "../../state/actions";
import { confirmAction } from "../../state/confirmStore";
import { useLanguageStore, useT } from "../../state/languageStore";
import { showPlan } from "../../state/planStore";
import { patch, repoState, reveal, run } from "../../state/repoStore";
import { errorText, pushErrorToast, pushSuccessToast } from "../../state/toastStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import type { RecoveryCopy } from "../../types/domain";

const LIMIT = 500;

/** Everywhere HEAD has been, and what was kept before it was overwritten: from either, one goes back. */
export function Recovery({ tab }: { tab: "moves" | "copies" }) {
  const t = useT();
  const path = usePath();
  return (
    <section aria-label={t("recovery.title")} data-centre="recovery" className="flex h-full min-w-0 flex-col">
      <CentreHead title={t("recovery.title")}>
        <Segmented size="sm" layoutId="recovery" ariaLabel={t("recovery.title")} value={tab} onChange={(next) => patch(path, { centre: { kind: "recovery", tab: next } })} options={[{ value: "moves", label: t("recovery.moves") }, { value: "copies", label: t("recovery.copies") }]} />
      </CentreHead>
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === "moves" ? <Moves /> : <Copies />}</div>
    </section>
  );
}

/** What can be done with a commit that may not be in any branch any more. */
function useGoBack() {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const see = (oid: string) => {
    void reveal(path, oid).then((shown) => {
      // In no branch on show: it is read anyway, beside the list.
      if (!shown) patch(path, { selection: { kind: "commit", oid }, picked: [oid] });
    }, pushErrorToast);
  };
  const back = (oid: string, what: string | null) => {
    const branch = snapshot?.status.current_branch ?? "HEAD";
    showPlan({
      title: t("recovery.backTitle", { branch, oid: oid.slice(0, 7) }),
      confirmLabel: t("recovery.backGo", { branch }),
      view: () => ({
        steps: [
          { text: t("reset.branch", { branch, from: repoState(path)?.snapshot?.status.head_oid?.slice(0, 7) ?? "", to: oid.slice(0, 7) }), detail: what ?? undefined },
          { text: t("reset.files"), detail: t("recovery.backFiles") },
        ],
        notes: [{ tone: "info", text: t("reset.backup") }],
      }),
      run: () => run(path, "restore", () => git.restoreReflogEntry(path, oid), (error, code) => complain(path, error, code)).then((done) => done && pushSuccessToast(t("reset.done", { branch, oid: oid.slice(0, 7) }))),
    });
  };
  return { see, back };
}

const ROW = "group flex min-h-9 items-center gap-3 border-b border-[var(--cf-border)] px-3 text-[12.5px] hover:bg-[var(--cf-hover)]";

function Ways({ oid, summary }: { oid: string; summary: string | null }) {
  const t = useT();
  const path = usePath();
  const { see, back } = useGoBack();
  return (
    <span className="flex shrink-0 items-center gap-1">
      <button type="button" onClick={() => see(oid)} className={buttonClass({ variant: "ghost", size: "sm" })}>{t("bisect.see")}</button>
      <button type="button" title={t("branch.newHere")} aria-label={t("branch.newHere")} onClick={(event) => void newBranch(path, event.currentTarget, { rev: oid, name: oid.slice(0, 7) })} className={iconButtonClass()}><GitBranchPlus size={14} /></button>
      <button type="button" onClick={() => back(oid, summary)} className={buttonClass({ size: "sm" })}>{t("recovery.back")}</button>
    </span>
  );
}

function Moves() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const revision = useRepo((repo) => repo.revision);
  const { data, error } = useLoaded(`reflog ${path}`, String(revision), () => git.listReflog(path, LIMIT));
  if (error) return <EmptyState icon={History} title={errorText(error)} />;
  if (!data) return null;
  if (data.length === 0) return <EmptyState icon={History} title={t("recovery.noMoves")} />;
  return (
    <>
      <p className="px-3 py-2 text-[12px] text-[var(--cf-text-muted)]">{t("recovery.movesHint")}</p>
      <ul>
        {data.map((one) => (
          <li key={`${one.index} ${one.new_oid}`} className={ROW}>
            <span className="w-24 shrink-0 truncate font-medium">{t(`activity.op.${one.op}` as "activity.op.commit")}</span>
            <span className="shrink-0 font-mono text-[11px] text-[var(--cf-text-muted)]">{one.new_oid.slice(0, 7)}</span>
            <span title={one.message} className="min-w-0 flex-1 truncate">{one.summary ?? one.message}</span>
            <time title={fullDate(one.time, language)} className="shrink-0 text-[12px] text-[var(--cf-text-muted)]">{ago(one.time * 1000, language)}</time>
            {one.index === 0 ? <span className="shrink-0 pr-2 text-[12px] text-[var(--cf-text-muted)]">{t("recovery.now")}</span> : <Ways oid={one.new_oid} summary={one.summary} />}
          </li>
        ))}
      </ul>
    </>
  );
}

function Copies() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const revision = useRepo((repo) => repo.revision);
  const [n, setN] = useState(0);
  const backups = useLoaded(`backups ${path}`, String(revision), () => git.listBackups(path));
  const copies = useLoaded(`copies ${path}`, `${revision} ${n}`, () => git.listRecovery(path));
  const error = backups.error ?? copies.error;
  if (error) return <EmptyState icon={FileClock} title={errorText(error)} />;
  if (!backups.data || !copies.data) return null;
  if (backups.data.length + copies.data.length === 0) return <EmptyState icon={FileClock} title={t("recovery.noCopies")} subtitle={t("recovery.noCopiesHint")} />;
  return (
    <>
      {copies.data.length > 0 && (
        <section>
          <h3 className="px-3 pb-1 pt-3 text-[12.5px] font-semibold">{t("recovery.files")}</h3>
          <p className="px-3 pb-2 text-[12px] text-[var(--cf-text-muted)]">{t("recovery.filesHint")}</p>
          <ul>{copies.data.map((one) => <Copy key={one.id} copy={one} onGone={() => setN(n + 1)} />)}</ul>
        </section>
      )}
      {backups.data.length > 0 && (
        <section>
          <h3 className="px-3 pb-1 pt-4 text-[12.5px] font-semibold">{t("recovery.places")}</h3>
          <p className="px-3 pb-2 text-[12px] text-[var(--cf-text-muted)]">{t("recovery.placesHint")}</p>
          <ul>
            {backups.data.map((one) => (
              <li key={one.name} title={one.name} className={ROW}>
                <span className="w-24 shrink-0 truncate font-medium">{t(`recovery.reason.${one.reason}` as "recovery.reason.reset")}</span>
                <span className="shrink-0 font-mono text-[11px] text-[var(--cf-text-muted)]">{one.oid.slice(0, 7)}</span>
                <span className="min-w-0 flex-1 truncate">{one.summary}</span>
                <time title={fullDate(one.time, language)} className="shrink-0 text-[12px] text-[var(--cf-text-muted)]">{ago(one.time * 1000, language)}</time>
                <Ways oid={one.oid} summary={one.summary} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Copy({ copy, onGone }: { copy: RecoveryCopy; onGone: () => void }) {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ file: string; text: string | null } | null>(null);
  const forget = async () => {
    if (!(await confirmAction(`${t("recovery.forgetAsk")}\n${t("recovery.forgetHint")}`, t("recovery.forget")))) return;
    await git.forgetRecovery(copy.id).then(onGone, pushErrorToast);
  };
  return (
    <li className="border-b border-[var(--cf-border)]">
      <div className={`${ROW} !border-0`}>
        <span className="w-24 shrink-0 truncate font-medium">{t(`recovery.reason.${copy.reason}` as "recovery.reason.reset")}</span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-w-0 flex-1 truncate rounded text-left underline decoration-[var(--cf-border-strong)] underline-offset-2">{t("commit.files", { n: copy.files.length })}{copy.branch ? ` · ${copy.branch}` : ""}</button>
        <time title={t("recovery.until", { when: fullDate(copy.expires, language) })} className="shrink-0 text-[12px] text-[var(--cf-text-muted)]">{ago(copy.time * 1000, language)}</time>
        <button type="button" title={t("recovery.forget")} aria-label={t("recovery.forget")} onClick={() => void forget()} className={iconButtonClass()}><Trash2 size={14} /></button>
        <button type="button" className={buttonClass({ size: "sm" })} onClick={() => void restoreCopy(path, copy.id, [])}>{t("recovery.restoreAll")}</button>
      </div>
      {open && (
        <ul className="pb-2 pl-[120px] pr-3">
          {copy.files.map((one) => (
            <li key={one.path} className="text-[12px]">
              <div className="flex min-h-7 items-center gap-2">
                <button type="button" disabled={!!one.missing} onClick={() => (shown?.file === one.path ? setShown(null) : void git.readRecovery(copy.id, one.path).then((text) => setShown({ file: one.path, text }), pushErrorToast))} className="min-w-0 truncate rounded text-left font-mono enabled:hover:underline">{one.path}</button>
                <span className="flex-1 text-[var(--cf-text-muted)]">{one.missing ? t(`discard.missing.${one.missing}` as "discard.missing.secret") : bytes(one.size, language)}</span>
                {!one.missing && <button type="button" title={t("recovery.restoreOne")} aria-label={t("recovery.restoreOne")} onClick={() => void restoreCopy(path, copy.id, [one.path])} className={iconButtonClass({ size: "xs" })}><RotateCcw size={12} /></button>}
              </div>
              {shown?.file === one.path && <pre className="mb-1 max-h-60 overflow-auto rounded-md bg-[var(--cf-sunken)] p-2 font-mono text-[11.5px]">{shown.text ?? t("diff.noPreview")}</pre>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
