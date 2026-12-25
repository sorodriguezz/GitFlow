import { texts, type TextKey } from "./i18n/texts";
import { translate } from "../state/languageStore";

export interface Explained {
  /** The backend's marker, lower case; `null` when it is just what git or the system said. */
  code: string | null;
  message: string;
  detail?: string;
}

const MARKER = /^(?:Error: )?([A-Z][A-Z_]{3,}): ?([\s\S]*)$/;

/** The marker of a failure and what comes after it. Code decides on this, never on a sentence. */
export function errorCode(error: unknown): { code: string | null; rest: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const found = MARKER.exec(raw);
  if (!found) return { code: null, rest: raw };
  if (found[1] === "GIT_REMOTE") {
    const [code, ...output] = found[2].split("\n");
    return { code: code.trim(), rest: output.join("\n").trim() };
  }
  return { code: found[1].toLowerCase(), rest: found[2].trim() };
}

/** Prefixes whose tail is a name or a list worth reading in the sentence, not something git said. */
const NAMES = new Set([
  "branch_locked", "branch_in_worktree", "checkout_conflict", "merge_blocked", "merge_staged", "unresolved_conflicts", "stack_conflict", "stack_stale",
  "not_a_repo", "bare_repo", "unsafe_owner", "no_branch", "no_upstream", "no_remote", "invalid_name", "invalid_url",
  "secrets_found", "nothing_to_stash", "executable", "lfs_missing", "conflict_gone", "not_there", "repo_exists", "undo_stale",
]);

export function explain(error: unknown): Explained {
  const { code, rest } = errorCode(error);
  const key = `error.${code}` as TextKey;
  if (code && key in texts) {
    const named = NAMES.has(code);
    return { code, message: translate(key, { it: rest }), detail: named || !rest ? undefined : rest };
  }
  const lines = rest.trim().split("\n");
  // git ends with what went wrong, after saying what it was doing.
  const at = lines.find((line) => /^(fatal|error):/.test(line)) ?? lines[0];
  return { code, message: at.replace(/^(fatal|error): /, "") || translate("error.unknown"), detail: lines.length > 1 ? rest : undefined };
}
