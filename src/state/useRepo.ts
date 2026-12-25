import { createContext, useContext } from "react";
import { useRepoStore, type RepoState } from "./repoStore";

/** The repository a part of the window is about. Told by its path, so what is drawn for one never
 *  reads another's while the tab changes. */
export const RepoPath = createContext<string>("");
export const usePath = () => useContext(RepoPath);

/** A piece of the repository's state. `pick` must give back what is there, not make something new. */
export function useRepo<T>(pick: (repo: RepoState) => T): T {
  const path = usePath();
  return useRepoStore((s) => {
    const repo = s.repos[path];
    if (!repo) throw new Error(`no repository at ${path}`);
    return pick(repo);
  });
}

export const useSnapshot = () => useRepo((repo) => repo.snapshot);
