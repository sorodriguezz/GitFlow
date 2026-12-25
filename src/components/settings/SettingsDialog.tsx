import { useEffect, useState, type ReactNode } from "react";
import { CloudDownload, GitBranch, History, Info, Keyboard, LockKeyhole, Settings, SlidersHorizontal, UserRound, X, type LucideIcon } from "lucide-react";
import { Dialog, Field, Row } from "../common/Dialog";
import { Panel, SettingsHeader } from "./chrome";
import { buttonClass, iconButtonClass } from "../common/Button";
import { AccentPicker, ModePicker } from "../common/LookPicker";
import { Checkbox } from "../common/Checkbox";
import { Segmented } from "../common/Segmented";
import { Select } from "../common/Select";
import { Spinner } from "../common/Spinner";
import { UpdateButton } from "../shell/UpdateButton";
import { chordLabel } from "../../lib/keys";
import type { TextKey } from "../../lib/i18n/texts";
import { SHORTCUT_LIST, bindingsOf } from "../../lib/shortcuts";
import * as git from "../../lib/tauri/commands";
import { trust } from "../../state/actions";
import { useLanguageStore, useT } from "../../state/languageStore";
import { useProfileStore } from "../../state/profileStore";
import { patch, setPrefs, useRepoStore } from "../../state/repoStore";
import { pushErrorToast, pushSuccessToast, pushWarningToast } from "../../state/toastStore";
import { isAuto, setAuto, useUpdateStore } from "../../state/updateStore";
import { nameOf, useActivePath, useUiStore, type SettingsSection } from "../../state/uiStore";
import type { AppInfo, EffectiveIdentity } from "../../types/domain";

const SECTIONS: { id: SettingsSection; label: TextKey; icon: LucideIcon }[] = [
  { id: "general", label: "settings.general", icon: SlidersHorizontal },
  { id: "identity", label: "settings.identity", icon: UserRound },
  { id: "git", label: "settings.git", icon: GitBranch },
  { id: "branches", label: "settings.branches", icon: LockKeyhole },
  { id: "network", label: "settings.network", icon: CloudDownload },
  { id: "recovery", label: "settings.recovery", icon: History },
  { id: "shortcuts", label: "settings.shortcuts", icon: Keyboard },
  { id: "about", label: "settings.about", icon: Info },
];

const NOTE = "text-[12px] leading-relaxed text-[var(--cf-text-muted)]";
const Title = ({ children }: { children: ReactNode }) => <h4 className="mb-1 text-[12.5px] font-semibold">{children}</h4>;
const Stack = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-3">{children}</div>;

function useAppInfo() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => void git.appInfo().then(setInfo, pushErrorToast), []);
  return [info, setInfo] as const;
}

function General() {
  const t = useT();
  const { language, setLanguage } = useLanguageStore();
  return (
    <>
      <SettingsHeader title={t("settings.general")} hint={t("settings.generalHint")} />
      <Panel>
        <Row label={t("settings.language")}>
          <Segmented size="sm" layoutId="settings-language" ariaLabel={t("settings.language")} value={language} onChange={(next) => void setLanguage(next).catch(pushErrorToast)} options={[{ value: "en", label: "English" }, { value: "es", label: "Español" }]} />
        </Row>
        <Row label={t("app.general.theme")}><ModePicker layoutId="settings-theme" /></Row>
        <Row wide label={t("app.look.accent")} hint={t("app.look.accentHint")}><AccentPicker /></Row>
      </Panel>
    </>
  );
}

/** A name and an address, written where the person says and nowhere else. */
function IdentityForm({ title, hint, name, email, optional, onSave }: { title: string; hint: string; name: string; email: string; optional?: boolean; onSave: (name: string, email: string) => Promise<unknown> }) {
  const t = useT();
  const [form, setForm] = useState({ name, email });
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm({ name, email }), [name, email]);
  const same = form.name === name && form.email === email;
  const whole = !!form.name.trim() === !!form.email.trim() && (optional || !!form.name.trim());
  return (
    <Panel>
      <form onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void onSave(form.name.trim(), form.email.trim()).then(() => pushSuccessToast(t("settings.saved")), pushErrorToast).finally(() => setBusy(false));
      }}>
        <Title>{title}</Title>
        <p className={`${NOTE} mb-1`}>{hint}</p>
        <Row wide label={t("identity.name")}><Field value={form.name} onChange={(value) => setForm({ ...form, name: value })} /></Row>
        <Row wide label={t("identity.email")}><Field value={form.email} onChange={(value) => setForm({ ...form, email: value })} /></Row>
        <div className="flex justify-end pt-1.5"><button type="submit" disabled={busy || same || !whole} className={buttonClass({ size: "sm" })}>{t("common.save")}</button></div>
      </form>
    </Panel>
  );
}

function Identity({ path }: { path: string | null }) {
  const t = useT();
  const [mine, setMine] = useState<{ name: string; email: string } | null>(null);
  const [used, setUsed] = useState<EffectiveIdentity | null>(null);
  const [again, setAgain] = useState(0);
  const workspace = useProfileStore((s) => s.workspaces.find((one) => one.id === s.activeWorkspaceId));
  useEffect(() => {
    void git.getGitIdentity().then(({ name, email }) => setMine({ name: name ?? "", email: email ?? "" }), pushErrorToast);
    if (path) void git.getEffectiveIdentity(path).then(setUsed, () => setUsed(null));
  }, [path, again]);
  const saved = <T,>(value: T) => (setAgain((n) => n + 1), value);
  return (
    <>
      <SettingsHeader title={t("settings.identity")} hint={t("settings.identityHint")} />
      <Stack>
        {path && used && (
          <Panel>
            <Title>{t("settings.identityUsed", { repo: nameOf(path) })}</Title>
            <p className="text-[12.5px]">{used.name ? `${used.name} <${used.email ?? ""}>` : t("identity.none")}</p>
            {used.name && <p className={NOTE}>{t(`identity.${used.source}` as "identity.global")}</p>}
          </Panel>
        )}
        {path && used && <IdentityForm title={t("settings.identityRepo", { repo: nameOf(path) })} hint={t("settings.identityRepoHint")} name={used.source === "repository" ? (used.name ?? "") : ""} email={used.source === "repository" ? (used.email ?? "") : ""} onSave={(name, email) => git.setRepoGitIdentity(path, name, email).then(saved)} />}
        {workspace && (
          <IdentityForm optional title={t("settings.identityWorkspace", { workspace: workspace.name })} hint={t("settings.identityWorkspaceHint")} name={workspace.identityName ?? ""} email={workspace.identityEmail ?? ""}
            onSave={async (name, email) => {
              const failed = await useProfileStore.getState().updateWorkspace({ ...workspace, identityName: name || null, identityEmail: email || null });
              saved(null);
              if (failed.length) pushWarningToast(t("workspace.identityFailed", { paths: failed.join(", ") }));
            }} />
        )}
        {mine && <IdentityForm title={t("settings.identityGlobal")} hint={t("settings.identityGlobalHint")} name={mine.name} email={mine.email} onSave={(name, email) => git.setGitIdentity(name, email).then(saved)} />}
      </Stack>
    </>
  );
}

function Git({ path }: { path: string | null }) {
  const t = useT();
  const [info, setInfo] = useAppInfo();
  const opened = useRepoStore((s) => (path ? s.repos[path]?.opened : null));
  const features = useRepoStore((s) => (path ? s.repos[path]?.features : null));
  const choose = (file: string | null) => void git.chooseGit(file).then((found) => setInfo((now) => now && { ...now, git: found }), pushErrorToast);
  const distrust = (at: string) => void git.distrustRepo(at).then(() => patch(at, (now) => ({ opened: now.opened && { ...now.opened, trusted: false } })), pushErrorToast);
  const has = (label: string, there: boolean, missing: string) => (
    <li key={label} className="flex min-h-6 items-baseline gap-2 text-[12.5px]">
      <span className="w-28 shrink-0">{label}</span>
      <span className="text-[12px] text-[var(--cf-text-muted)]">{there ? t("settings.found") : missing}</span>
    </li>
  );
  return (
    <>
      <SettingsHeader title={t("settings.git")} hint={t("settings.gitHint")} />
      <Stack>
        <Panel>
          <Title>{info?.git.version ?? t("settings.gitNone")}</Title>
          <p className="break-all font-mono text-[12px] text-[var(--cf-text-muted)]">{info?.git.path}</p>
          <div className="flex gap-2 py-2">
            <button type="button" className={buttonClass({ size: "sm" })} onClick={() => void git.pickFile().then((file) => file && choose(file), pushErrorToast)}>{t("settings.gitChoose")}</button>
            {info?.git.chosen && <button type="button" className={buttonClass({ variant: "ghost", size: "sm" })} onClick={() => choose(null)}>{t("settings.gitAuto")}</button>}
          </div>
          {info && (
            <ul className="border-t border-[var(--cf-border)] pt-1.5">
              {has("Git LFS", info.git.lfs, t("settings.noLfs"))}
              {has("SSH", info.git.ssh, t("settings.noSsh"))}
              {has("GPG", info.git.gpg, t("settings.noGpg"))}
              {has("force-if-includes", info.git.force_if_includes, t("settings.noIncludes"))}
            </ul>
          )}
        </Panel>
        {path && opened && (
          <Panel>
            <Title>{t("settings.trust", { repo: nameOf(path) })}</Title>
            <p className={NOTE}>{t(opened.trusted ? "settings.trusted" : "settings.untrusted")}</p>
            {features && features.hooks.length > 0 && <p className={`${NOTE} pt-1`}>{t("settings.hooks", { hooks: features.hooks.join(", ") })}</p>}
            <div className="pt-2">
              {opened.trusted
                ? <button type="button" className={buttonClass({ size: "sm" })} onClick={() => distrust(path)}>{t("settings.distrust")}</button>
                : <button type="button" className={buttonClass({ size: "sm" })} onClick={() => void trust(path)}>{t("trust.go")}</button>}
            </div>
          </Panel>
        )}
      </Stack>
    </>
  );
}

function Branches() {
  const t = useT();
  const rules = useProfileStore((s) => s.lockRules);
  const [draft, setDraft] = useState("");
  const save = (next: string[]) => void useProfileStore.getState().setLockRules(next).then(() => {
    for (const path of Object.keys(useRepoStore.getState().repos)) patch(path, { behind: true });
  }, pushErrorToast);
  return (
    <>
      <SettingsHeader title={t("settings.branches")} hint={t("settings.branchesHint")} />
      <Panel>
        <ul>
          {rules.map((rule) => (
            <li key={rule} className="flex h-8 items-center gap-2 border-b border-[var(--cf-border)]">
              <code className="min-w-0 flex-1 truncate font-mono text-[12px]">{rule}</code>
              <button type="button" title={t("settings.ruleRemove")} aria-label={`${t("settings.ruleRemove")}: ${rule}`} className={iconButtonClass({ size: "sm" })} onClick={() => save(rules.filter((one) => one !== rule))}><X size={13} /></button>
            </li>
          ))}
        </ul>
        <form className="flex gap-2 py-2" onSubmit={(event) => {
          event.preventDefault();
          const rule = draft.trim();
          if (!rule) return;
          save([...rules.filter((one) => one !== rule), rule]);
          setDraft("");
        }}>
          <Field mono value={draft} placeholder="main · release/*" onChange={setDraft} />
          <button type="submit" disabled={!draft.trim()} className={buttonClass({ size: "sm", className: "shrink-0" })}>{t("common.add")}</button>
        </form>
      </Panel>
    </>
  );
}

const EVERY = [0, 1, 5, 10, 30, 60];

function Network({ path }: { path: string | null }) {
  const t = useT();
  const every = useProfileStore((s) => s.settings.autofetch) ?? "0";
  const own = useRepoStore((s) => (path ? s.repos[path]?.prefs.autofetch : null)) ?? null;
  const names = EVERY.map((n) => ({ value: String(n), label: n ? t("settings.minutes", { n }) : t("settings.never") }));
  return (
    <>
      <SettingsHeader title={t("settings.network")} hint={t("settings.networkHint")} />
      <Panel>
        <Row label={t("settings.autofetch")} hint={t("settings.autofetchHint")}>
          <Select ariaLabel={t("settings.autofetch")} value={every} options={names} onChange={(value) => void useProfileStore.getState().setSetting("autofetch", value === "0" ? null : value).catch(pushErrorToast)} />
        </Row>
        {path && (
          <Row label={t("settings.autofetchHere", { repo: nameOf(path) })}>
            <Select ariaLabel={t("settings.autofetchHere", { repo: nameOf(path) })} value={own === null ? "" : String(own)} options={[{ value: "", label: t("settings.asAbove") }, ...names]} onChange={(value) => void setPrefs(path, { autofetch: value === "" ? null : Number(value) }).catch(pushErrorToast)} />
          </Row>
        )}
        <p className={`${NOTE} mt-1 border-t border-[var(--cf-border)] pt-2`}>{t("settings.credentials")}</p>
      </Panel>
    </>
  );
}

function RecoverySection({ path }: { path: string | null }) {
  const t = useT();
  const never = useProfileStore((s) => s.settings.discard_copy) === "never";
  return (
    <>
      <SettingsHeader title={t("settings.recovery")} hint={t("settings.recoveryHint")} />
      <Panel>
        <label className="flex cursor-pointer items-start gap-2.5 py-1">
          <Checkbox className="mt-0.5" checked={!never} onChange={(on) => void useProfileStore.getState().setSetting("discard_copy", on ? null : "never").catch(pushErrorToast)} />
          <span>
            <span className="block text-[12.5px]">{t("settings.copies")}</span>
            <span className={`${NOTE} block`}>{t("settings.copiesHint")}</span>
          </span>
        </label>
        <p className={`${NOTE} mt-1 border-t border-[var(--cf-border)] pt-2`}>{t("settings.backups")}</p>
        {path && (
          <button type="button" className={buttonClass({ size: "sm", className: "mt-2" })} onClick={() => {
            useUiStore.getState().closeSettings();
            patch(path, { centre: { kind: "recovery", tab: "copies" } });
          }}>{t("settings.seeCopies")}</button>
        )}
      </Panel>
    </>
  );
}

function Shortcuts() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  return (
    <>
      <SettingsHeader title={t("settings.shortcuts")} />
      <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fit,minmax(290px,1fr))]">
        {(["app", "graph", "git"] as const).map((group) => (
          <Panel key={group}>
            <Title>{t(`shortcuts.${group}`)}</Title>
            <ul>
              {SHORTCUT_LIST.filter((def) => def.group === group).map((def) => (
                <li key={def.id} className="flex min-h-7 items-center justify-between gap-3 text-[12.5px]">
                  <span>{def.label?.[language]}</span>
                  <kbd className="cf-kbd shrink-0">{bindingsOf(def.defaultChord).map(chordLabel).join(" · ")}</kbd>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  );
}

/** Nothing in a build that cannot replace itself. */
function Updates() {
  const t = useT();
  const { enabled, version, checking, check } = useUpdateStore();
  const auto = useProfileStore((s) => isAuto(s.settings.updates_auto));
  const [looked, setLooked] = useState(false);
  if (!enabled) return null;
  return (
    <Panel>
      <div className="flex min-h-9 items-center gap-3">
        <div className="min-w-0 flex-1" aria-live="polite">
          <Title>{t("update.title")}</Title>
          {(version || looked) && <p className={NOTE}>{version ? t("update.found", { version }) : t("update.none")}</p>}
        </div>
        {version
          ? <UpdateButton />
          : <button type="button" disabled={checking} className={buttonClass({ size: "sm" })} onClick={() => { setLooked(false); void check(false).then(setLooked); }}>{checking && <Spinner size={12} />}{t("update.check")}</button>}
      </div>
      <label className="mt-2 flex cursor-pointer items-start gap-2.5 border-t border-[var(--cf-border)] pt-2.5">
        <Checkbox className="mt-0.5" checked={auto} onChange={(on) => void setAuto(on).catch(pushErrorToast)} />
        <span>
          <span className="block text-[12.5px]">{t("update.auto")}</span>
          <span className={`${NOTE} block`}>{t("update.autoHint")}</span>
        </span>
      </label>
    </Panel>
  );
}

function About() {
  const t = useT();
  const [info] = useAppInfo();
  return (
    <>
      <SettingsHeader title="GitFlow" hint={info ? `${info.version} · ${info.os} ${info.arch}` : "…"} />
      <Stack>
      <Panel>
        <p className={NOTE}>{t("about.what")}</p>
        {info && (
          <>
            <h4 className="mt-3 text-[12px] font-medium text-[var(--cf-text-muted)]">{t("about.data")}</h4>
            <p className="break-all font-mono text-[12px]">{info.dataDir}</p>
            <h4 className="mt-3 text-[12px] font-medium text-[var(--cf-text-muted)]">{t("about.engine")}</h4>
            <p className="text-[12.5px]">{info.git.version ?? t("settings.gitNone")} · libgit2 {info.git.libgit2}</p>
          </>
        )}
      </Panel>
        <Updates />
      </Stack>
    </>
  );
}

function Section({ id }: { id: SettingsSection }) {
  const path = useActivePath();
  switch (id) {
    case "general": return <General />;
    case "identity": return <Identity path={path} />;
    case "git": return <Git path={path} />;
    case "branches": return <Branches />;
    case "network": return <Network path={path} />;
    case "recovery": return <RecoverySection path={path} />;
    case "shortcuts": return <Shortcuts />;
    case "about": return <About />;
  }
}

export function SettingsDialog({ section }: { section: SettingsSection }) {
  const t = useT();
  const { openSettings, closeSettings } = useUiStore();
  return (
    <Dialog icon={Settings} title={t("settings.title")} width="max-w-[min(980px,92vw)]" height="h-[82vh]" maxHeight="max-h-[82vh]" onClose={closeSettings}>
      <div className="flex h-full min-h-0">
        <nav aria-label={t("settings.title")} className="w-[190px] shrink-0 overflow-y-auto border-r border-[var(--cf-border)] p-2">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={id === section ? "page" : undefined} onClick={() => openSettings(id)}
              className={`mb-0.5 flex min-h-7 w-full items-center gap-2 rounded-md px-2.5 py-1 text-left text-[12.5px] ${id === section ? "bg-[color-mix(in_oklab,var(--cf-text)_9%,transparent)] font-medium text-[var(--cf-text)]" : "text-[var(--cf-text-muted)] hover:bg-[var(--cf-hover)] hover:text-[var(--cf-text)]"}`}>
              <Icon size={14} />
              <span className="min-w-0 flex-1">{t(label)}</span>
            </button>
          ))}
        </nav>
        {/* Keyed: each section starts at its top, whatever the last one was scrolled to. */}
        <div key={section} className="min-w-0 flex-1 overflow-y-auto p-4"><Section id={section} /></div>
      </div>
    </Dialog>
  );
}
