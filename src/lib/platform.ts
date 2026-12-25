export type Platform = "macos" | "windows" | "linux";

/** What the webview says it runs on — enough to pick ⌘ or Ctrl, and it never changes while running. */
export function currentPlatform(): Platform {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/mac/i.test(agent)) return "macos";
  return /win/i.test(agent) ? "windows" : "linux";
}

export function isMac(): boolean {
  return currentPlatform() === "macos";
}
