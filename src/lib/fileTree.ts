export interface FileItem {
  path: string;
  oldPath: string | null;
  status: string;
  submodule: boolean;
  additions?: number | null;
  deletions?: number | null;
  mode?: string | null;
}

export type FileRow = { kind: "folder"; key: string; name: string; depth: number; open: boolean; files: string[] } | { kind: "file"; key: string; name: string; depth: number; file: FileItem };

interface Node {
  folders: Map<string, Node>;
  files: FileItem[];
}

/** The files by folder. Folders that only have another folder are written in one row. */
export function treeRows(files: FileItem[], shut: ReadonlySet<string>): FileRow[] {
  const root: Node = { folders: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let at = root;
    for (const part of parts.slice(0, -1)) {
      if (!at.folders.has(part)) at.folders.set(part, { folders: new Map(), files: [] });
      at = at.folders.get(part)!;
    }
    at.files.push(file);
  }
  const all = (node: Node): string[] => [...[...node.folders.values()].flatMap(all), ...node.files.map((one) => one.path)];
  const rows: FileRow[] = [];
  const walk = (node: Node, prefix: string, depth: number) => {
    for (const [first, inner] of node.folders) {
      let [name, at] = [first, inner];
      while (at.files.length === 0 && at.folders.size === 1) {
        const [[next, below]] = at.folders;
        name = `${name}/${next}`;
        at = below;
      }
      const key = `${prefix}${name}/`;
      const open = !shut.has(key);
      rows.push({ kind: "folder", key, name, depth, open, files: all(at) });
      if (open) walk(at, key, depth + 1);
    }
    for (const file of node.files) rows.push({ kind: "file", key: file.path, name: file.path.slice(file.path.lastIndexOf("/") + 1), depth, file });
  };
  walk(root, "", 0);
  return rows;
}

export const listRows = (files: FileItem[]): FileRow[] => files.map((file) => ({ kind: "file", key: file.path, name: file.path, depth: 0, file }));

/** Every folder as `treeRows` calls it, to have them all shut. */
export function foldersOf(files: FileItem[]): Set<string> {
  const all = new Set<string>();
  for (const { path } of files) for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) all.add(path.slice(0, at + 1));
  return all;
}
