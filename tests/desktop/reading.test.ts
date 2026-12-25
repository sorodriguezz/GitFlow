import { describe, expect, it } from "vitest";
import type * as D from "../../src/types/domain";
import { ALL, bench, DIFF, refusal } from "./bench";

/** What the graph, the lists and the changes say, against what git says. Nothing here is trusted: reading needs no trust. */
const on = bench();
const look = (repoPath: string, view: Partial<D.GraphView> = {}, limit = 200, skip = 0, expected: string | null = null) =>
  on.call<D.CommitPage>("list_commits_page", { repoPath, view: { ...ALL, ...view }, skip, limit, expected });

/** Follows every line of the drawing from its commit down, and says which commits it joins. */
function edges(page: Pick<D.CommitPage, "commits" | "cells">): Set<string> {
  const found = new Set<string>();
  const open = new Map<number, string[]>();
  page.cells.forEach((cell, row) => {
    const me = page.commits[row].id;
    for (const lane of cell.up) for (const child of open.get(lane) ?? []) found.add(`${child} ${me}`);
    for (const lane of [...open.keys()]) if (!cell.pass.includes(lane)) open.delete(lane);
    for (const lane of cell.down) open.set(lane, [...(open.get(lane) ?? []), me]);
  });
  return found;
}
const parents = (at: string, args: string) =>
  new Set(on.git(at, args).split("\n").flatMap((line) => { const [me, ...of] = line.split(" "); return of.map((one) => `${me} ${one}`); }));

/** Branches that part and join, two roots, an octopus, a tag called like a branch, a stash. */
function tangle() {
  const { world } = on;
  if (on.world.git(".", "rev-parse --git-dir", { allow: true }) && !tangle.made) {
    tangle.made = true;
    world.init("nudo");
    const say = (message: string) => world.commit("nudo", message, { [`${message}.txt`]: `${message}\n` });
    say("raiz");
    say("a1");
    on.git("nudo", "checkout -q -b left");
    say("l1");
    say("l2");
    on.git("nudo", "checkout -q -b right main");
    say("r1");
    on.git("nudo", "checkout -q -b third main");
    say("t1");
    on.git("nudo", "checkout -q main");
    say("a2");
    on.git("nudo", ["merge", "-q", "--no-ff", "-m", "dos", "left"]);
    on.git("nudo", ["merge", "-q", "--no-ff", "-m", "pulpo", "right", "third"]);
    on.git("nudo", "checkout -q --orphan other");
    on.git("nudo", "rm -rfq .");
    say("otra-raiz");
    on.git("nudo", "checkout -q main");
    on.git("nudo", ["merge", "-q", "--allow-unrelated-histories", "-m", "une", "other"]);
    on.git("nudo", "tag left main~1");
    on.git("nudo", ["tag", "-a", "v1", "-m", "Primera", "right"]);
    world.append("nudo", "a1.txt", "algo\n");
    on.git("nudo", ["stash", "push", "-q", "-m", "a medias"]);
  }
  return world.path("nudo");
}
tangle.made = false;

describe("the graph", () => {
  it("draws the parents git has, and no other", async () => {
    const path = tangle();
    const page = await look(path, { noStashes: true });
    expect(new Set(page.commits.map((one) => one.id))).toEqual(new Set(on.git("nudo", "rev-list --branches --tags").split("\n")));
    expect(edges(page)).toEqual(parents("nudo", "rev-list --parents --branches --tags"));
    // Children always come before their parents.
    const row = new Map(page.commits.map((one, i) => [one.id, i]));
    for (const one of page.commits) for (const parent of one.parent_ids) expect(row.get(parent)!).toBeGreaterThan(row.get(one.id)!);
  });

  it("is the same page by page as all at once", async () => {
    const path = tangle();
    const whole = await look(path);
    const pages: D.CommitPage[] = [];
    for (let skip = 0; pages.length === 0 || pages.at(-1)!.has_more; skip += 3) pages.push(await look(path, {}, 3, skip, whole.sequence));
    expect(pages.flatMap((one) => one.commits.map((c) => c.id))).toEqual(whole.commits.map((one) => one.id));
    expect(pages.flatMap((one) => one.cells)).toEqual(whole.cells);
    // Something moved between two pages: the second says so, and nothing is mixed.
    on.git("nudo", "branch extra main~2");
    on.world.git("nudo", ["commit-tree", "main^{tree}", "-p", "extra", "-m", "nuevo"]);
    on.git("nudo", "checkout -q extra");
    on.world.commit("nudo", "mas");
    expect((await look(path, {}, 3, 3, whole.sequence)).stale).toBe(true);
    on.git("nudo", "checkout -q main");
    on.git("nudo", "branch -q -D extra");
  });

  it("tells a tag from the branch of the same name", async () => {
    const path = tangle();
    const { commits } = await look(path);
    const refs = commits.flatMap((one) => one.refs.map((ref) => `${ref.full} ${one.id}`));
    expect(refs).toContain(`refs/heads/left ${on.git("nudo", "rev-parse refs/heads/left")}`);
    expect(refs).toContain(`refs/tags/left ${on.git("nudo", "rev-parse refs/tags/left")}`);
    expect(refs).toContain(`refs/tags/v1 ${on.git("nudo", "rev-parse v1^{commit}")}`);
  });

  it("hides and isolates without touching anything", async () => {
    const path = tangle();
    const before = on.git("nudo", "for-each-ref");
    const solo = await look(path, { solo: ["refs/heads/right"], noStashes: true });
    expect(solo.commits.map((one) => one.id)).toEqual(on.git("nudo", "rev-list --topo-order refs/heads/right").split("\n"));
    const hidden = await look(path, { hidden: ["refs/heads/main", "refs/tags/"], noStashes: true });
    expect(new Set(hidden.commits.map((one) => one.id))).toEqual(new Set(on.git("nudo", "rev-list refs/heads/left refs/heads/right refs/heads/third refs/heads/other").split("\n")));
    const first = await look(path, { currentOnly: true, firstParent: true, noStashes: true });
    expect(first.commits.map((one) => one.id)).toEqual(on.git("nudo", "rev-list --first-parent HEAD").split("\n"));
    expect(on.git("nudo", "for-each-ref")).toBe(before);
  });

  it("marks what a search leaves out between two results", async () => {
    const path = tangle();
    const filter: D.LogFilter = { text: "raiz", hash: null, path: null, author: null, since: null, until: null };
    const ends = await on.call<D.SearchResult>("search_commits", { id: "s1", repoPath: path, view: ALL, filter: { ...filter, text: null, path: "a1.txt" }, limit: 100, within: null });
    expect(new Set(ends.commits.map((one) => one.id))).toContain(on.git("nudo", "log --format=%H -1 --grep=^a1$ main"));
    const roots = await on.call<D.SearchResult>("search_commits", { id: "s2", repoPath: path, view: { ...ALL, noStashes: true }, filter, limit: 100, within: null });
    expect(roots.commits.map((one) => one.summary).sort()).toEqual(["otra-raiz", "raiz"]);
    expect(roots.edges).toEqual([]);
    const apart = await on.call<D.SearchResult>("search_commits", { id: "s3", repoPath: path, view: { ...ALL, noStashes: true }, filter: { ...filter, text: "r" }, limit: 100, within: null });
    const real = parents("nudo", "rev-list --parents --all");
    for (const edge of apart.edges) {
      expect(real.has(`${edge.from} ${edge.to}`)).toBe(!edge.omitted);
      expect(on.git("nudo", ["merge-base", "--is-ancestor", edge.to, edge.from], { allow: true })).toBe("");
    }
    expect(apart.edges.some((one) => one.omitted)).toBe(true);
  });

  it("opens an empty, a detached and a shallow repository", async () => {
    const empty = on.world.init("vacio");
    const nothing = await on.snapshot(empty);
    expect([nothing.status.current_branch, nothing.status.head_oid]).toEqual(["main", null]);
    expect((await look(empty)).commits).toEqual([]);

    tangle();
    on.git(".", ["clone", "-q", "--depth", "2", `file://${on.world.path("nudo")}`, on.world.path("corto")]);
    const short = await look(on.world.path("corto"));
    expect(new Set(short.commits.map((one) => one.id))).toEqual(new Set(on.git("corto", "rev-list --all").split("\n")));
    expect(new Set(short.commits.filter((one) => one.shallow).map((one) => one.id))).toEqual(new Set(on.git("corto", ["rev-parse", "--git-path", "shallow"]) && on.git("corto", ["show", "-s", "--format=%H", ...(await import("node:fs")).readFileSync(on.world.path("corto/.git/shallow"), "utf8").trim().split("\n")]).split("\n")));

    on.git("corto", "checkout -q --detach");
    const { status } = await on.snapshot(on.world.path("corto"));
    expect([status.is_detached, status.current_branch]).toEqual([true, null]);
  });
});

describe("the changes", () => {
  it("are told apart in HEAD, the index and the folder, as git does", async () => {
    const path = on.world.init("cambios");
    on.world.commit("cambios", "base", { "a.txt": "1\n2\n3\n", "viejo.txt": "uno\ndos\ntres\ncuatro\n", "quitar.txt": "x\n", "ñandú con espacio.txt": "a\n", "script.sh": "#!/bin/sh\n", ".gitignore": "*.log\n" });
    on.world.write("cambios", { "a.txt": "1\n2 b\n3\n" });
    on.git("cambios", "add a.txt");
    on.world.write("cambios", { "a.txt": "1\n2 b\n3 c\n", "ñandú con espacio.txt": "b\n", "nuevo/uno.txt": "n\n", "x.log": "no\n" });
    on.git("cambios", "mv viejo.txt nombre.txt");
    on.git("cambios", "rm -q quitar.txt");
    if (process.platform !== "win32") on.git("cambios", "update-index --chmod=+x script.sh");
    const { status } = await on.snapshot(path);
    const git = on.git("cambios", "diff --cached --name-status -M").split("\n").sort();
    expect(status.staged.map((one) => `${{ added: "A", modified: "M", deleted: "D", renamed: "R100", typechange: "T" }[one.status] ?? one.status}\t${one.old_path ? `${one.old_path}\t` : ""}${one.path}`).sort()).toEqual(git);
    expect(status.unstaged.map((one) => one.path).sort()).toEqual(on.git("cambios", ["-c", "core.quotepath=false", "diff", "--name-only"]).split("\n").sort());
    expect(status.untracked.map((one) => one.path)).toEqual(on.git("cambios", "ls-files --others --exclude-standard").split("\n"));

    const changes = await on.call<D.FileChanges>("list_changes", { repoPath: path, source: { kind: "staged" } });
    const numbers = on.git("cambios", "diff --cached --numstat -M").split("\n").map((line) => line.split("\t").slice(0, 2).map(Number));
    expect([changes.additions, changes.deletions]).toEqual([0, 1].map((i) => numbers.reduce((sum, one) => sum + one[i], 0)));
    if (process.platform !== "win32") expect(changes.files.find((one) => one.path === "script.sh")?.mode).toContain("100755");
  });

  it("are the ones of git between two revisions, straight or since they parted, and against each parent", async () => {
    const path = tangle();
    const names = async (source: D.DiffSource) => (await on.call<D.FileChanges>("list_changes", { repoPath: path, source })).files.map((one) => one.path).sort();
    expect(await names({ kind: "compare", from: "refs/heads/left", to: "refs/heads/right", mergeBase: false })).toEqual(on.git("nudo", "diff --name-only refs/heads/left refs/heads/right").split("\n"));
    expect(await names({ kind: "compare", from: "refs/heads/left", to: "refs/heads/right", mergeBase: true })).toEqual(on.git("nudo", "diff --name-only refs/heads/left...refs/heads/right").split("\n"));
    const merge = on.git("nudo", "rev-parse main~1");
    for (const parent of [1, 2, 3]) expect(await names({ kind: "commit", oid: merge, parent })).toEqual(on.git("nudo", `diff --name-only ${merge}^${parent} ${merge}`).split("\n"));
    const relation = await on.call<D.RefRelation>("compare_refs", { repoPath: path, from: "refs/heads/left", to: "refs/heads/right" });
    expect(relation.mergeBase).toBe(on.git("nudo", "merge-base refs/heads/left refs/heads/right"));
    expect(relation.onlyTo.map((one) => one.id)).toEqual(on.git("nudo", "rev-list refs/heads/left..refs/heads/right").split("\n"));
  });

  it("follow a file through its names, and say who wrote each line", async () => {
    const path = on.world.init("pasado");
    on.world.commit("pasado", "nace", { "uno.txt": "a\nb\nc\nd\ne\n" });
    on.git("pasado", "mv uno.txt dos.txt");
    on.world.commit("pasado", "cambia de nombre");
    on.world.commit("pasado", "crece", { "dos.txt": "a\nb\nc\nd\ne\nf\n" }, { as: ["Luis Vera", "luis@example.test"] });
    const past = await on.call<D.FileCommit[]>("file_history", { repoPath: path, relPath: "dos.txt", limit: 50 });
    expect(past.map((one) => one.id)).toEqual(on.git("pasado", "log --follow --format=%H -- dos.txt").split("\n"));
    expect(past.at(-1)!.path).toBe("uno.txt");
    expect(await on.call("file_at_revision", { repoPath: path, revision: past.at(-1)!.id, path: "uno.txt" })).toBe("a\nb\nc\nd\ne\n");
    const blame = await on.call<D.FileBlame>("get_file_blame", { repoPath: path, path: "dos.txt" });
    const mine = blame.hunks.flatMap((one) => Array<string>(one.line_count).fill(one.commit_id));
    expect(mine).toEqual(on.git("pasado", "blame -l --porcelain dos.txt").split("\n").filter((line) => /^[0-9a-f]{40} /.test(line)).map((line) => line.slice(0, 40)));
  });

  it("open a binary and show both sides of it", async () => {
    const path = on.world.init("binario");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(on.world.path("binario/foto.png"), Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
    on.world.commit("binario", "foto");
    writeFileSync(on.world.path("binario/foto.png"), Buffer.from("89504e470d0a1a0a0000000d4948445200", "hex"));
    const { diff } = await on.call<D.FileDiff>("get_file_diff", { repoPath: path, source: { kind: "unstaged" }, path: "foto.png", oldPath: null, options: DIFF });
    expect([diff?.binary, diff?.hunks]).toEqual([true, []]);
    const side = (which: string) => on.call<D.FileSide>("git_file_side", { repoPath: path, path: "foto.png", side: which });
    expect([(await side("HEAD")).size, (await side("WORKDIR")).size]).toEqual([16, 17]);
  });
});

describe("a repository nobody trusts", () => {
  it("is read whole and runs nothing", async () => {
    const path = on.world.init("ajeno");
    on.world.commit("ajeno", "uno", { "a.txt": "a\n", ".gitattributes": "*.txt filter=malo\n" });
    const mark = on.world.path("corrio");
    for (const [key, value] of [["core.fsmonitor", `touch ${mark}`], ["core.hooksPath", on.world.path("ganchos")], ["filter.malo.clean", `touch ${mark}; cat`], ["filter.malo.smudge", `touch ${mark}; cat`], ["diff.external", `touch ${mark}`], ["core.sshCommand", `touch ${mark}`]]) on.git("ajeno", ["config", key, value], { allow: true });
    on.world.write("ganchos", { "pre-commit": `#!/bin/sh\ntouch ${mark}\n`, "post-checkout": `#!/bin/sh\ntouch ${mark}\n` });
    const { chmodSync, existsSync, rmSync } = await import("node:fs");
    for (const hook of ["pre-commit", "post-checkout"]) chmodSync(on.world.path(`ganchos/${hook}`), 0o755);
    rmSync(mark, { force: true });
    on.world.write("ajeno", { "a.txt": "b\n" });
    const opened = await on.call<D.Opened>("open_repo", { path });
    expect(opened.trusted).toBe(false);
    const { status } = await on.snapshot(path);
    expect(status.unstaged.map((one) => one.path)).toEqual(["a.txt"]);
    await look(path);
    await on.call("list_changes", { repoPath: path, source: { kind: "unstaged" } });
    for (const refused of [
      () => on.commit(path, "no"),
      () => on.call("stage_files", { repoPath: path, paths: ["a.txt"] }),
      () => on.call("create_branch", { repoPath: path, name: "x", startPoint: null, switch: true }),
      () => on.call("git_fetch", { repoPath: path, options: { remote: null, all: true, prune: false, automatic: false } }),
      () => on.call("stash_save", { repoPath: path, message: null, includeUntracked: false, paths: [] }),
      () => on.call("discard_changes", { repoPath: path, paths: ["a.txt"], keep: false }),
    ]) expect(await refusal(refused())).toMatch(/^UNTRUSTED/);
    expect(existsSync(mark)).toBe(false);
    // git's own list of safe folders is not where this is written.
    expect(on.git("ajeno", "config --global --get-all safe.directory", { allow: true })).toBe("");
  });
});
