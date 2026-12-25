import * as git from "../lib/tauri/commands";
import { useLoaded } from "../lib/useLoaded";
import type { DiffSource, FileChange } from "../types/domain";
import { patch, repoState } from "./repoStore";

const moves = (source: DiffSource) => source.kind === "unstaged" || source.kind === "staged";
export const sourceKey = (source: DiffSource) => JSON.stringify(source);

/** The files a source changes: for those of the working tree, again every time it may be another. */
export const useChanges = (path: string, source: DiffSource | null, revision: number) =>
  useLoaded(source && `changes ${path} ${sourceKey(source)}`, source && moves(source) ? String(revision) : "", () => git.listChanges(path, source!));

export const useFileDiff = (path: string, source: DiffSource, file: string, oldPath: string | null, revision: number, options: { context: number | null; ignoreWhitespace: boolean; maxLines: number | null }) =>
  useLoaded(`diff ${path} ${sourceKey(source)} ${file}`, `${oldPath ?? ""} ${JSON.stringify(options)} ${moves(source) ? revision : ""}`, () => git.getFileDiff(path, source, file, oldPath, options));

/** Opens a file's change in the middle of the window, over the graph. */
export function openDiff(path: string, source: DiffSource, file: Pick<FileChange, "path" | "oldPath">): void {
  if (repoState(path)?.snapshot?.operation.conflicts.includes(file.path) && moves(source)) patch(path, { centre: { kind: "conflict", path: file.path } });
  else patch(path, { centre: { kind: "diff", source, path: file.path, oldPath: file.oldPath } });
}
