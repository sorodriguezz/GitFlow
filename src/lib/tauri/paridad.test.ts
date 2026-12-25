import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * `docs/paridad-git.md` is only worth something while it is true: it names each of the 105 git commands of
 * CodeFlow once, what it sends one to exists, and somebody can reach it from the window.
 */
const root = fileURLToPath(new URL("../../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");
const doc = read("docs/paridad-git.md");
const rows = [...doc.matchAll(/^\| (`[^|]*) \| (Heredado|Mejorado|Excluido) \| ([^|]*) \|/gm)].map(([, from, decision, to]) => ({ from: names(from), decision, to: names(to) }));
const fresh = [...doc.slice(doc.indexOf("## Nuevo")).split("\n## ")[1].matchAll(/^\| [^`|]+ \| (`[^|]*) \|/gm)].flatMap(([, to]) => names(to));
function names(cell: string) { return [...cell.matchAll(/`(\w+)`/g)].map(([, name]) => name); }

const GIT_OPS = `init_repository get_status list_commits list_unpushed_commits list_commits_page list_branches create_branch
delete_branch branch_unmerged_count set_branch_locked checkout_local_branch checkout_detached checkout_remote_tracking
track_remote_branch rename_branch reset_to_commit get_revisions_diff format_patch file_history head_commit_message amend_commit
revert_commit cherry_pick_commit get_file_blame rebase_plan rebase_interactive rebase_onto list_tags create_tag delete_tag
git_push_tag git_push_all_tags git_delete_remote_tag list_stashes stash_save stash_apply stash_pop stash_drop rename_stash
get_working_diff get_staged_diff get_file_diff file_at_revision get_commit_diff get_commit_file_diff quick_diff_base git_file_side
stage_file stage_all unstage_file unstage_all discard_file_changes discard_all_changes stage_hunk unstage_hunk discard_hunk
stage_lines unstage_lines discard_lines commit get_git_identity set_git_identity set_repo_git_identity git_lfs_pull git_lfs_track
get_repo_features list_remotes set_remote_url add_remote remove_remote git_clone git_cancel_remote_op git_fetch git_pull git_pull_with
git_fetch_branch git_pull_branch git_push git_push_branch git_push_force_with_lease git_delete_remote_branch merge_branch
resolve_conflict_side mark_conflict_resolved get_operation_state continue_operation abort_operation get_conflict_detail
get_conflict_merge_text resolve_conflict_with_text resolve_conflict_deleted list_reflog get_undo_plan undo_last_operation
restore_reflog_entry list_submodules git_submodule_update list_worktrees add_worktree remove_worktree prune_worktrees
get_bisect_state bisect_start bisect_mark bisect_reset`.split(/\s+/);

const list = read("src-tauri/src/lib.rs").split("generate_handler![")[1].split("]")[0];
const registered = [...list.matchAll(/::(\w+),/g)].map(([, name]) => name);
const wrappers = new Map([...read("src/lib/tauri/commands.ts").matchAll(/export const (\w+) =[^\n]*?invoke\("(\w+)"/g)].map(([, name, command]) => [command, name]));
const sources = (readdirSync(join(root, "src"), { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.ts$|[\\/]tauri[\\/]commands\.ts$/.test(file))
  .map((file) => read(join("src", file)));

describe("the parity table", () => {
  it("names each of the 105 commands of CodeFlow once", () => {
    expect(GIT_OPS).toHaveLength(105);
    const named = rows.flatMap((row) => row.from);
    expect(GIT_OPS.filter((name) => named.filter((one) => one === name).length !== 1)).toEqual([]);
  });

  it("sends one to commands that exist", () => {
    expect([...rows.flatMap((row) => row.to), ...fresh].filter((name) => !registered.includes(name))).toEqual([]);
    expect(rows.filter((row) => (row.decision === "Excluido") !== (row.to.length === 0))).toEqual([]);
  });

  it("leaves no command without somebody in the window that calls it", () => {
    const silent = registered.filter((command) => {
      const name = wrappers.get(command);
      return !name || !sources.some((text) => new RegExp(`\\bgit\\.${name}\\b|\\b${name}\\(|\\{[^}]*\\b${name}\\b[^}]*\\} from "[^"]*tauri/commands"`).test(text));
    });
    expect(silent).toEqual([]);
  });
});
