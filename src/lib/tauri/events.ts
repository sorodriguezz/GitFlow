import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ActivityEntry, GitProgress, RepoChange } from "../../types/domain";

/** The ids `src-tauri/src/menu.rs` gives its items. */
export const MENU_ACTIONS = [
  "about", "settings", "open", "clone", "init", "new-workspace", "new-window", "close-tab", "reopen-tab", "import",
  "commit", "branch", "tag", "tidy", "patch", "paste-patch", "stash", "fetch", "pull", "push", "undo-git", "redo-git", "reflog", "activity",
  "palette", "search", "go-head", "toggle-sidebar", "toggle-inspector", "toggle-theme",
] as const;
export type MenuAction = (typeof MENU_ACTIONS)[number];

const on =
  <T>(name: string) =>
  (handler: (payload: T) => void): Promise<UnlistenFn> =>
    listen<T>(name, (event) => handler(event.payload));

export const onMenuAction = on<MenuAction>("menu:action");
export const onRepoChanged = on<RepoChange>("repo:changed");
export const onGitProgress = on<GitProgress>("git:progress");
export const onUpdateProgress = on<{ done: number; total: number | null }>("update:progress");
export const onActivity = on<ActivityEntry>("activity");
export const onAutofetchFailed = on<{ repoPath: string; error: string }>("autofetch:failed");
