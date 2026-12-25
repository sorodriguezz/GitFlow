import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Focus, Search, SlidersHorizontal, X } from "lucide-react";
import { iconButtonClass } from "../common/Button";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { Segmented } from "../common/Segmented";
import { Spinner } from "../common/Spinner";
import { Tooltip } from "../common/Tooltip";
import { fieldClass } from "../common/recipes";
import { useShortcutChord } from "../../lib/useShortcutHint";
import { useT } from "../../state/languageStore";
import { endSearch, isEmpty, search, setPrefs, type RepoPrefs } from "../../state/repoStore";
import { pushErrorToast } from "../../state/toastStore";
import { usePath, useRepo } from "../../state/useRepo";
import type { LogFilter } from "../../types/domain";

const dayStart = (value: string) => (value ? new Date(`${value}T00:00:00`).getTime() / 1000 : null);
const dayEnd = (value: string) => (value ? new Date(`${value}T23:59:59`).getTime() / 1000 : null);

/** What the graph shows, and looking for something in it: in what has been brought, or in all of it. */
export function SearchBar({ onDown }: { onDown: () => void }) {
  const t = useT();
  const path = usePath();
  const prefs = useRepo((repo) => repo.prefs);
  const found = useRepo((repo) => repo.search);
  const reach = useRepo((repo) => repo.graph?.reach ?? 0);
  const chord = useShortcutChord()("graph.search");
  const [text, setText] = useState(found?.filter.text ?? "");
  const [more, setMore] = useState(false);
  const [rest, setRest] = useState({ author: "", hash: "", path: "", since: "", until: "" });
  const [mode, setMode] = useState<"loaded" | "all">(found?.mode ?? "all");
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const open = found !== null;

  // Closed from elsewhere: what was written goes with it.
  useEffect(() => {
    if (open) return;
    setText("");
    setMore(false);
    setRest({ author: "", hash: "", path: "", since: "", until: "" });
  }, [open]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const ask = (words: string, others: typeof rest, how: "loaded" | "all") => {
    clearTimeout(timer.current);
    const filter: LogFilter = {
      text: words.trim() || null, hash: others.hash.trim() || null, author: others.author.trim() || null, path: others.path.trim() || null,
      since: dayStart(others.since), until: dayEnd(others.until),
    };
    timer.current = setTimeout(() => {
      if (isEmpty(filter) && !more) endSearch(path);
      else void search(path, { filter, mode: how });
    }, 180);
  };
  const others = (change: Partial<typeof rest>) => {
    const next = { ...rest, ...change };
    setRest(next);
    ask(text, next, mode);
  };
  const leave = () => {
    clearTimeout(timer.current);
    setText("");
    endSearch(path);
    onDown();
  };

  const flip = (change: Partial<RepoPrefs>) => () => void setPrefs(path, change).catch(pushErrorToast);
  const items: MenuItem[] = [
    { label: t("view.all"), checked: !prefs.currentOnly, onClick: flip({ currentOnly: false }) },
    { label: t("view.current"), checked: prefs.currentOnly, onClick: flip({ currentOnly: true }) },
    { label: t("view.firstParent"), checked: prefs.firstParent, separated: true, onClick: flip({ firstParent: !prefs.firstParent }) },
    { label: t("view.stashes"), checked: !prefs.noStashes, onClick: flip({ noStashes: !prefs.noStashes }) },
  ];
  const result = found?.result;
  const asked = found && !isEmpty(found.filter);

  return (
    <div className="shrink-0 border-b border-[var(--cf-border)]">
      <div className="flex h-9 items-center gap-1.5 px-1.5">
        <Tooltip label={t("view.title")} side="bottom">
          <button type="button" aria-haspopup="menu" onClick={(event) => setMenu(event.currentTarget.getBoundingClientRect())} className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] hover:bg-[var(--cf-hover)]">
            <Eye size={14} className="text-[var(--cf-text-muted)]" />
            {t(prefs.currentOnly ? "view.current" : "view.all")}
            {prefs.firstParent && <span className="text-[var(--cf-text-muted)]">· {t("view.firstParentShort")}</span>}
          </button>
        </Tooltip>
        {prefs.solo.length > 0 ? (
          <button type="button" onClick={flip({ solo: [] })} className="flex h-[22px] shrink-0 items-center gap-1.5 rounded-md bg-[var(--cf-accent-soft)] px-2 text-[11px] font-medium">
            <Focus size={12} />
            {t("refs.soloCount", { n: prefs.solo.length })}
          </button>
        ) : (
          prefs.hidden.length > 0 && (
            <button type="button" onClick={flip({ hidden: [] })} className="flex h-[22px] shrink-0 items-center gap-1.5 rounded-md bg-[var(--cf-hover)] px-2 text-[11px] font-medium">
              <EyeOff size={12} />
              {t("refs.hiddenCount", { n: prefs.hidden.length })}
            </button>
          )
        )}
        <div className="relative ml-auto min-w-24 max-w-[340px] flex-1">
          <Search size={13} aria-hidden className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--cf-text-faint)]" />
          <input
            data-graph-search
            type="text"
            value={text}
            aria-label={t("search.title")}
            placeholder={chord ? `${t("search.title")} (${chord})` : t("search.title")}
            spellCheck={false}
            onChange={(event) => {
              setText(event.target.value);
              ask(event.target.value, rest, mode);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                leave();
              } else if (event.key === "Enter" || event.key === "ArrowDown") {
                event.preventDefault();
                onDown();
              }
            }}
            className={fieldClass({ size: "sm", className: "w-full !pl-7" })}
          />
        </div>
        <button type="button" aria-expanded={more} aria-label={t("search.filters")} title={t("search.filters")} onClick={() => setMore(!more)} className={iconButtonClass({ active: more })}>
          <SlidersHorizontal size={14} />
        </button>
        {open && (
          <button type="button" aria-label={t("search.leave")} title={t("search.leave")} onClick={leave} className={iconButtonClass()}>
            <X size={14} />
          </button>
        )}
      </div>
      {more && (
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2">
          {(["author", "hash", "path"] as const).map((key) => (
            <input key={key} value={rest[key]} aria-label={t(`search.${key}`)} placeholder={t(`search.${key}`)} spellCheck={false} onChange={(event) => others({ [key]: event.target.value })} className={fieldClass({ size: "sm", className: "w-32 flex-1" })} />
          ))}
          {(["since", "until"] as const).map((key) => (
            <label key={key} className="flex items-center gap-1.5 text-[11px] text-[var(--cf-text-muted)]">
              {t(`search.${key}`)}
              <input type="date" value={rest[key]} onChange={(event) => others({ [key]: event.target.value })} className={fieldClass({ size: "sm", className: "w-[118px] !px-1.5" })} />
            </label>
          ))}
        </div>
      )}
      {(open || more) && (
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1.5">
          <Segmented
            size="sm"
            layoutId="search-mode"
            ariaLabel={t("search.where")}
            value={mode}
            onChange={(next) => {
              setMode(next);
              ask(text, rest, next);
            }}
            options={[{ value: "loaded", label: t("search.loaded") }, { value: "all", label: t("search.all") }]}
          />
          <span role="status" className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-[var(--cf-text-muted)]">
            {found?.running && <Spinner size={11} />}
            {!asked
              ? mode === "loaded" ? t("search.loadedHint", { n: reach }) : t("search.allHint")
              : result && !found.running
                ? `${t("search.found", { n: result.commits.length })} ${t("search.of", { n: result.scanned })}${result.truncated ? ` ${t("search.cut")}` : ""}`
                : null}
            {asked && result && result.edges.some((one) => one.omitted) && <span>· {t("search.dashed")}</span>}
          </span>
        </div>
      )}
      {menu && <ContextMenu x={menu.left} y={menu.bottom} anchor={{ top: menu.top, bottom: menu.bottom, left: menu.left, right: menu.right }} items={items} onClose={() => setMenu(null)} />}
    </div>
  );
}

