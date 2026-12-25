import { setOnline } from "./tauri/commands";
import { onGitProgress, onRepoChanged } from "./tauri/events";
import { patch, refresh, repoState } from "../state/repoStore";
import { activePath } from "../state/uiStore";
import { useProfileStore } from "../state/profileStore";

/** A build writes hundreds of files a second; the window reads what it shows a few times. */
const SETTLE = 120;

/**
 * What happens without anybody asking here: another program changes the files, git says how far it is.
 * The repository on show is read again; the others are told they are behind, and read when they are shown.
 */
export function startLive(): () => void {
  const waiting = new Map<string, { timer: number; git: boolean }>();
  const changed = (path: string, git: boolean) => {
    if (!repoState(path)) return;
    if (path !== activePath() || document.hidden) return patch(path, { behind: true });
    const before = waiting.get(path);
    if (before) {
      before.git ||= git;
      return;
    }
    const entry = { git, timer: window.setTimeout(() => {
      waiting.delete(path);
      void refresh(path, entry.git).catch(() => patch(path, { behind: true }));
    }, SETTLE) };
    waiting.set(path, entry);
  };
  const catchUp = () => {
    const path = activePath();
    if (path && !document.hidden && repoState(path)?.behind) void refresh(path).catch(() => {});
  };
  // One that never got to be watched, on a network disk for one, is read when the window is come back to.
  const focused = () => {
    const path = activePath();
    if (path && repoState(path)?.snapshot) changed(path, true);
  };
  const online = () => void setOnline(navigator.onLine).catch(() => {});
  const listening = [
    onRepoChanged(({ repoPath, git }) => changed(repoPath, git)),
    onGitProgress((progress) => patch(progress.repoPath, { progress })),
  ];
  online();
  window.addEventListener("online", online);
  window.addEventListener("offline", online);
  window.addEventListener("focus", focused);
  document.addEventListener("visibilitychange", catchUp);
  // Another window may have renamed a workspace or added a repository.
  const reload = () => void useProfileStore.getState().load().catch(() => {});
  window.addEventListener("focus", reload);
  return () => {
    for (const { timer } of waiting.values()) clearTimeout(timer);
    window.removeEventListener("online", online);
    window.removeEventListener("offline", online);
    window.removeEventListener("focus", focused);
    window.removeEventListener("focus", reload);
    document.removeEventListener("visibilitychange", catchUp);
    for (const one of listening) void one.then((stop) => stop());
  };
}

