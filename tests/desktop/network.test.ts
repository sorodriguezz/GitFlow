import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type * as D from "../../src/types/domain";
import { bench, refusal } from "./bench";
import { launch, newProfile } from "./driver";
import { pause } from "./ui";

/** Remotes, several copies of the same work, and several repositories at once. Every server here is a folder. */
const on = bench();
const FETCH: D.FetchOptions = { remote: null, all: true, prune: true, automatic: false };
const LUIS = { as: ["Luis Vera", "luis@example.test"] };

/** A bare remote with `main`, and two clones of it. */
async function team(at: string) {
  const { world } = on;
  world.bare(`${at}.git`);
  world.clone(`${at}.git`, `${at}-2`);
  world.git(`${at}-2`, "checkout -q -b main", { allow: true });
  world.commit(`${at}-2`, "base", { "a.txt": "1\n" }, LUIS);
  world.git(`${at}-2`, "push -q -u origin main");
  world.clone(`${at}.git`, at);
  return { path: await on.open(at), mine: at, theirs: `${at}-2`, remote: `${at}.git` };
}
const branch = async (path: string, name: string) => (await on.snapshot(path)).branches.find((one) => one.name === name);

describe("publishing", () => {
  it("creates the branch where it said, and follows it", async () => {
    const { path, mine, remote } = await team("publicar");
    await on.call("create_branch", { repoPath: path, name: "feature/ñ", startPoint: null, switch: true });
    const tip = on.world.commit(mine, "mio", { "b.txt": "b\n" });
    const target = await on.call<D.PushTarget>("get_push_target", { repoPath: path, branch: "feature/ñ" });
    expect([target.remote, target.remoteRef, target.hasUpstream]).toEqual(["origin", "refs/heads/feature/ñ", false]);
    await on.call("git_push_branch", { repoPath: path, branch: "feature/ñ", remoteName: "origin" });
    expect(on.git(remote, ["rev-parse", "refs/heads/feature/ñ"])).toBe(tip);
    expect(await branch(path, "feature/ñ")).toMatchObject({ upstream: "origin/feature/ñ", ahead: 0, behind: 0 });
    expect(await on.call<D.PushCheck>("verify_push", { repoPath: path, branch: "feature/ñ" })).toEqual({ published: true, remoteOid: tip });
  });

  it("is refused when the remote moved, and nobody's work is written over", async () => {
    const { path, mine, theirs, remote } = await team("rechazo");
    const seen = on.world.commit(mine, "mio", { "b.txt": "b\n" });
    await on.call("git_push_branch", { repoPath: path, branch: "main", remoteName: null });
    // It is written again, as a rebase would.
    on.git(mine, ["commit", "-q", "--amend", "-m", "mio otra vez"]);
    expect(await refusal(on.call("git_push_branch", { repoPath: path, branch: "main", remoteName: null }))).toMatch(/^PUSH_REJECTED/);
    const plan = await on.call<D.ForcePlan>("plan_force_push", { repoPath: path, branch: "main" });
    expect([plan.remoteOid, plan.replaced.map((one) => one.id)]).toEqual([seen, [seen]]);
    const send = (expected: string, reviewed: string[]) => refusal(on.call("git_push_force_with_lease", { repoPath: path, branch: "main", localOid: plan.target.localOid, remoteOid: expected, reviewed }));
    // Not everything that goes was read.
    expect(await send(seen, [])).toMatch(/^[A-Z_]+: /);

    on.git(theirs, "pull -q");
    const other = on.world.commit(theirs, "de Luis", { "c.txt": "c\n" }, LUIS);
    on.git(theirs, "push -q");
    expect(await send(seen, [seen])).toMatch(/^GIT_REMOTE: stale_lease/);
    expect(on.git(remote, "rev-parse main")).toBe(other);
    // Not even when an automatic fetch already brought it: knowing it came is not having looked at it.
    await on.call("git_fetch", { repoPath: path, options: { ...FETCH, automatic: true } });
    expect(await send(seen, [seen])).toMatch(/^[A-Z_]+: /);
    expect(await send(other, [seen])).toMatch(/^[A-Z_]+: /);
    expect(on.git(remote, "rev-parse main")).toBe(other);
    const again = await on.call<D.ForcePlan>("plan_force_push", { repoPath: path, branch: "main" });
    expect(again.replaced.map((one) => one.id)).toEqual([other, seen]);
    await on.call("git_push_force_with_lease", { repoPath: path, branch: "main", localOid: again.target.localOid, remoteOid: again.remoteOid, reviewed: again.replaced.map((one) => one.id) });
    expect(on.git(remote, "rev-parse main")).toBe(on.git(mine, "rev-parse main"));
  });

  it("moves tags and branches of the server one by one", async () => {
    const { path, mine, remote } = await team("tags");
    await on.call("create_tag", { repoPath: path, name: "v1", oid: on.git(mine, "rev-parse HEAD"), message: "" });
    await on.call("create_tag", { repoPath: path, name: "v2", oid: on.git(mine, "rev-parse HEAD"), message: "Segunda" });
    await on.call("git_push_tag", { repoPath: path, remoteName: "origin", tag: "v2" });
    expect(on.git(remote, "tag")).toBe("v2");
    await on.call("git_push_all_tags", { repoPath: path, remoteName: "origin" });
    expect(on.git(remote, "tag")).toBe("v1\nv2");
    await on.call("git_delete_remote_tag", { repoPath: path, remoteName: "origin", tag: "v1" });
    expect([on.git(remote, "tag"), on.git(mine, "tag")]).toEqual(["v2", "v1\nv2"]);
    await on.call("create_branch", { repoPath: path, name: "sobra", startPoint: null, switch: false });
    await on.call("git_push_branch", { repoPath: path, branch: "sobra", remoteName: "origin" });
    await on.call("git_delete_remote_branch", { repoPath: path, remoteBranch: "origin/sobra", expected: on.git(mine, "rev-parse sobra") });
    expect([on.git(remote, "branch --list sobra"), on.git(mine, "branch --list sobra").trim()]).toEqual(["", "sobra"]);
  });
});

describe("bringing", () => {
  it("fetches without moving anything of one's own, and pulls the way that is asked", async () => {
    const { path, mine, theirs } = await team("traer");
    const base = on.git(mine, "rev-parse HEAD");
    const other = on.world.commit(theirs, "de Luis", { "c.txt": "c\n" }, LUIS);
    on.git(theirs, "push -q");
    await on.call("git_fetch", { repoPath: path, options: FETCH });
    expect([on.git(mine, "rev-parse HEAD"), on.git(mine, "rev-parse origin/main")]).toEqual([base, other]);
    expect(await branch(path, "main")).toMatchObject({ ahead: 0, behind: 1 });

    const own = on.world.commit(mine, "mio", { "b.txt": "b\n" });
    expect(await refusal(on.call("git_pull", { repoPath: path, mode: null, remember: false }))).toMatch(/^PULL_DIVERGED/);
    expect(await refusal(on.call("git_pull", { repoPath: path, mode: "ff_only", remember: false }))).toMatch(/^[A-Z_]+: /);
    expect(on.git(mine, "rev-parse HEAD")).toBe(own);
    await on.call("git_pull", { repoPath: path, mode: "rebase", remember: true });
    expect(on.git(mine, "log --format=%s")).toBe("mio\nde Luis\nbase");
    expect(on.git(mine, "config --global --get pull.rebase", { allow: true })).toBe("");

    on.world.commit(theirs, "mas de Luis", { "d.txt": "d\n" }, LUIS);
    on.git(theirs, "push -q");
    await on.call("git_pull", { repoPath: path, mode: "merge", remember: false });
    expect(on.git(mine, "rev-list --parents -1 HEAD").split(" ")).toHaveLength(3);
  });

  it("brings a branch that is not the current one, unless another worktree has it open", async () => {
    const { path, mine, theirs } = await team("otra");
    await on.call("create_branch", { repoPath: path, name: "aparte", startPoint: null, switch: true });
    const tip = on.world.commit(theirs, "de Luis", { "c.txt": "c\n" }, LUIS);
    on.git(theirs, "push -q");
    on.git(mine, ["worktree", "add", "-q", on.world.path("otra-wt"), "main"]);
    expect(await refusal(on.call("git_pull_branch", { repoPath: path, branch: "main" }))).toMatch(/^[A-Z_]+: /);
    expect(on.git(mine, "rev-parse main")).not.toBe(tip);
    await on.call("remove_worktree", { repoPath: path, target: on.world.path("otra-wt"), force: false });
    await on.call("git_pull_branch", { repoPath: path, branch: "main" });
    expect([on.git(mine, "rev-parse main"), on.git(mine, "branch --show-current")]).toEqual([tip, "aparte"]);
  });

  it("clones with its progress, and what is left half-way goes away when it is stopped", async () => {
    const { world, app } = on;
    world.init("grande");
    for (let i = 0; i < 5; i++) world.commit("grande", `c${i}`, Object.fromEntries(Array.from({ length: 60 }, (_, n) => [`f${n}.txt`, `${i} ${n}\n`.repeat(50)])));
    const seen: string[] = [];
    await app.relay(["git:progress"], (event) => seen.push(JSON.stringify(event.payload)));
    await on.call("git_clone", { url: `file://${world.path("grande")}`, dest: world.path("copia"), recursive: false });
    expect(on.git("copia", "rev-parse HEAD")).toBe(on.git("grande", "rev-parse HEAD"));
    expect(seen.length).toBeGreaterThan(0);
    // Over a folder with something in it, nothing is done.
    world.write("ocupada", { "mio.txt": "mio\n" });
    expect(await refusal(on.call("git_clone", { url: `file://${world.path("grande")}`, dest: world.path("ocupada"), recursive: false }))).not.toMatch(/^it was done/);
    expect(readFileSync(world.path("ocupada/mio.txt"), "utf8")).toBe("mio\n");
  });

  it("says apart what went wrong, and keeps the password of an address to itself", async () => {
    const { path } = await team("secreto");
    const secret = "clave-de-prueba-123";
    await on.call("add_remote", { repoPath: path, name: "roto", url: `https://ana:${secret}@127.0.0.1:9/x.git` });
    const said = [
      await refusal(on.call("git_fetch", { repoPath: path, options: { ...FETCH, remote: "roto", all: false } })),
      JSON.stringify((await on.snapshot(path)).remotes),
      JSON.stringify(await on.call("list_activity", { repoPath: null })),
    ];
    expect(said[0]).toMatch(/^[A-Z_]+: /);
    for (const text of said) expect(text).not.toContain(secret);
    // What git has is what was written: only what is shown is covered. Changing it starts from the whole of it.
    expect(await on.call("get_remote_url", { repoPath: path, name: "roto" })).toContain(secret);
    expect(on.git("secreto", "remote get-url roto")).toContain(secret);
  });
});

describe("several at once", () => {
  it("a slow push in one leaves the other free, and it can be stopped", async () => {
    if (process.platform === "win32") return;
    const a = await team("lento");
    const b = await team("rapido");
    const hook = on.world.path("lento.git/hooks/pre-receive");
    mkdirSync(on.world.path("lento.git/hooks"), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\nsleep 20\n");
    chmodSync(hook, 0o755);
    on.world.commit(a.mine, "mio", { "b.txt": "b\n" });
    const began = Date.now();
    const slow = refusal(on.call("git_push_branch", { repoPath: a.path, branch: "main", remoteName: null }));
    await pause(500);
    on.world.write(b.mine, { "a.txt": "2\n" });
    await on.call("stage_all", { repoPath: b.path });
    await on.commit(b.path, "Mientras tanto");
    await on.call("git_push_branch", { repoPath: b.path, branch: "main", remoteName: null });
    // In the slow one itself, looking and staging do not wait either.
    on.world.write(a.mine, { "a.txt": "2\n" });
    await on.call("stage_all", { repoPath: a.path });
    expect((await on.snapshot(a.path)).status.staged).toHaveLength(1);
    expect(Date.now() - began).toBeLessThan(10_000);
    expect(await on.call<string[]>("git_cancel", { repoPath: a.path })).toContain("push");
    // It may have arrived: it says so instead of saying it did not.
    expect(await slow).toMatch(/^GIT_REMOTE: push_unverified/);
    expect(await on.call<D.PushCheck>("verify_push", { repoPath: a.path, branch: "main" })).toMatchObject({ published: false });
  });

  it("two worktrees keep their index and their draft, and a branch in use is not touched from the other", async () => {
    const { path, mine } = await team("arboles");
    const side = on.world.path("arboles al lado");
    await on.call("add_worktree", { repoPath: path, target: side, branch: "lado", newBranch: true, startPoint: null });
    const opened = await on.call<D.Opened>("open_repo", { path: side });
    // It is the same repository: trusting one is trusting both.
    expect([opened.worktree, opened.trusted]).toEqual([true, true]);
    writeFileSync(join(side, "a.txt"), "lado\n");
    await on.call("stage_all", { repoPath: opened.path });
    await on.call("set_draft", { repoPath: opened.path, value: "del lado" });
    await on.call("set_draft", { repoPath: path, value: "de aqui" });
    expect([(await on.snapshot(path)).status.staged, (await on.snapshot(opened.path)).status.staged.length]).toEqual([[], 1]);
    expect([await on.call("get_draft", { repoPath: path }), await on.call("get_draft", { repoPath: opened.path })]).toEqual(["de aqui", "del lado"]);
    expect((await branch(path, "lado"))?.worktree).toBe(opened.path);
    for (const refused of [
      () => on.call("checkout_local_branch", { repoPath: path, name: "lado" }),
      () => on.call("delete_branch", { repoPath: path, name: "lado", isRemote: false }),
      () => on.call("remove_worktree", { repoPath: path, target: opened.path, force: false }),
    ]) expect(await refusal(refused())).not.toMatch(/^it was done/);
    expect(on.git(mine, "worktree list").split("\n")).toHaveLength(2);
    expect(existsSync(join(side, "a.txt"))).toBe(true);
  });

  it("tells the window what a terminal did, and not what an ignored file does", async () => {
    const { path, mine } = await team("vigia");
    const heard: string[] = [];
    await on.app.relay(["repo:changed"], (event) => heard.push((event.payload as D.RepoChange).repoPath));
    const wait = async (what: () => boolean) => { for (let i = 0; i < 60 && !what(); i++) await pause(50); return what(); };
    await on.call("start_watching", { repoPath: path });
    await pause(300);
    heard.length = 0;
    on.git(mine, "branch desde-fuera");
    expect(await wait(() => heard.includes(path))).toBe(true);
    on.world.write(mine, { ".gitignore": "salida/\n", "salida/a.txt": "1\n" });
    await pause(1_000);
    heard.length = 0;
    on.world.write(mine, { "salida/a.txt": "2\n", "salida/b.txt": "2\n" });
    await pause(700);
    expect(heard).toEqual([]);
    await on.call("stop_watching", { repoPath: path });
    on.git(mine, "branch otra-desde-fuera");
    await pause(700);
    expect(heard).toEqual([]);
  });
});

describe("submodules", () => {
  it("are told apart by the revision they should be on, and are only updated when asked", async () => {
    const { world } = on;
    world.init("pieza");
    const first = world.commit("pieza", "uno", { "p.txt": "1\n" });
    world.init("todo");
    world.commit("todo", "base", { "a.txt": "1\n" });
    world.git("todo", ["submodule", "add", "-q", world.path("pieza"), "pieza"]);
    world.commit("todo", "con pieza");
    world.git(".", ["clone", "-q", world.path("todo"), world.path("todo-2")]);
    const path = await on.open("todo-2");
    let [sub] = (await on.snapshot(path)).submodules;
    expect(sub).toMatchObject({ path: "pieza", initialized: false, recorded_oid: first });
    await on.call("git_submodule_update", { repoPath: path, path: "pieza", recursive: false });
    [sub] = (await on.snapshot(path)).submodules;
    expect(sub).toMatchObject({ initialized: true, checked_out_oid: first, out_of_sync: false });
    world.commit("todo-2/pieza", "dentro", { "p.txt": "2\n" });
    [sub] = (await on.snapshot(path)).submodules;
    expect(sub.out_of_sync).toBe(true);
  });
});

describe("living beside CodeFlow", () => {
  it("brings names and places from a copy of its data, and nothing else", async () => {
    const { world } = on;
    world.init("compartido");
    world.commit("compartido", "base", { "a.txt": "1\n" });
    world.git("compartido", "update-ref refs/codeflow/backups/1 HEAD");
    world.git("compartido", "config branch.main.codeflowLocked true");
    const file = world.path("codeflow.db");
    const { DatabaseSync } = await import("node:sqlite");
    const { readdirSync } = await import("node:fs");
    const seed = new DatabaseSync(file);
    seed.exec(`CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, icon TEXT, sort_order INTEGER);
      CREATE TABLE projects (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, local_path TEXT NOT NULL, sort_order INTEGER);
      INSERT INTO workspaces VALUES ('w', 'Trabajo', '#ff0000', NULL, 0);`);
    seed.prepare("INSERT INTO projects VALUES ('p', 'w', 'Compartido', ?, 0)").run(world.path("compartido"));
    seed.prepare("INSERT INTO projects VALUES ('q', 'w', 'Perdido', ?, 1)").run(world.path("no-existe"));
    seed.close();
    const before = [readFileSync(file).toString("base64"), readdirSync(world.dir).filter((one) => one.startsWith("codeflow")).join()];
    const app = await launch(newProfile(), world.env);
    const found = await app.invoke<D.ImportFound[]>("preview_codeflow", { file });
    expect(found).toMatchObject([{ workspace: "Trabajo", repos: [{ name: "Compartido", state: "new" }, { name: "Perdido", state: "gone" }] }]);
    expect((await app.invoke<D.Profile>("load_profile")).repos).toEqual([]);
    expect(await app.invoke("import_codeflow", { chosen: found.map((one) => ({ ...one, repos: one.repos.filter((repo) => repo.state === "new") })) })).toBe(1);
    const { repos } = await app.invoke<D.Profile>("load_profile");
    expect(repos.map((one) => one.name)).toEqual(["Compartido"]);
    // Again adds nothing, and it still has to be trusted.
    expect((await app.invoke<D.ImportFound[]>("preview_codeflow", { file }))[0].repos[0].state).toBe("here");
    const opened = await app.invoke<D.Opened>("open_repo", { path: repos[0].path });
    expect(opened.trusted).toBe(false);
    await app.invoke("trust_repo", { path: opened.path });
    const { branches } = await app.invoke<D.Snapshot>("get_snapshot", { repoPath: opened.path });
    expect(branches[0]).toMatchObject({ is_locked: true, lock_source: "codeflow" });
    expect(world.git("compartido", "for-each-ref refs/codeflow")).toContain("refs/codeflow/backups/1");
    expect([readFileSync(file).toString("base64"), readdirSync(world.dir).filter((one) => one.startsWith("codeflow")).join()]).toEqual(before);
    await app.quit();
  });

  it("finds the repositories of a folder, and forgetting one leaves it where it is", async () => {
    const { world } = on;
    for (const name of ["varios/uno", "varios/dos"]) { world.init(name); world.commit(name, "base", { "a.txt": "1\n" }); }
    world.write("varios/nada", { "x.txt": "x\n" });
    const { workspaces } = await on.call<D.Profile>("load_profile");
    const scan = await on.call<D.FolderScan>("scan_folder", { workspaceId: workspaces[0].id, path: world.path("varios") });
    expect(scan.repos.map((one) => one.name).sort()).toEqual(["dos", "uno"]);
    const repo = await on.call<D.Repo>("add_repo", { workspaceId: workspaces[0].id, path: scan.repos[0].path, name: null });
    expect((await on.call<D.Repo>("add_repo", { workspaceId: workspaces[0].id, path: scan.repos[0].path, name: null })).id).toBe(repo.id);
    await on.call("forget_repo", { id: repo.id });
    expect(existsSync(join(repo.path, ".git"))).toBe(true);
    renameSync(world.path("varios/uno"), world.path("varios/movido"));
    const [gone] = await on.call<D.RepoSummary[]>("summarize_repos", { paths: [world.path("varios/uno")] });
    expect(gone.error).toBeTruthy();
  });
});
