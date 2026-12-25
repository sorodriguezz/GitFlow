import { GitMerge, Bug, Archive, ShieldQuestion, Unlink } from "lucide-react";
import type { ReactNode } from "react";
import { buttonClass } from "../common/Button";
import { anchorOf } from "../../lib/appActions";
import { bisectMark, bisectReset, bringParked, newBranch, step, trust } from "../../state/actions";
import { useT } from "../../state/languageStore";
import { patch, reveal, setPrefs } from "../../state/repoStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";

function Bar({ icon: Icon, tone = "var(--cf-warning)", children, actions }: { icon: typeof Bug; tone?: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div role="status" className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--cf-border)] px-3 py-1.5 text-[12.5px]">
      <Icon size={15} className="shrink-0" style={{ color: tone }} />
      <div className="min-w-0 flex-1 basis-60">{children}</div>
      <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
    </div>
  );
}

/**
 * What is half done in this repository, begun here or in a terminal: it is read from git every time,
 * so closing a window or the app never makes it look finished.
 */
export function OperationBar() {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot();
  const opened = useRepo((repo) => repo.opened);
  const parked = useRepo((repo) => repo.prefs.parked);
  const busy = useRepo((repo) => repo.busy.length > 0);
  const centre = useRepo((repo) => repo.centre);
  if (!snapshot) return null;
  const { operation, bisect, status, stashes } = snapshot;
  const button = (label: string, onClick: () => void, variant: "primary" | "secondary" | "danger-ghost" = "secondary", disabled = false) => (
    <button key={label} type="button" disabled={busy || disabled} onClick={onClick} className={buttonClass({ variant, size: "sm" })}>
      {label}
    </button>
  );
  const bars: ReactNode[] = [];

  if (opened && !opened.trusted) {
    bars.push(
      <Bar key="trust" icon={ShieldQuestion} actions={button(t("trust.go"), () => void trust(path), "primary")}>
        <p>{t("trust.bar")}</p>
      </Bar>,
    );
  }

  if (operation.kind) {
    const op = t(`op.${operation.kind}`);
    const left = operation.conflicts.length;
    bars.push(
      <Bar
        key="operation"
        icon={GitMerge}
        actions={[
          left > 0 && centre.kind !== "conflict" && button(t("conflict.resolve"), () => patch(path, { centre: { kind: "conflict", path: operation.conflicts[0] } }), "primary"),
          button(t("op.continue"), () => void step(path, "continue"), left === 0 ? "primary" : "secondary", left > 0),
          operation.can_skip && button(t("op.skipShort"), () => void step(path, "skip")),
          button(t("op.abortShort"), () => void step(path, "abort"), "danger-ghost"),
        ]}
      >
        <p className="font-medium">
          {operation.step ? t("op.at", { op, n: operation.step.current, total: operation.step.total }) : t("op.under", { op })}
          {operation.sides?.theirs.summary && <span className="font-normal text-[var(--cf-text-muted)]"> — {operation.sides.theirs.summary}</span>}
        </p>
        <p className="text-[12px] text-[var(--cf-text-muted)]">{left > 0 ? t("op.conflicts", { n: left }) : t("op.ready")}</p>
      </Bar>,
    );
  }

  if (bisect.active) {
    const found = bisect.first_bad;
    const at = found ?? bisect.candidate;
    bars.push(
      <Bar
        key="bisect"
        icon={Bug}
        actions={[
          at && button(t("bisect.see"), () => void reveal(path, at)),
          !found && button(t("bisect.good"), () => void bisectMark(path, "good"), "primary"),
          !found && button(t("bisect.bad"), () => void bisectMark(path, "bad"), "primary"),
          !found && button(t("bisect.skip"), () => void bisectMark(path, "skip")),
          button(t("bisect.reset"), () => void bisectReset(path), "danger-ghost"),
        ]}
      >
        <p className="font-medium">{found ? t("bisect.found", { oid: found.slice(0, 7) }) : t("bisect.testing", { oid: at?.slice(0, 7) ?? "—" })}</p>
        {!found && <p className="text-[12px] text-[var(--cf-text-muted)]">{t("bisect.left", { n: bisect.remaining, steps: bisect.steps })}</p>}
      </Bar>,
    );
  } else if (status.is_detached && !operation.kind) {
    bars.push(
      <Bar key="detached" icon={Unlink} actions={button(t("head.branchHere"), () => void newBranch(path, anchorOf("branch")), "primary")}>
        <p className="font-medium">{t("head.detachedAt", { oid: status.head_oid?.slice(0, 7) ?? "" })}</p>
        <p className="text-[12px] text-[var(--cf-text-muted)]">{t("head.detachedHint")}</p>
      </Bar>,
    );
  }

  if (parked && !operation.kind && stashes.some((one) => one.oid === parked)) {
    bars.push(
      <Bar
        key="parked"
        icon={Archive}
        tone="var(--cf-accent)"
        actions={[button(t("stash.giveBack"), () => void bringParked(path), "primary"), button(t("stash.leave"), () => void setPrefs(path, { parked: null }))]}
      >
        <p>{t("stash.waiting")}</p>
      </Bar>,
    );
  }
  return <>{bars}</>;
}
