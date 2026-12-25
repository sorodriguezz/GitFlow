import type { BranchInfo, RemoteInfo, Snapshot, StashInfo, SubmoduleInfo, TagInfo, WorktreeInfo } from "../types/domain";

export type SectionId = "favorites" | "local" | "remote" | "tags" | "stashes" | "worktrees" | "submodules";

export type RefRow =
  | { kind: "section"; key: string; section: SectionId; count: number; open: boolean; depth: 0 }
  | { kind: "folder"; key: string; name: string; full: string; open: boolean; depth: number; count: number; remote?: RemoteInfo }
  | { kind: "branch"; key: string; name: string; branch: BranchInfo; depth: number }
  | { kind: "tag"; key: string; name: string; tag: TagInfo; depth: number }
  | { kind: "stash"; key: string; stash: StashInfo; depth: number }
  | { kind: "worktree"; key: string; worktree: WorktreeInfo; depth: number }
  | { kind: "submodule"; key: string; submodule: SubmoduleInfo; depth: number };

interface Folder<T> {
  folders: Map<string, Folder<T>>;
  items: { name: string; of: T }[];
}

const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Names with slashes, as folders, in the order of the alphabet. */
function tree<T>(items: { path: string; of: T }[]): Folder<T> {
  const root: Folder<T> = { folders: new Map(), items: [] };
  for (const { path, of } of items.toSorted((a, b) => compare(a.path, b.path))) {
    const parts = path.split("/");
    let at = root;
    for (const part of parts.slice(0, -1)) {
      let next = at.folders.get(part);
      if (!next) at.folders.set(part, (next = { folders: new Map(), items: [] }));
      at = next;
    }
    at.items.push({ name: parts[parts.length - 1], of });
  }
  return root;
}

const size = <T,>(folder: Folder<T>): number => folder.items.length + [...folder.folders.values()].reduce((sum, one) => sum + size(one), 0);

/**
 * The panel of refs as the rows that are seen, one under the other. `folded` has the keys of what is
 * shut; while something is looked for, everything it is in is open.
 */
export function refRows(snapshot: Snapshot, folded: string[], favorites: string[], query: string): RefRow[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (name: string) => words.every((word) => name.toLowerCase().includes(word));
  const shut = new Set(folded);
  const rows: RefRow[] = [];
  const isOpen = (key: string) => words.length > 0 || !shut.has(key);

  const section = (id: SectionId, count: number, fill: () => void, always = false) => {
    if (count === 0 && (words.length > 0 || !always)) return;
    const open = isOpen(id);
    rows.push({ kind: "section", key: id, section: id, count, open, depth: 0 });
    if (open) fill();
  };
  const spread = <T,>(folder: Folder<T>, prefix: string, full: string, depth: number, leaf: (name: string, of: T, depth: number) => RefRow) => {
    for (const [name, inner] of folder.folders) {
      const key = `${prefix}${name}/`;
      const open = isOpen(key);
      rows.push({ kind: "folder", key, name, full: `${full}${name}/`, open, depth, count: size(inner) });
      if (open) spread(inner, key, `${full}${name}/`, depth + 1, leaf);
    }
    for (const { name, of } of folder.items) rows.push(leaf(name, of, depth));
  };
  const branchRow = (scope: string) => (name: string, branch: BranchInfo, depth: number): RefRow => ({ kind: "branch", key: `${scope}:${branch.full_ref}`, name, branch, depth });
  const tagRow = (scope: string) => (name: string, tag: TagInfo, depth: number): RefRow => ({ kind: "tag", key: `${scope}:refs/tags/${tag.name}`, name, tag, depth });

  const branches = snapshot.branches.filter((one) => fits(one.name));
  const local = branches.filter((one) => !one.is_remote);
  const remote = branches.filter((one) => one.is_remote);
  const tags = snapshot.tags.filter((one) => fits(one.name));

  const starred = favorites.flatMap((full): RefRow[] => {
    const branch = branches.find((one) => one.full_ref === full);
    if (branch) return [branchRow("star")(branch.name, branch, 1)];
    const tag = tags.find((one) => `refs/tags/${one.name}` === full);
    return tag ? [tagRow("star")(tag.name, tag, 1)] : [];
  });
  section("favorites", starred.length, () => rows.push(...starred));
  section("local", local.length, () => spread(tree(local.map((of) => ({ path: of.name, of }))), "local/", "refs/heads/", 1, branchRow("local")), true);
  section("remote", words.length ? remote.length : snapshot.remotes.length, () => {
    for (const one of snapshot.remotes) {
      const mine = remote.filter((branch) => branch.name.startsWith(`${one.name}/`));
      if (words.length && mine.length === 0) continue;
      const key = `remote/${one.name}/`;
      const open = isOpen(key);
      const full = `refs/remotes/${one.name}/`;
      rows.push({ kind: "folder", key, name: one.name, full, open, depth: 1, count: mine.length, remote: one });
      if (open) spread(tree(mine.map((of) => ({ path: of.name.slice(one.name.length + 1), of }))), key, full, 2, branchRow("remote"));
    }
  }, true);
  section("tags", tags.length, () => spread(tree(tags.map((of) => ({ path: of.name, of }))), "tags/", "refs/tags/", 1, tagRow("tags")));
  const stashes = snapshot.stashes.filter((one) => fits(one.message));
  section("stashes", stashes.length, () => rows.push(...stashes.map((stash): RefRow => ({ kind: "stash", key: `stash:${stash.oid}`, stash, depth: 1 }))));
  const worktrees = snapshot.worktrees.length > 1 || words.length ? snapshot.worktrees.filter((one) => fits(`${one.path} ${one.branch ?? ""}`)) : [];
  section("worktrees", worktrees.length, () => rows.push(...worktrees.map((worktree): RefRow => ({ kind: "worktree", key: `worktree:${worktree.path}`, worktree, depth: 1 }))));
  const submodules = snapshot.submodules.filter((one) => fits(one.path));
  section("submodules", submodules.length, () => rows.push(...submodules.map((submodule): RefRow => ({ kind: "submodule", key: `submodule:${submodule.path}`, submodule, depth: 1 }))));
  return rows;
}
