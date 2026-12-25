import { useMemo, useState } from "react";
import { GitBranch } from "lucide-react";
import { buttonClass } from "../common/Button";
import { Checkbox } from "../common/Checkbox";
import { EmptyState } from "../common/EmptyState";
import { Segmented } from "../common/Segmented";
import { Select } from "../common/Select";
import { CentreHead } from "./CentreHead";
import { sayRev } from "../inspector/ComparePane";
import { listTidyBranches } from "../../lib/tauri/commands";
import { baseName } from "../../lib/names";
import { shortDate } from "../../lib/time";
import { useLoaded } from "../../lib/useLoaded";
import { deleteBranches } from "../../state/actions";
import { useLanguageStore, useT } from "../../state/languageStore";
import { reveal } from "../../state/repoStore";
import { errorText } from "../../state/toastStore";
import { usePath, useSnapshot } from "../../state/useRepo";
import type { TidyBranch } from "../../types/domain";

type Which = "joined" | "gone" | "old" | "all";
const OLD = 90 * 86_400;

const is = (one: TidyBranch, which: Which) =>
  which === "all" || (which === "joined" ? one.joined !== "none" : which === "gone" ? one.upstreamGone : Date.now() / 1000 - one.tipTime > OLD);

/** The local branches that may have done their work, with what says so, to delete several at once. */
export function Tidy() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const path = usePath();
  const snapshot = useSnapshot();
  const [base, setBase] = useState<string | null>(null);
  const [which, setWhich] = useState<Which>("joined");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const key = snapshot?.branches.map((one) => `${one.full_ref} ${one.target} ${one.is_head} ${one.is_locked} ${one.upstream_gone}`).join("\n") ?? "";
  const { data, error } = useLoaded(`tidy ${path} ${base}`, key, () => listTidyBranches(path, base));
  const all = useMemo(() => data?.branches ?? [], [data]);
  // The one the others are compared with has nothing to say of itself.
  const shown = all.filter((one) => is(one, which) && (which === "all" || one.kept !== "base"));
  const free = shown.filter((one) => !one.kept);
  const picked = free.filter((one) => chosen.has(one.name));
  const flip = (name: string) => setChosen((now) => (now.has(name) ? new Set([...now].filter((one) => one !== name)) : new Set([...now, name])));
  const count = (one: Which) => all.filter((branch) => is(branch, one) && (one === "all" || !branch.kept)).length;
  const locals = snapshot?.branches.filter((one) => !one.is_remote) ?? [];
  const against = data?.base ? sayRev(data.base) : "";
  return (
    <section aria-label={t("tidy.title")} data-centre="tidy" className="flex h-full min-w-0 flex-col">
      <CentreHead title={t("tidy.title")} subtitle={against && t("tidy.hint", { base: against })}>
        <Select size="compact" ariaLabel={t("tidy.base")} value={data?.base ?? ""} onChange={(value) => setBase(value)} options={locals.map((one) => ({ value: one.full_ref, label: one.name }))} className="w-44 shrink-0" />
      </CentreHead>
      <div className="flex h-10 shrink-0 items-center gap-3 border-b border-[var(--cf-border)] px-3">
        <label className={`flex items-center gap-2 text-[12.5px] ${free.length ? "cursor-pointer" : "invisible"}`}>
          <Checkbox checked={free.length > 0 && picked.length === free.length} onChange={(yes) => setChosen(new Set(yes ? free.map((one) => one.name) : []))} />
          {t("tidy.pickAll")}
        </label>
        <span className="flex-1" />
        <Segmented size="sm" layoutId="tidy" ariaLabel={t("tidy.title")} value={which} onChange={setWhich} options={([["joined", "tidy.merged"], ["gone", "tidy.gone"], ["old", "tidy.old"], ["all", "tidy.all"]] as const).map(([value, label]) => ({ value, label: `${t(label)} ${count(value)}` }))} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? <EmptyState icon={GitBranch} title={errorText(error)} /> : data && !data.base ? <EmptyState icon={GitBranch} title={t("tidy.noBase")} /> : data && shown.length === 0 && <EmptyState icon={GitBranch} title={t("tidy.none")} />}
        <ul aria-label={t("tidy.title")}>
          {shown.map((one) => (
            <li key={one.name} data-tidy={one.name} className={`flex min-h-11 items-center gap-3 border-b border-[var(--cf-border)] px-3 py-1 text-[12.5px] ${one.kept ? "text-[var(--cf-text-muted)]" : "hover:bg-[var(--cf-hover)]"}`}>
              <label className="flex min-w-0 flex-1 items-center gap-3">
                <Checkbox checked={!one.kept && chosen.has(one.name)} disabled={!!one.kept} onChange={() => flip(one.name)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{one.name}{(one.kept || one.worktree) && <span className="font-normal text-[var(--cf-text-muted)]"> — {one.kept ? t(`tidy.kept.${one.kept}`) : t("tidy.with", { folder: baseName(one.worktree!) })}</span>}</span>
                  <span className="block truncate text-[12px] text-[var(--cf-text-muted)]">
                    {one.kept !== "base" && t(`tidy.is.${one.joined}`, { base: against, n: one.ahead })}{one.upstreamGone && ` · ${t("tidy.isGone", { upstream: one.upstream ?? "" })}`}
                  </span>
                </span>
              </label>
              <button type="button" title={one.summary} onClick={() => void reveal(path, `refs/heads/${one.name}`)} className="w-[30%] shrink-0 truncate rounded text-left text-[12px] text-[var(--cf-text-muted)] hover:underline"><span className="font-mono text-[11px]">{one.oid.slice(0, 7)}</span> {one.summary}</button>
              <time className="w-24 shrink-0 text-right text-[12px] text-[var(--cf-text-muted)]">{shortDate(one.tipTime, language)}</time>
            </li>
          ))}
        </ul>
      </div>
      {picked.length > 0 && (
        <footer className="flex h-12 shrink-0 items-center gap-2 border-t border-[var(--cf-border)] px-3 text-[12.5px]">
          <span className="flex-1">{t("tidy.chosen", { n: picked.length })}</span>
          <button type="button" className={buttonClass({ variant: "danger" })} onClick={() => deleteBranches(path, picked, () => setChosen(new Set()))}>{t("tidy.go", { n: picked.length })}</button>
        </footer>
      )}
    </section>
  );
}
