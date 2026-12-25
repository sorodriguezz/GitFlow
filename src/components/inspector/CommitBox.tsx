import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, History, TriangleAlert, UserPlus, X } from "lucide-react";
import { buttonClass, iconButtonClass } from "../common/Button";
import { Checkbox } from "../common/Checkbox";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { Spinner } from "../common/Spinner";
import { Counts } from "./parts";
import { person, withTrailer } from "../../lib/commitMessage";
import { explain, type Explained } from "../../lib/errors";
import { useShortcutChord } from "../../lib/useShortcutHint";
import { useShortcutHandlers } from "../../lib/shortcutHandlers";
import * as git from "../../lib/tauri/commands";
import { useLoaded } from "../../lib/useLoaded";
import { complain, step } from "../../state/actions";
import { useT } from "../../state/languageStore";
import { showPlan } from "../../state/planStore";
import { ask } from "../../state/promptStore";
import { repoState, run } from "../../state/repoStore";
import { useChanges } from "../../state/changes";
import { rewritten } from "../../state/stack";
import { pushErrorToast, pushSuccessToast } from "../../state/toastStore";
import { usePath, useRepo, useSnapshot } from "../../state/useRepo";
import { useUiStore } from "../../state/uiStore";
import type { SecretScan } from "../../types/domain";

const SUBJECT = 72;
const parts = (message: string): [string, string] => {
  const at = message.indexOf("\n");
  return at < 0 ? [message, ""] : [message.slice(0, at), message.slice(at).replace(/^\n+/, "")];
};
const whole = (subject: string, body: string) => (body.trim() ? `${subject.trim()}\n\n${body.trimEnd()}` : subject.trim());

/** The message, what goes with it, and the commit. What is written is kept, whatever happens to the commit. */
export function CommitBox() {
  const t = useT();
  const path = usePath();
  const snapshot = useSnapshot()!;
  const features = useRepo((repo) => repo.features);
  const revision = useRepo((repo) => repo.revision);
  const busy = useRepo((repo) => repo.busy);
  const chord = useShortcutChord()("git.commit");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [amend, setAmend] = useState(false);
  const [more, setMore] = useState(false);
  const [failure, setFailure] = useState<Explained | null>(null);
  const [menu, setMenu] = useState<{ box: DOMRect; items: MenuItem[] } | null>(null);
  /** What was being written before the last commit's message took its place. */
  const aside = useRef<[string, string]>(["", ""]);
  const loaded = useRef(false);
  const [draftRead, setDraftRead] = useState(false);
  const saving = useRef<{ timer?: ReturnType<typeof setTimeout>; text: string | null }>({ text: null });

  const { status, operation } = snapshot;
  const kind = operation.kind;
  const head = snapshot.branches.find((one) => one.is_head);
  const branch = status.current_branch ?? "HEAD";
  const staged = status.staged.length;

  // The draft of this repository and worktree, as it was left.
  useEffect(() => {
    let live = true;
    void git.getDraft(path).then((draft) => {
      if (!live) return;
      loaded.current = true;
      setDraftRead(true);
      if (draft) {
        const [first, rest] = parts(draft);
        setSubject((now) => now || first);
        setBody((now) => now || rest);
      }
    }, () => {
      loaded.current = true;
      setDraftRead(true);
    });
    return () => {
      live = false;
      const { timer, text } = saving.current;
      if (timer !== undefined && text !== null) {
        clearTimeout(timer);
        void git.setDraft(path, text || null).catch(() => {});
      }
    };
  }, [path]);
  const save = (text: string) => {
    if (!loaded.current || amend) return;
    clearTimeout(saving.current.timer);
    saving.current = { text, timer: setTimeout(() => {
      saving.current = { text: null };
      void git.setDraft(path, text || null).catch(() => {});
    }, 400) };
  };
  const write = (first: string, rest: string) => {
    setSubject(first);
    setBody(rest);
    save(first || rest ? `${first}\n\n${rest}`.trimEnd() : "");
  };
  // What messages begin with here. It is read again after each commit, which is when it is wanted again.
  const trusted = useRepo((repo) => repo.opened?.trusted);
  const template = useLoaded(`template ${path}`, `${trusted} ${status.head_oid}`, () => git.commitTemplate(path)).data ?? null;
  const blank: [string, string] = template ? parts(template.text) : ["", ""];
  const untouched = !!template && whole(subject, body) === whole(...blank);
  useEffect(() => {
    if (!template || !draftRead || kind || amend || subject || body) return;
    setSubject(blank[0]);
    setBody(blank[1]);
  }, [template, draftRead]);
  // A merge brings its message: it is there to be changed.
  const offered = useRef<string | null>(null);
  useEffect(() => {
    if (!kind || !operation.message || offered.current === operation.message) return;
    offered.current = operation.message;
    if (!subject) {
      const [first, rest] = parts(operation.message.split("\n").filter((line) => !line.startsWith("#")).join("\n").trimEnd());
      setSubject(first);
      setBody(rest);
    }
  }, [kind, operation.message]);
  useEffect(() => {
    if (kind || !offered.current) return;
    offered.current = null;
    setSubject(blank[0]);
    setBody(blank[1]);
  }, [kind]);

  const toggleAmend = async (on: boolean) => {
    if (!on) {
      setAmend(false);
      [setSubject, setBody].forEach((set, i) => set(aside.current[i]));
      return;
    }
    try {
      const message = await git.headCommitMessage(path);
      aside.current = [subject, body];
      const [first, rest] = parts(message.trimEnd());
      setSubject(first);
      setBody(rest);
      setAmend(true);
    } catch (error) {
      pushErrorToast(error);
    }
  };
  const last = useLoaded(amend && status.head_oid ? `commit ${path} ${status.head_oid}` : null, "amend", () => git.getCommit(path, status.head_oid!));

  const scan = useLoaded(staged && !kind ? `secrets ${path}` : null, status.index_version, () => git.scanStagedSecrets(path));
  const identity = useLoaded(`identity ${path}`, String(more ? revision : 0), () => git.getEffectiveIdentity(path));
  const totals = useChanges(path, more && staged ? { kind: "staged" } : null, revision);

  const ready = subject.trim() !== "" && !(untouched && !amend) && (staged > 0 || amend) && !head?.is_locked && busy.length === 0 && status.conflicted.length === 0;

  const commit = async (accepted: string | null = null): Promise<void> => {
    const now = repoState(path)?.snapshot?.status ?? status;
    setFailure(null);
    const was = amend;
    let oid = "";
    const done = await run(path, "commit", async () => {
      clearTimeout(saving.current.timer);
      saving.current = { text: null };
      oid = await git.commit(path, { message: whole(subject, body), target: { branch: now.current_branch, headOid: now.head_oid, indexVersion: now.index_version }, amend: was, accepted });
    }, (error, code) => {
      if (code === "secrets_found") void askSecrets();
      else if (code === "commit_failed" || code === "hook_failed" || code === null) setFailure(explain(error));
      else complain(path, error, code);
    });
    if (!done) return save(`${subject}\n\n${body}`.trimEnd());
    setSubject(was ? aside.current[0] : blank[0]);
    setBody(was ? aside.current[1] : blank[1]);
    setAmend(false);
    const said = t(was ? "commit.amended" : "commit.made", { oid: oid.slice(0, 7), branch });
    if (was) await rewritten(path, said, branch);
    else pushSuccessToast(said);
  };
  const askSecrets = async () => {
    const found: SecretScan = await git.scanStagedSecrets(path);
    showPlan({
      title: t("secrets.title", { n: found.hits.length }),
      confirmLabel: t("secrets.anyway"),
      danger: true,
      view: () => ({
        steps: [],
        notes: [{ tone: "bad", text: t("secrets.what") }],
        items: [
          { label: t("secrets.found"), lines: found.hits.map((hit) => ({ text: `${hit.file}:${hit.line}`, note: `${hit.rule_name} — ${hit.preview}` })) },
          ...(found.skipped.length ? [{ label: t("secrets.skipped", { n: found.skipped.length }), lines: found.skipped.map((text) => ({ text })) }] : []),
        ],
        mustRead: t("secrets.read"),
      }),
      run: () => commit(found.indexVersion),
    });
  };

  useShortcutHandlers({
    "git.commit": () => {
      if (kind) return operation.conflicts.length === 0 ? void step(path, "continue", operation.sequenced ? null : whole(subject, body) || null) : false;
      return ready ? void commit() : false;
    },
  });

  const coauthor = async (anchor: Element) => {
    const answer = await ask({ anchor, title: t("commit.coauthor"), confirmLabel: t("common.add"), fields: [{ id: "name", label: t("identity.name") }, { id: "email", label: t("identity.email") }] });
    if (!answer) return;
    // On an empty body the trailer still goes after a blank line: the subject is over it.
    const next = withTrailer(`${subject || "·"}\n\n${body}`, `Co-authored-by: ${person(answer.values.name, answer.values.email)}`);
    write(subject, parts(next)[1]);
  };
  const history = async (box: DOMRect) => {
    try {
      const list = await git.listMessages(path);
      setMenu({
        box, items: [
          ...(template?.text ? [{ label: t("commit.template"), onClick: () => write(...blank) }] : []),
          ...(list.length ? list.map((message, i): MenuItem => ({ label: message.split("\n")[0], separated: i === 0 && !!template?.text, onClick: () => write(...parts(message)) })) : [{ label: t("commit.noHistory"), disabled: true, onClick: () => {} }]),
        ],
      });
    } catch (error) {
      pushErrorToast(error);
    }
  };
  const who = identity.data;

  return (
    <form
      aria-label={t("commit.box")}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void commit();
      }}
      className="flex max-h-[62%] shrink-0 flex-col gap-1.5 overflow-y-auto border-t border-[var(--cf-border)] p-2.5"
    >
      <div className="relative rounded-lg border border-[var(--cf-field-border)] focus-within:border-[var(--cf-text-muted)]">
        <input
          data-commit-subject
          value={subject}
          aria-label={t("commit.subject")}
          placeholder={t(kind ? "commit.subjectOf" : "commit.subject", { op: kind ? t(`op.${kind}`) : "" })}
          onChange={(event) => write(event.target.value, body)}
          className="h-8 w-full bg-transparent pl-2.5 pr-9 text-[13px] font-medium outline-none placeholder:font-normal placeholder:text-[var(--cf-text-faint)]"
        />
        <span title={t("commit.length", { n: SUBJECT })} className={`absolute right-2.5 top-2 text-[11px] tabular-nums ${subject.length > SUBJECT ? "font-semibold text-[var(--cf-warning)]" : "text-[var(--cf-text-faint)]"}`}>{subject.length || ""}</span>
        <textarea
          value={body}
          aria-label={t("commit.body")}
          placeholder={t("commit.body")}
          rows={Math.min(8, Math.max(2, body.split("\n").length))}
          onChange={(event) => write(subject, event.target.value)}
          className="block w-full resize-none border-t border-[var(--cf-border)] bg-transparent px-2.5 py-1.5 text-[12.5px] leading-relaxed outline-none placeholder:text-[var(--cf-text-faint)]"
        />
      </div>

      {template?.hint && !kind && !amend && (untouched || !subject) && <p title={template.hint} className="line-clamp-4 shrink-0 whitespace-pre-line px-0.5 text-[12px] leading-snug text-[var(--cf-text-muted)]">{template.hint}</p>}

      {!kind && (
        <div className="flex items-center gap-0.5">
          <label className={`flex min-w-0 flex-1 items-center gap-2 text-[12px] ${status.head_oid ? "cursor-pointer" : "opacity-50"}`}>
            <Checkbox checked={amend} disabled={!status.head_oid} onChange={(on) => void toggleAmend(on)} />
            <span className="truncate">{t("commit.amend")}</span>
          </label>
          <button type="button" title={t("commit.coauthor")} aria-label={t("commit.coauthor")} onClick={(event) => void coauthor(event.currentTarget)} className={iconButtonClass()}><UserPlus size={14} /></button>
          <button type="button" aria-haspopup="menu" title={t("commit.history")} aria-label={t("commit.history")} onClick={(event) => void history(event.currentTarget.getBoundingClientRect())} className={iconButtonClass()}><History size={14} /></button>
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-[var(--cf-text-muted)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]">
            {more ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {t("commit.what")}
          </button>
        </div>
      )}
      {amend && last.data && <Warn>{last.data.published ? t("commit.amendPublished", { oid: last.data.short_id }) : t("commit.amendHint", { oid: last.data.short_id })}</Warn>}
      {head?.is_locked && <Warn>{t("error.branch_locked", { it: branch })}</Warn>}

      {more && !kind && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-[var(--cf-sunken)] px-2.5 py-2 text-[12px] [&_dt]:text-[var(--cf-text-muted)]">
          <dt>{t("commit.whatBranch")}</dt>
          <dd className="truncate font-medium">{branch}</dd>
          <dt>{t("commit.whatFiles")}</dt>
          <dd>{t("commit.files", { n: staged })} {totals.data && <Counts additions={totals.data.additions} deletions={totals.data.deletions} />}</dd>
          <dt>{t("commit.whatAuthor")}</dt>
          <dd className="min-w-0 break-words">
            {who?.name && who.email ? `${who.name} <${who.email}>` : t("identity.none")}
            {who && <span className="text-[var(--cf-text-muted)]"> · {t(`identity.${who.source}` as "identity.global")}</span>}
          </dd>
          <dt>{t("commit.whatHooks")}</dt>
          <dd className="break-words">{features?.hooks.length ? features.hooks.join(", ") : t("common.none")}</dd>
          <dt>{t("commit.whatSigned")}</dt>
          <dd>{features?.signing ? t("commit.signedWith", { how: features.signing }) : t("common.no")}</dd>
          <dt>{t("commit.whatSecrets")}</dt>
          <dd>{scan.loading ? t("secrets.looking") : scan.error ? t("secrets.failed") : !scan.data ? "—" : scan.data.hits.length ? t("secrets.title", { n: scan.data.hits.length }) : scan.data.skipped.length ? t("secrets.partly") : t("secrets.clean")}</dd>
        </dl>
      )}
      {!!scan.data?.hits.length && <Warn>{t("secrets.title", { n: scan.data.hits.length })}: {scan.data.hits.slice(0, 2).map((hit) => `${hit.file}:${hit.line}`).join(", ")}</Warn>}
      {!!scan.data?.skipped.length && <Warn quiet title={scan.data.skipped.join("\n")}>{t("secrets.skipped", { n: scan.data.skipped.length })}</Warn>}

      {failure && (
        <div role="alert" className="rounded-lg border border-[var(--cf-border)] text-[12px]">
          <p className="flex items-start gap-2 px-2.5 py-1.5 font-medium text-[var(--cf-danger)]">
            <span className="min-w-0 flex-1 break-words">{failure.message}</span>
            <button type="button" aria-label={t("common.close")} onClick={() => setFailure(null)} className={iconButtonClass({ size: "xs" })}><X size={12} /></button>
          </p>
          {failure.detail && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words border-t border-[var(--cf-border)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--cf-text-muted)]">{failure.detail}</pre>}
        </div>
      )}

      {who && (!who.name || !who.email) && !kind && (
        <button type="button" onClick={() => useUiStore.getState().openSettings("identity")} className={buttonClass({ size: "sm" })}>{t("identity.set")}</button>
      )}
      {kind ? (
        <button type="button" disabled={operation.conflicts.length > 0 || busy.length > 0} onClick={() => void step(path, "continue", operation.sequenced ? null : whole(subject, body) || null)} className={buttonClass({ variant: "primary", size: "lg" })}>
          {t("op.continueNamed", { op: t(`op.${kind}`) })}
        </button>
      ) : (
        <button type="submit" disabled={!ready} title={chord ?? undefined} className={buttonClass({ variant: "primary", size: "lg" })}>
          {busy.includes("commit") && <Spinner size={13} plain />}
          <span className="truncate">{amend ? t("commit.goAmend") : staged ? t("commit.go", { n: staged, branch }) : t("commit.goNone")}</span>
        </button>
      )}
      {menu && <ContextMenu x={menu.box.left} y={menu.box.bottom} anchor={{ top: menu.box.top, bottom: menu.box.bottom, left: menu.box.left, right: menu.box.right, align: "end" }} heading={t("commit.history")} items={menu.items} onClose={() => setMenu(null)} />}
    </form>
  );
}

const Warn = ({ children, quiet, title }: { children: React.ReactNode; quiet?: boolean; title?: string }) => (
  <p title={title} className={`flex items-start gap-1.5 text-[12px] leading-snug ${quiet ? "text-[var(--cf-text-muted)]" : "text-[var(--cf-warning)]"}`}>
    <TriangleAlert size={13} className="mt-0.5 shrink-0" />
    <span className="min-w-0 break-words">{children}</span>
  </p>
);
