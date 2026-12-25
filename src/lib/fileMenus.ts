import { Copy, Download, Eye, FileClock, FileX, FolderOpen, History, RotateCcw, Minus, Plus, SquareArrowOutUpRight, Trash2, UserSearch, Archive, Box } from "lucide-react";
import type { MenuItem } from "../components/common/ContextMenu";
import { complain, discard, ignore, newStash, restoreFiles, saveFileAt, stage, unstage } from "../state/actions";
import type { Translate } from "../state/languageStore";
import type { Anchor } from "../state/promptStore";
import { patch, run } from "../state/repoStore";
import { openDiff } from "../state/changes";
import { pushErrorToast } from "../state/toastStore";
import type { DiffSource } from "../types/domain";
import { copyText } from "./clipboard";
import { extensionPatternFor, ignorePatternFor } from "./commitMessage";
import type { FileItem } from "./fileTree";
import { dirName } from "./names";
import * as git from "./tauri/commands";

/** What can be done with files as they were at a commit. */
function then(path: string, files: FileItem[], rev: string, t: Translate): MenuItem[] {
  const [one] = files;
  const gone = files.some((file) => file.status === "deleted");
  return [
    ...(files.length === 1 ? [
      { label: t("file.see"), icon: FileClock, separated: true, disabled: gone, onClick: () => patch(path, { centre: { kind: "then", path: one.path, rev } }) },
      { label: t("file.saveAt"), icon: Download, disabled: gone, onClick: () => void saveFileAt(path, rev, one.path) },
    ] satisfies MenuItem[] : []),
    { label: t("file.restore", { n: files.length }), icon: RotateCcw, separated: files.length > 1, disabled: gone, onClick: () => void restoreFiles(path, rev, files.map((file) => file.path)) },
  ];
}

/** The menu of any file of a commit, changed by it or not. */
export function treeFileMenu(path: string, files: FileItem[], rev: string, t: Translate): MenuItem[] {
  const [one] = files;
  return [
    ...then(path, files, rev, t).map((item) => ({ ...item, separated: false })),
    ...(files.length === 1 ? [
      { label: t("file.history"), icon: History, separated: true, onClick: () => patch(path, { centre: { kind: "file", path: one.path, tab: "history" } }) },
      { label: t("file.blame"), icon: UserSearch, onClick: () => patch(path, { centre: { kind: "file", path: one.path, tab: "blame" } }) },
    ] satisfies MenuItem[] : []),
    { label: t("file.copyPath", { n: files.length }), icon: Copy, separated: true, onClick: () => void copyText(files.map((file) => file.path).join("\n")) },
  ];
}

/** The menu of one file or of several chosen, for where they are. */
export function fileMenu(path: string, files: FileItem[], source: DiffSource, anchor: Anchor, t: Translate): MenuItem[] {
  const [one] = files;
  const paths = files.map((file) => file.path);
  const single = files.length === 1;
  const working = source.kind === "unstaged";
  const items: MenuItem[] = [];
  if (working) items.push({ label: t("work.stageThese", { n: files.length }), icon: Plus, onClick: () => void stage(path, paths) });
  if (source.kind === "staged") items.push({ label: t("work.unstageThese", { n: files.length }), icon: Minus, onClick: () => void unstage(path, paths) });
  if (working || source.kind === "staged") items.push({ label: t("stash.these", { n: files.length }), icon: Archive, onClick: () => void newStash(path, anchor, paths) });
  if (single) {
    items.push(
      { label: t("diff.open"), icon: Eye, separated: items.length > 0, onClick: () => openDiff(path, source, one) },
      { label: t("file.history"), icon: History, disabled: one.status === "untracked", onClick: () => patch(path, { centre: { kind: "file", path: one.path, tab: "history" } }) },
      { label: t("file.blame"), icon: UserSearch, disabled: one.status === "untracked" || one.status === "deleted", onClick: () => patch(path, { centre: { kind: "file", path: one.path, tab: "blame" } }) },
      { label: t("file.open"), icon: SquareArrowOutUpRight, disabled: one.status === "deleted", onClick: () => void git.openFile(path, one.path).catch(pushErrorToast) },
      { label: t("repo.reveal"), icon: FolderOpen, disabled: one.status === "deleted", onClick: () => void git.revealPath(path, one.path).catch(pushErrorToast) },
    );
  }
  const rev = source.kind === "commit" || source.kind === "stash" ? source.oid : null;
  if (rev) items.push(...then(path, files, rev, t));
  items.push({ label: t("file.copyPath", { n: files.length }), icon: Copy, separated: true, onClick: () => void copyText(paths.join("\n")) });
  if (working && single) {
    const extension = extensionPatternFor(one.path);
    const folder = dirName(one.path);
    const patterns = [ignorePatternFor(one.path), extension, folder && `/${folder}/`].filter((pattern): pattern is string => !!pattern);
    const asked = (shared: boolean) => patterns.map((pattern) => ({ label: pattern, onClick: () => void ignore(path, pattern, shared) }));
    items.push(
      { label: t("ignore.sharedMenu"), icon: FileX, onClick: () => {}, children: asked(true) },
      { label: t("ignore.localMenu"), icon: FileX, onClick: () => {}, children: asked(false) },
    );
    if (extension) items.push({ label: t("lfs.track", { pattern: extension }), icon: Box, onClick: () => void run(path, "lfs", () => git.gitLfsTrack(path, extension), (error, code) => complain(path, error, code)) });
  }
  if (working) items.push({ label: t("discard.these", { n: files.length }), icon: Trash2, danger: true, separated: true, onClick: () => void discard(path, paths) });
  return items;
}
