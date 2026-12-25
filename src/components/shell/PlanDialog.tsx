import { useMemo, useState } from "react";
import { GitCommitHorizontal, Info, TriangleAlert, Waypoints } from "lucide-react";
import { Dialog } from "../common/Dialog";
import { buttonClass } from "../common/Button";
import { Checkbox } from "../common/Checkbox";
import { useT } from "../../state/languageStore";
import { usePlanStore, type Plan, type PlanAnswers } from "../../state/planStore";
import { pushErrorToast } from "../../state/toastStore";

export function PlanDialog() {
  const plan = usePlanStore((s) => s.plan);
  return plan && <Shown key={plan.title} plan={plan} />;
}

const SHOWN = 100;

function Choice({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (yes: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-[var(--cf-hover)]">
      <Checkbox className="mt-0.5" checked={checked} onChange={onChange} />
      <span className="min-w-0">
        <span className="block break-words font-medium">{label}</span>
        <span className="block text-[12px] leading-snug text-[var(--cf-text-muted)]">{hint}</span>
      </span>
    </label>
  );
}

/** What is about to be done, step by step, with what comes of it. Nothing is written before its button. */
function Shown({ plan }: { plan: Plan }) {
  const t = useT();
  const close = usePlanStore((s) => s.close);
  const [answers, setAnswers] = useState<PlanAnswers>({ mode: plan.mode ?? "", stash: !!plan.stash, carry: true, read: false, parent: 1 });
  const set = (change: Partial<PlanAnswers>) => setAnswers((now) => ({ ...now, read: false, ...change }));
  const view = useMemo(() => plan.view(answers), [plan, answers]);
  const ready = !view.blocked && (!view.mustRead || answers.read);
  const go = () => {
    if (!ready) return;
    close();
    void plan.run(answers).catch(pushErrorToast);
  };
  return (
    <Dialog
      icon={Waypoints}
      title={plan.title}
      width="max-w-[600px]"
      onClose={close}
      footer={
        <>
          {plan.other && (
            <button type="button" className={buttonClass({ variant: "ghost" })} onClick={() => {
              close();
              plan.other!.run(answers);
            }}>{plan.other.label}</button>
          )}
          <span className="flex-1" />
          <button type="button" autoFocus={plan.danger || !ready} className={buttonClass()} onClick={close}>{t("common.cancel")}</button>
          <button type="button" autoFocus={!plan.danger && ready} data-act="plan-go" disabled={!ready} className={`${buttonClass({ variant: plan.danger ? "danger" : "primary" })} !shrink min-w-0`} onClick={go}>
            <span className="truncate">{plan.confirmLabel}</span>
          </button>
        </>
      }
    >
      <div className="min-h-0 space-y-3.5 overflow-y-auto px-4 py-3.5 text-[12.5px]">
        {plan.modes && (
          <div role="radiogroup" aria-label={plan.title} className="space-y-0.5">
            {plan.modes.map((one) => (
              <label key={one.value} className={`flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-1.5 ${answers.mode === one.value ? "bg-[var(--cf-accent-soft)]" : "hover:bg-[var(--cf-hover)]"}`}>
                <input type="radio" name="mode" value={one.value} checked={answers.mode === one.value} onChange={() => set({ mode: one.value })} className="mt-0.5 accent-[var(--cf-accent)]" />
                <span className="min-w-0">
                  <span className="block font-medium">{one.label}</span>
                  <span className="block text-[12px] leading-snug text-[var(--cf-text-muted)]">{one.hint}</span>
                </span>
              </label>
            ))}
          </div>
        )}
        {plan.parents && (
          <div role="radiogroup" aria-label={t("commit.against")} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="text-[var(--cf-text-muted)]">{t("merge.whichParent")}</span>
            {plan.parents.map((one) => (
              <label key={one.n} className="flex cursor-pointer items-center gap-1.5">
                <input type="radio" name="parent" checked={answers.parent === one.n} onChange={() => set({ parent: one.n })} className="accent-[var(--cf-accent)]" />
                {one.label}
              </label>
            ))}
          </div>
        )}
        {plan.stash && <Choice label={t("plan.stashFirst")} hint={plan.stash} checked={answers.stash} onChange={(stash) => set({ stash })} />}
        {view.carry && !view.blocked && <Choice {...view.carry} checked={answers.carry} onChange={(carry) => set({ carry })} />}
        {!view.blocked && view.steps.length > 0 && (
          <ol aria-label={t("plan.steps")} className="space-y-2 rounded-lg border border-[var(--cf-border)] px-3 py-2.5">
            {view.steps.map((one, i) => (
              <li key={i} className="flex gap-2.5">
                <span aria-hidden className="mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--cf-hover)] text-[11px] font-semibold tabular-nums">{i + 1}</span>
                <span className="min-w-0 break-words">
                  <span className="block font-medium">{one.text}</span>
                  {one.detail && <span className="block text-[12px] leading-snug text-[var(--cf-text-muted)]">{one.detail}</span>}
                </span>
              </li>
            ))}
          </ol>
        )}
        {!view.blocked && view.notes?.map((one) => (
          <p key={one.text} className={`flex gap-2 text-[12px] leading-snug ${one.tone === "bad" ? "text-[var(--cf-danger)]" : one.tone === "warn" ? "text-[var(--cf-warning)]" : "text-[var(--cf-text-muted)]"}`}>
            {one.tone === "info" ? <Info size={14} className="mt-px shrink-0" /> : <TriangleAlert size={14} className="mt-px shrink-0" />}
            {one.text}
          </p>
        ))}
        {!view.blocked && view.lists?.filter((one) => one.commits.length > 0).map((one) => (
          <section key={one.label}>
            <h3 className="mb-1 text-[12px] font-semibold">{one.label}</h3>
            <ul className="max-h-44 overflow-y-auto rounded-lg border border-[var(--cf-border)] py-1">
              {one.commits.slice(0, SHOWN).map((commit) => (
                <li key={commit.id} className="flex h-6 items-center gap-2 px-2.5 text-[12px]">
                  <GitCommitHorizontal size={13} className="shrink-0 text-[var(--cf-text-faint)]" />
                  <span className="shrink-0 font-mono text-[11px] text-[var(--cf-text-muted)]">{commit.short_id}</span>
                  <span className="min-w-0 flex-1 truncate">{commit.summary}</span>
                  <span className="max-w-32 shrink-0 truncate text-[11px] text-[var(--cf-text-faint)]">{commit.author_name}</span>
                </li>
              ))}
              {one.commits.length > SHOWN && <li className="px-2.5 text-[12px] text-[var(--cf-text-muted)]">{t("common.more", { n: one.commits.length - SHOWN })}</li>}
            </ul>
          </section>
        ))}
        {!view.blocked && view.items?.filter((one) => one.lines.length > 0).map((one) => (
          <section key={one.label}>
            <h3 className="mb-1 text-[12px] font-semibold">{one.label}</h3>
            <ul className="max-h-44 overflow-y-auto rounded-lg border border-[var(--cf-border)] px-2.5 py-1.5 font-mono text-[11.5px]">
              {one.lines.slice(0, SHOWN * 2).map((line, i) => (
                <li key={i} className="break-all py-px">{line.text}{line.note && <span className="ml-2 font-sans text-[var(--cf-danger)]">{line.note}</span>}</li>
              ))}
              {one.lines.length > SHOWN * 2 && <li className="font-sans text-[var(--cf-text-muted)]">{t("common.more", { n: one.lines.length - SHOWN * 2 })}</li>}
            </ul>
          </section>
        ))}
        {view.blocked && <p role="alert" className="whitespace-pre-line break-words rounded-lg bg-[var(--cf-hover)] px-3 py-2 font-medium">{view.blocked}</p>}
        {view.mustRead && !view.blocked && (
          <label className="flex cursor-pointer items-start gap-2.5 font-medium">
            <Checkbox className="mt-0.5" checked={answers.read} onChange={(read) => setAnswers({ ...answers, read })} />
            {view.mustRead}
          </label>
        )}
      </div>
    </Dialog>
  );
}
