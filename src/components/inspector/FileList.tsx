import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, FileText, Folder } from "lucide-react";
import { ContextMenu, type MenuItem } from "../common/ContextMenu";
import { useWindowed } from "../../lib/useWindowed";
import { foldersOf, listRows, treeRows, type FileItem, type FileRow } from "../../lib/fileTree";
import { statusMark } from "../../lib/fileStatus";
import { useT } from "../../state/languageStore";
import { useLook } from "../../state/look";

const HEIGHT = 26;

/**
 * Files of a change: one opens it in the middle; several are chosen with Shift or the modifier, and
 * what is done is done to all of them.
 */
export function FileList({ files, label, shown, onOpen, menu, act, actions, onDrag, tree }: {
  files: FileItem[];
  label: string;
  /** The one open in the middle. */
  shown: string | null;
  onOpen: (file: FileItem) => void;
  menu: (files: FileItem[]) => MenuItem[];
  /** What Space does with the chosen ones. */
  act?: (paths: string[]) => void;
  /** At the end of a row, on hover. */
  actions?: (paths: string[]) => ReactNode;
  onDrag?: (event: PointerEvent, paths: string[]) => void;
  /** Always by folder, shut to begin with: there may be thousands. */
  tree?: boolean;
}) {
  const t = useT();
  const [look] = useLook();
  const [shut, setShut] = useState<ReadonlySet<string>>(() => (tree ? foldersOf(files) : new Set()));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState<{ x: number; y: number; files: FileItem[] } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const rows = useMemo(() => (look.tree || tree ? treeRows(files, shut) : listRows(files)), [files, look.tree, tree, shut]);
  const { from, to } = useWindowed(list, rows.length, HEIGHT);

  // What is no longer in the list is not chosen any more.
  useEffect(() => {
    const here = new Set(files.map((one) => one.path));
    setChosen((now) => ([...now].every((one) => here.has(one)) ? now : new Set([...now].filter((one) => here.has(one)))));
  }, [files]);

  const pathsOf = (row: FileRow): string[] => (row.kind === "folder" ? row.files : [row.file.path]);
  /** The chosen ones when the row is among them; if not, only what the row is. */
  const target = (row: FileRow): string[] => (row.kind === "file" && chosen.has(row.file.path) ? files.filter((one) => chosen.has(one.path)).map((one) => one.path) : pathsOf(row));
  const fold = (key: string) => setShut((now) => (now.has(key) ? new Set([...now].filter((one) => one !== key)) : new Set([...now, key])));
  const range = (key: string) => {
    const [a, b] = [rows.findIndex((one) => one.key === anchor.current), rows.findIndex((one) => one.key === key)];
    return new Set(rows.slice(Math.max(0, Math.min(a, b)), Math.max(a, b) + 1).flatMap((one) => (one.kind === "file" ? [one.file.path] : [])));
  };

  const click = (event: MouseEvent, row: FileRow) => {
    setActive(row.key);
    if (row.kind === "folder") return fold(row.key);
    const { path } = row.file;
    if (event.shiftKey && anchor.current) return setChosen(range(row.key));
    anchor.current = row.key;
    if (event.metaKey || event.ctrlKey) return setChosen((now) => (now.has(path) ? new Set([...now].filter((one) => one !== path)) : new Set([...now, path])));
    setChosen(new Set([path]));
    onOpen(row.file);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const at = rows.findIndex((one) => one.key === active);
    const row = rows[at];
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      event.preventDefault();
      return setChosen(new Set(files.map((one) => one.path)));
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const steps: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 };
    if (event.key in steps) {
      event.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, steps[event.key]))];
      if (!next) return;
      setActive(next.key);
      const y = rows.indexOf(next) * HEIGHT;
      const box = list.current!;
      if (y < box.scrollTop) box.scrollTop = y;
      else if (y + HEIGHT > box.scrollTop + box.clientHeight) box.scrollTop = y + HEIGHT - box.clientHeight;
      if (event.shiftKey) setChosen(range(next.key));
      else if (next.kind === "file") {
        anchor.current = next.key;
        setChosen(new Set([next.file.path]));
        // Something of this list is being read: the reading goes along.
        if (shown !== null) onOpen(next.file);
      }
    } else if (row && event.key === "Enter") {
      event.preventDefault();
      if (row.kind === "folder") fold(row.key);
      else onOpen(row.file);
    } else if (row && event.key === " " && act) {
      event.preventDefault();
      act(target(row));
    } else if (row?.kind === "folder" && (event.key === "ArrowLeft" ? row.open : event.key === "ArrowRight" && !row.open)) {
      event.preventDefault();
      fold(row.key);
    } else if (row && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      event.preventDefault();
      const box = list.current!.querySelector('[data-active="true"]')?.getBoundingClientRect();
      if (box) setOpen({ x: box.left + 30, y: box.bottom, files: files.filter((one) => target(row).includes(one.path)) });
    }
  };

  return (
    <div
      ref={list}
      role="listbox"
      aria-label={label}
      aria-multiselectable
      aria-activedescendant={active ? `file-${label}-${active}` : undefined}
      tabIndex={0}
      data-files
      onKeyDown={onKeyDown}
      onFocus={(event) => event.target === event.currentTarget && active === null && setActive(rows[0]?.key ?? null)}
      className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
    >
      <div style={{ height: rows.length * HEIGHT }}>
        <div style={{ transform: `translateY(${from * HEIGHT}px)` }}>
          {rows.slice(from, to).map((row) => {
            const file = row.kind === "file" ? row.file : null;
            const mark = file && statusMark(file.status);
            const cut = row.name.lastIndexOf("/") + 1;
            return (
              <div
                key={row.key}
                id={`file-${label}-${row.key}`}
                role="option"
                aria-selected={file ? chosen.has(file.path) || shown === file.path : false}
                data-active={active === row.key}
                data-file={file?.path}
                title={file?.oldPath && file.oldPath !== file.path ? `${file.oldPath} → ${file.path}` : file?.path}
                onPointerDown={(event) => onDrag?.(event, target(row))}
                onClick={(event) => click(event, row)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  const paths = target(row);
                  if (file && !chosen.has(file.path)) setChosen(new Set([file.path]));
                  setActive(row.key);
                  setOpen({ x: event.clientX, y: event.clientY, files: files.filter((one) => paths.includes(one.path)) });
                }}
                style={{ height: HEIGHT, paddingLeft: 8 + row.depth * 12 }}
                className={`group/file mx-1.5 flex cursor-default items-center gap-1.5 rounded-md pr-1 text-[12.5px] ${file && (chosen.has(file.path) || shown === file.path) ? "bg-[var(--cf-accent-soft)]" : "hover:bg-[var(--cf-hover)]"}`}
              >
                {file && !file.status ? (
                  <FileText size={13} className="shrink-0 text-[var(--cf-text-faint)]" />
                ) : file ? (
                  <b aria-label={t(`file.${file.status}` as "file.modified")} className="w-3 shrink-0 text-center font-mono text-[11px]" style={{ color: mark!.color }}>{mark!.letter}</b>
                ) : (
                  <>
                    {(row as { open: boolean }).open ? <ChevronDown size={12} className="shrink-0 text-[var(--cf-text-faint)]" /> : <ChevronRight size={12} className="shrink-0 text-[var(--cf-text-faint)]" />}
                    <Folder size={13} className="shrink-0 text-[var(--cf-text-muted)]" />
                  </>
                )}
                {/* The name is what is looked for: the folder gives way first. */}
                <span className="flex min-w-0 flex-1 overflow-hidden whitespace-nowrap">
                  {cut > 0 && <span dir="rtl" className="min-w-0 shrink-[99] truncate text-[var(--cf-text-muted)]"><bdi>{row.name.slice(0, cut)}</bdi></span>}
                  <span className="min-w-0 truncate">{row.name.slice(cut)}</span>
                </span>
                {file?.mode && <span className="shrink-0 font-mono text-[10.5px] text-[var(--cf-text-faint)]">{file.mode.replaceAll("100", "")}</span>}
                {file?.additions != null && (
                  <span className={`shrink-0 font-mono text-[11px] ${actions ? "group-hover/file:hidden" : ""}`}>
                    {!!file.additions && <span className="text-[var(--cf-success)]">+{file.additions}</span>} {!!file.deletions && <span className="text-[var(--cf-danger)]">−{file.deletions}</span>}
                  </span>
                )}
                {actions && (
                  <span onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} className="flex shrink-0 opacity-0 focus-within:opacity-100 group-hover/file:opacity-100">
                    {actions(target(row))}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {open && <ContextMenu x={open.x} y={open.y} heading={open.files.length === 1 ? open.files[0].path : t("files.many", { n: open.files.length })} items={menu(open.files)} onClose={() => setOpen(null)} />}
    </div>
  );
}
