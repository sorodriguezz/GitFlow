import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type * as D from "../../src/types/domain";
import { bench, changed, refusal } from "./bench";

/** What the app writes: the index, commits, branches, conflicts and what is got back. git says how each thing ended. */
const on = bench();
const read = (path: string, file: string) => readFileSync(join(path, file), "utf8");
const lines = (repoPath: string, file_path: string, picked: D.DiffLine[], part: D.Part, keep = false) =>
  on.call<D.RecoveryCopy | null>("apply_lines", { repoPath, selection: { file_path, lines: picked }, part, keep });
const tree = (at: string) => `${on.git(at, "for-each-ref")}\n${on.git(at, "ls-files --stage")}\n${on.git(at, "status --porcelain=v2 -z")}\n${on.git(at, "diff")}`;

describe("staging a part", () => {
  const cases: [string, string, string, string][] = [
    ["plain", "a.txt", "uno\ndos\ntres\ncuatro\ncinco\n", "uno\nDOS\nnueva\ntres\ncuatro\nCINCO\n"],
    ["CRLF", "crlf.txt", "uno\r\ndos\r\ntres\r\ncuatro\r\ncinco\r\n", "uno\r\nDOS\r\nnueva\r\ntres\r\ncuatro\r\nCINCO\r\n"],
    ["no newline at the end", "corto.txt", "uno\ndos\ntres\ncuatro\ncinco", "uno\nDOS\nnueva\ntres\ncuatro\nCINCO"],
    ["a name with spaces, accents and brackets", "carpeta ñ/[a] más *.txt", "uno\ndos\ntres\ncuatro\ncinco\n", "uno\nDOS\nnueva\ntres\ncuatro\nCINCO\n"],
  ];
  it.each(cases)("commits only what was chosen: %s", async (name, file, before, after) => {
    if (process.platform === "win32" && file.includes("*")) return;
    const at = `partes-${cases.findIndex((one) => one[0] === name)}`;
    on.world.init(at);
    on.world.commit(at, "base", { [file]: before });
    on.world.write(at, { [file]: after });
    const path = await on.open(at);
    const end = before.includes("\r\n") ? "\r\n" : "\n";
    // Two lines of the first block go; the rest of it and the last line stay.
    const picked = changed(await on.hunks(path, file)).filter((one) => /^(dos|DOS)/.test(one.content));
    expect(picked).toHaveLength(2);
    await lines(path, file, picked, "stage");
    const wanted = before.replace(`dos${end}`, `DOS${end}`);
    expect(on.git(at, ["rev-parse", `:${file}`])).toBe(on.git(at, "hash-object --stdin", { input: wanted }));
    await on.commit(path, "Solo dos");
    expect(on.git(at, "status --porcelain=v1 -z")).toBe(` M ${file}\0`);
    expect(read(path, file)).toBe(after);
    // What is left is the difference between what was committed and the folder.
    expect(changed(await on.hunks(path, file)).map((one) => one.origin + one.content.trim()).sort()).toEqual(["+CINCO", "+nueva", "-cinco"].sort());
  });

  it("unstages and discards lines, and a file renamed and changed keeps both", async () => {
    on.world.init("mover");
    on.world.commit("mover", "base", { "viejo.txt": Array.from({ length: 20 }, (_, i) => `linea ${i}`).join("\n") + "\n" });
    const path = await on.open("mover");
    on.git("mover", "mv viejo.txt nuevo.txt");
    const text = read(path, "nuevo.txt");
    on.world.write("mover", { "nuevo.txt": text.replace("linea 3\n", "tres\n").replace("linea 17\n", "diecisiete\n") });
    await lines(path, "nuevo.txt", changed(await on.hunks(path, "nuevo.txt")).filter((one) => /tres|linea 3$/.test(one.content)), "stage");
    expect(on.git("mover", "status --porcelain=v1")).toBe("RM viejo.txt -> nuevo.txt");
    await on.call("stage_files", { repoPath: path, paths: ["nuevo.txt"] });
    const staged = await on.call<D.FileDiff>("get_file_diff", { repoPath: path, source: { kind: "staged" }, path: "nuevo.txt", oldPath: "viejo.txt", options: { context: 3, ignoreWhitespace: false, maxLines: null } });
    await lines(path, "nuevo.txt", changed(staged.diff!.hunks).filter((one) => /diecisiete|linea 17/.test(one.content)), "unstage");
    expect(on.git("mover", "diff")).toContain("+diecisiete");
    expect(on.git("mover", "diff --cached -M")).not.toContain("diecisiete");
    await lines(path, "nuevo.txt", changed(await on.hunks(path, "nuevo.txt")), "discard");
    expect(read(path, "nuevo.txt")).toBe(text.replace("linea 3\n", "tres\n"));
    expect(on.git("mover", "status --porcelain=v1")).toBe("R  viejo.txt -> nuevo.txt");
  });

  it("takes a block of a file that is new, renamed or gone", async () => {
    on.world.init("bloques");
    on.world.commit("bloques", "base", { "a.txt": Array.from({ length: 30 }, (_, i) => `linea ${i}`).join("\n") + "\n", "fuera.txt": "1\n2\n" });
    const path = await on.open("bloques");
    const block = (file: string, hunk: D.DiffHunkInfo, part: D.Part) => on.call("apply_hunk", { repoPath: path, hunk: { file_path: file, ...hunk }, part, contextLines: 3, keep: false });
    on.world.write("bloques", { "nuevo.txt": "n\n" });
    rmSync(join(path, "fuera.txt"));
    await block("nuevo.txt", (await on.hunks(path, "nuevo.txt"))[0], "stage");
    await block("fuera.txt", (await on.hunks(path, "fuera.txt"))[0], "stage");
    expect(on.git("bloques", "status --porcelain=v1")).toBe("D  fuera.txt\nA  nuevo.txt");
    on.git("bloques", "mv a.txt b.txt");
    on.world.write("bloques", { "b.txt": read(path, "b.txt").replace("linea 2\n", "dos\n").replace("linea 25\n", "veinticinco\n") });
    on.git("bloques", "add b.txt");
    const staged = await on.call<D.FileDiff>("get_file_diff", { repoPath: path, source: { kind: "staged" }, path: "b.txt", oldPath: "a.txt", options: { context: 3, ignoreWhitespace: false, maxLines: null } });
    expect(staged.diff!.hunks).toHaveLength(2);
    await block("b.txt", staged.diff!.hunks[0], "unstage");
    expect(on.git("bloques", "diff --cached -M --stat -- a.txt b.txt")).toContain("1 insertion(+), 1 deletion(-)");
    expect(on.git("bloques", "diff -- b.txt")).toContain("+dos");
  });

  it("does not put lines over something else because the numbers match", async () => {
    on.world.init("viejas");
    on.world.commit("viejas", "base", { "a.txt": "1\n2\n3\n4\n" });
    const path = await on.open("viejas");
    on.world.write("viejas", { "a.txt": "1\nDOS\n3\n4\n" });
    const picked = changed(await on.hunks(path, "a.txt"));
    // Another program writes in between.
    on.world.write("viejas", { "a.txt": "0\n1\nOTRA\n3\n4\n" });
    const before = tree("viejas");
    expect(await refusal(lines(path, "a.txt", picked, "stage"))).toMatch(/^[A-Z_]+: /);
    expect(await refusal(lines(path, "a.txt", picked, "discard"))).toMatch(/^[A-Z_]+: /);
    expect(tree("viejas")).toBe(before);
    expect(read(path, "a.txt")).toBe("0\n1\nOTRA\n3\n4\n");
  });

  it("keeps the permissions of a file", async () => {
    if (process.platform === "win32") return;
    on.world.init("permisos");
    on.world.commit("permisos", "base", { "run.sh": "#!/bin/sh\necho 1\necho 2\n" });
    const path = await on.open("permisos");
    chmodSync(join(path, "run.sh"), 0o755);
    on.world.write("permisos", { "run.sh": "#!/bin/sh\necho uno\necho dos\n" });
    await on.call("stage_files", { repoPath: path, paths: ["run.sh"] });
    expect(on.git("permisos", "ls-files --stage")).toMatch(/^100755 /);
    await on.commit(path, "Ejecutable");
    await on.call("checkout_detached", { repoPath: path, rev: "HEAD~1" });
    expect(statSync(join(path, "run.sh")).mode & 0o111).toBe(0);
    await on.call("checkout_local_branch", { repoPath: path, name: "main" });
    expect(statSync(join(path, "run.sh")).mode & 0o111).not.toBe(0);
  });
});

describe("a commit", () => {
  it("is refused when the branch, HEAD or the index are not the ones that were looked at", async () => {
    on.world.init("deriva");
    on.world.commit("deriva", "base", { "a.txt": "1\n" });
    const path = await on.open("deriva");
    on.world.write("deriva", { "a.txt": "2\n", "b.txt": "b\n" });
    on.git("deriva", "add a.txt");
    const { status } = await on.snapshot(path);
    const target: D.CommitTarget = { branch: status.current_branch, headOid: status.head_oid, indexVersion: status.index_version };
    const send = () => refusal(on.call("commit", { repoPath: path, request: { message: "x", amend: false, accepted: null, target } }));
    await on.call("set_draft", { repoPath: path, value: "Mi borrador" });
    on.git("deriva", "checkout -q -b otra");
    expect(await send()).toMatch(/^[A-Z_]+: /);
    on.git("deriva", "checkout -q main");
    on.git("deriva", "add b.txt");
    expect(await send()).toMatch(/^[A-Z_]+: /);
    on.git("deriva", "reset -q b.txt");
    on.world.git("deriva", ["commit", "-q", "--allow-empty", "--only", "-m", "de otra persona"]);
    expect(await send()).toMatch(/^[A-Z_]+: /);
    expect(on.git("deriva", "log --format=%s")).toBe("de otra persona\nbase");
    expect(on.git("deriva", "diff --cached --name-only")).toBe("a.txt");
    expect(await on.call("get_draft", { repoPath: path })).toBe("Mi borrador");
  });

  it("goes through the hooks: one that says no keeps the message and says why", async () => {
    if (process.platform === "win32") return;
    on.world.init("ganchos");
    on.world.commit("ganchos", "base", { "a.txt": "1\n" });
    const path = await on.open("ganchos");
    const hook = join(path, ".git/hooks/pre-commit");
    mkdirSync(join(path, ".git/hooks"), { recursive: true });
    writeFileSync(hook, "#!/bin/sh\necho 'faltan las pruebas' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    on.world.write("ganchos", { "a.txt": "2\n" });
    await on.call("stage_all", { repoPath: path });
    await on.call("set_draft", { repoPath: path, value: "Con gancho" });
    expect(await refusal(on.commit(path, "Con gancho"))).toContain("faltan las pruebas");
    expect(on.git("ganchos", "rev-list --count HEAD")).toBe("1");
    expect(await on.call("get_draft", { repoPath: path })).toBe("Con gancho");
    writeFileSync(hook, "#!/bin/sh\nexit 0\n");
    writeFileSync(join(path, ".git/hooks/commit-msg"), "#!/bin/sh\necho '\nRevisado: sí' >> \"$1\"\n");
    chmodSync(join(path, ".git/hooks/commit-msg"), 0o755);
    await on.commit(path, "Con gancho");
    expect(on.git("ganchos", "log -1 --format=%B")).toContain("Revisado: sí");
  });

  it("stops at a secret in what is staged, not in the folder, and never repeats it", async () => {
    on.world.init("secretos");
    on.world.commit("secretos", "base", { "a.txt": "1\n" });
    const path = await on.open("secretos");
    const key = ["AKIA", "Q3EGRNX7LTVBZ2WK"].join("");
    on.world.write("secretos", { "claves.env": `AWS_ACCESS_KEY_ID=${key}\n`, "a.txt": "2\n" });
    on.git("secretos", "add a.txt");
    expect((await on.call<D.SecretScan>("scan_staged_secrets", { repoPath: path })).hits).toEqual([]);
    on.git("secretos", "add claves.env");
    // Taken out of the folder, it is still in the index: that is what would be committed.
    on.world.write("secretos", { "claves.env": "AWS_ACCESS_KEY_ID=\n" });
    const scan = await on.call<D.SecretScan>("scan_staged_secrets", { repoPath: path });
    expect(scan.hits.map((one) => [one.file, one.line])).toEqual([["claves.env", 1]]);
    const said = [JSON.stringify(scan), await refusal(on.commit(path, "Claves"))];
    expect(said[1]).toMatch(/^[A-Z_]+: /);
    expect(on.git("secretos", "rev-list --count HEAD")).toBe("1");
    // An answer given for another index is worth nothing.
    on.world.write("secretos", { "a.txt": "3\n" });
    on.git("secretos", "add a.txt");
    expect(await refusal(on.commit(path, "Claves", { accepted: scan.indexVersion }))).toMatch(/^[A-Z_]+: /);
    const again = await on.call<D.SecretScan>("scan_staged_secrets", { repoPath: path });
    await on.commit(path, "Claves de ejemplo", { accepted: again.indexVersion });
    said.push(JSON.stringify(await on.call("list_activity", { repoPath: null })));
    for (const text of said) expect(text).not.toContain(key);
  });

  it("replaces the last one and is signed with SSH when git is told to", async () => {
    on.world.init("firma");
    on.world.commit("firma", "base", { "a.txt": "1\n" });
    const path = await on.open("firma");
    const { execFileSync } = await import("node:child_process");
    const key = on.world.path("llave");
    try {
      execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "ana@example.test", "-f", key]);
    } catch {
      return console.warn("ssh-keygen is not here: signing was not tried");
    }
    on.world.write(".", { firmantes: `ana@example.test ${readFileSync(`${key}.pub`, "utf8")}` });
    for (const [name, value] of [["gpg.format", "ssh"], ["user.signingkey", `${key}.pub`], ["commit.gpgsign", "true"], ["gpg.ssh.allowedSignersFile", on.world.path("firmantes")]]) on.git("firma", ["config", name, value]);
    on.world.write("firma", { "a.txt": "2\n" });
    await on.call("stage_all", { repoPath: path });
    await on.commit(path, "Firmado");
    expect(on.git("firma", "log -1 --format=%G?")).toBe("G");
    await on.commit(path, "Firmado y corregido", { amend: true });
    expect(on.git("firma", "log --format=%s%G?")).toBe("Firmado y corregidoG\nbaseN");
    const oid = on.git("firma", "rev-parse HEAD");
    expect(await on.call<D.Signature>("verify_signature", { repoPath: path, oid })).toMatchObject({ status: "good", signer: "ana@example.test" });
  });

  it("is told to ask for LFS when it is needed and is not there", async () => {
    on.world.init("lfs");
    on.world.commit("lfs", "base", { "a.txt": "1\n" });
    const path = await on.open("lfs");
    on.world.write("lfs", { ".gitattributes": "*.psd filter=lfs diff=lfs merge=lfs -text\n", "foto.psd": "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 12345\n" });
    const features = await on.call<D.RepoFeatures>("get_repo_features", { repoPath: path });
    expect(features.lfs).toBe(true);
    const side = await on.call<D.FileSide>("git_file_side", { repoPath: path, path: "foto.psd", side: "WORKDIR" });
    expect(side.lfs).toMatchObject({ size: 12345 });
    if (!features.lfs_available) expect(await refusal(on.call("git_lfs_pull", { repoPath: path }))).toMatch(/^LFS|LFS/);
  });
});

describe("conflicts", () => {
  /** `main` and `otra` change the same line; `otra` also changes a file that `main` deletes. */
  async function split(at: string) {
    on.world.init(at);
    on.world.commit(at, "base", { "a.txt": "1\n2\n3\n4\n5\n6\n7\n8\n9\n", "b.txt": "b\n", "c.txt": "c\n" });
    on.git(at, "checkout -q -b otra");
    on.world.commit(at, "de otra", { "a.txt": "1\nDOS otra\n3\n4\n5\n6\n7\nOCHO otra\n9\n", "b.txt": "b de otra\n" });
    on.git(at, "checkout -q main");
    on.git(at, "rm -q b.txt");
    on.world.commit(at, "de main", { "a.txt": "1\nDOS main\n3\n4\n5\n6\n7\nOCHO main\n9\n" });
    return on.open(at);
  }
  const operation = async (path: string) => (await on.snapshot(path)).operation;
  const settle = (repoPath: string, relPath: string, resolution: D.Resolution) => on.call("resolve_conflict", { repoPath, relPath, resolution });

  it("of a merge: each side has its name, one is left for later, and it goes on after starting again", async () => {
    const path = await split("fusion");
    expect(await on.call<D.MergeOutcome>("merge_branch", { repoPath: path, branchName: "refs/heads/otra", mode: "auto" })).toMatchObject({ status: "conflicts" });
    let now = await operation(path);
    expect([now.kind, now.conflicts.sort(), now.sides?.ours.role, now.sides?.ours.branch, now.sides?.theirs.role, now.sides?.theirs.branch]).toEqual(["merge", ["a.txt", "b.txt"], "current", "main", "incoming", "otra"]);
    const gone = await on.call<D.ConflictDetail>("get_conflict_detail", { repoPath: path, relPath: "b.txt" });
    expect([gone.kind, gone.ours_present, gone.theirs]).toEqual(["deleted_by_us", false, "b de otra\n"]);
    expect(await refusal(on.call("step_operation", { repoPath: path, action: "continue", message: null }))).toMatch(/^[A-Z_]+: /);
    const merged = await on.call<string>("get_conflict_merge_text", { repoPath: path, relPath: "a.txt" });
    expect(merged.match(/^<{7}/gm)).toHaveLength(2);
    await settle(path, "a.txt", { kind: "text", text: "1\nDOS los dos\n3\n4\n5\n6\n7\nOCHO los dos\n9\n" });
    // Another copy of the app finds it where it was left: it is git that knows.
    const { launch, newProfile } = await import("./driver");
    const other = await launch(newProfile(), on.world.env);
    const seen = await other.invoke<D.Snapshot>("get_snapshot", { repoPath: path });
    expect([seen.operation.kind, seen.operation.conflicts]).toEqual(["merge", ["b.txt"]]);
    await other.quit();
    await settle(path, "b.txt", { kind: "deleted" });
    await on.call("step_operation", { repoPath: path, action: "continue", message: null });
    now = await operation(path);
    expect(now.kind).toBeNull();
    expect(on.git("fusion", "rev-list --parents -1 HEAD").split(" ")).toHaveLength(3);
    expect([read(path, "a.txt").includes("los dos"), existsSync(join(path, "b.txt"))]).toEqual([true, false]);
  });

  it("of a rebase: what is rebuilt and what is repeated are told apart, and aborting leaves it as it was", async () => {
    const path = await split("rebase");
    const [before, main, otra] = [tree("rebase"), on.git("rebase", "rev-parse main"), on.git("rebase", "rev-parse otra")];
    expect(await refusal(on.call("rebase_onto", { repoPath: path, upstream: "refs/heads/otra", head: main, onto: otra, carry: [] }))).toMatch(/^OPERATION_CONFLICTS/);
    const now = await operation(path);
    expect([now.kind, now.sides?.ours.role, now.sides?.ours.branch, now.sides?.theirs.role, now.sides?.theirs.branch, now.sides?.theirs.oid]).toEqual(["rebase", "rebuilt", "otra", "replayed", "main", main]);
    // In a rebase git calls «ours» what is already on the new base.
    expect((await on.call<D.ConflictDetail>("get_conflict_detail", { repoPath: path, relPath: "a.txt" })).ours).toContain("DOS otra");
    await on.call("step_operation", { repoPath: path, action: "abort", message: null });
    expect((await operation(path)).kind).toBeNull();
    const kept = (text: string) => text.split("\n").filter((line) => !line.includes("refs/gitflow/backups/")).join("\n");
    expect(kept(tree("rebase"))).toBe(kept(before));
  });

  it("of a cherry-pick and of a revert", async () => {
    const path = await split("recoger");
    const otra = on.git("recoger", "rev-parse otra");
    expect(await refusal(on.call("apply_commits", { repoPath: path, oids: [otra], revert: false, options: { noCommit: false, mainline: null } }))).toMatch(/^OPERATION_CONFLICTS/);
    let now = await operation(path);
    expect([now.kind, now.sides?.theirs.oid]).toEqual(["cherry_pick", otra]);
    await settle(path, "a.txt", { kind: "side", side: "theirs" });
    await settle(path, "b.txt", { kind: "side", side: "theirs" });
    await on.call("step_operation", { repoPath: path, action: "continue", message: null });
    expect([on.git("recoger", "log -1 --format=%s"), read(path, "b.txt"), read(path, "a.txt").includes("DOS otra")]).toEqual(["de otra", "b de otra\n", true]);

    const old = on.git("recoger", "rev-parse HEAD~1");
    expect(await refusal(on.call("apply_commits", { repoPath: path, oids: [old], revert: true, options: { noCommit: false, mainline: null } }))).toMatch(/^OPERATION_CONFLICTS/);
    now = await operation(path);
    expect([now.kind, now.sides?.theirs.role]).toEqual(["revert", "parent"]);
    await on.call("step_operation", { repoPath: path, action: "abort", message: null });
    expect(on.git("recoger", "status --porcelain=v1")).toBe("");
  });

  it("of a stash keep the stash", async () => {
    const path = await split("guardado");
    on.world.write("guardado", { "a.txt": "1\nDOS sin confirmar\n3\n4\n5\n6\n7\n8\n9\n" });
    await on.call("stash_save", { repoPath: path, message: "a medias", includeUntracked: false, paths: [] });
    const [stash] = (await on.snapshot(path)).stashes;
    expect(stash.message).toBe("a medias");
    on.world.commit("guardado", "otra cosa", { "a.txt": "1\nDOS confirmado\n3\n4\n5\n6\n7\n8\n9\n" });
    expect(await on.call<D.StashOutcome>("stash_bring", { repoPath: path, oid: stash.oid, action: "pop" })).toMatchObject({ status: "conflicts", kept: true });
    expect(on.git("guardado", "stash list")).toContain("a medias");
  });
});

describe("an interactive rebase", () => {
  it("reorders, joins, renames and drops exactly what the plan says", async () => {
    on.world.init("plan");
    for (const name of ["base", "uno", "dos", "tres", "cuatro", "cinco"]) on.world.commit("plan", name, { [`${name}.txt`]: `${name}\n` });
    const path = await on.open("plan");
    const base = on.git("plan", "rev-parse HEAD~5");
    const plan = await on.call<D.PlanCommit[]>("rebase_plan", { repoPath: path, base });
    expect(plan.map((one) => one.summary)).toEqual(["uno", "dos", "tres", "cuatro", "cinco"]);
    const by = Object.fromEntries(plan.map((one) => [one.summary, one.id]));
    const head = on.git("plan", "rev-parse HEAD");
    const steps: D.RebaseStep[] = [
      { action: "pick", oid: by.dos, message: null },
      { action: "reword", oid: by.uno, message: "Uno, con \"comillas\", $HOME y ñ\n\nY un cuerpo." },
      { action: "fixup", oid: by.cinco, message: null },
      { action: "drop", oid: by.tres, message: null },
      { action: "pick", oid: by.cuatro, message: null },
    ];
    // A plan that forgets one would drop it in silence.
    expect(await refusal(on.call("rebase_interactive", { repoPath: path, base, steps: steps.slice(1), head, onto: null, carry: [] }))).toMatch(/^[A-Z_]+: /);
    await on.call("rebase_interactive", { repoPath: path, base, steps, head, onto: null, carry: [] });
    expect(on.git("plan", "log --format=%s")).toBe("cuatro\nUno, con \"comillas\", $HOME y ñ\ndos\nbase");
    expect(on.git("plan", "log -1 --skip=1 --format=%b")).toBe("Y un cuerpo.");
    expect(on.git("plan", "ls-files").split("\n").sort()).toEqual(["base.txt", "cinco.txt", "cuatro.txt", "dos.txt", "uno.txt"]);
    // The one looked at is not the one there is now.
    expect(await refusal(on.call("rebase_interactive", { repoPath: path, base, steps, head, onto: null, carry: [] }))).toMatch(/^[A-Z_]+: /);
  });

  it("does not flatten merges", async () => {
    on.world.init("conmerge");
    on.world.commit("conmerge", "base", { "a.txt": "1\n" });
    on.git("conmerge", "checkout -q -b lado");
    on.world.commit("conmerge", "lado", { "l.txt": "l\n" });
    on.git("conmerge", "checkout -q main");
    on.world.commit("conmerge", "recta", { "r.txt": "r\n" });
    on.git("conmerge", ["merge", "-q", "--no-ff", "-m", "une", "lado"]);
    const path = await on.open("conmerge");
    expect(await refusal(on.call("rebase_plan", { repoPath: path, base: "HEAD~2" }))).toMatch(/^REBASE_MERGES/);
  });
});

describe("getting things back", () => {
  it("undoes a commit with its changes staged, does it again, and refuses when something else happened", async () => {
    on.world.init("volver");
    on.world.commit("volver", "base", { "a.txt": "1\n" });
    const path = await on.open("volver");
    on.world.write("volver", { "a.txt": "2\n" });
    await on.call("stage_all", { repoPath: path });
    const made = await on.commit(path, "Un cambio");
    let { undo } = await on.snapshot(path);
    expect(undo).toMatchObject({ strategy: "soft", blocked: null });
    await on.call("undo_last_operation", { repoPath: path, expectedHead: undo!.head_oid });
    expect([on.git("volver", "log --format=%s"), on.git("volver", "diff --cached --name-only")]).toEqual(["base", "a.txt"]);
    const { redo } = await on.snapshot(path);
    await on.call("redo_last_operation", { repoPath: path, expectedHead: redo!.head_oid });
    expect(on.git("volver", "rev-parse HEAD")).toBe(made);
    expect(on.git("volver", "status --porcelain=v1")).toBe("");
    ({ undo } = await on.snapshot(path));
    // From a terminal, meanwhile.
    on.world.commit("volver", "de fuera", { "b.txt": "b\n" });
    const now = tree("volver");
    expect(await refusal(on.call("undo_last_operation", { repoPath: path, expectedHead: undo!.head_oid }))).toMatch(/^[A-Z_]+: /);
    expect(tree("volver")).toBe(now);
  });

  it("goes back to a place of the reflog and leaves another way back", async () => {
    on.world.init("reflog");
    on.world.commit("reflog", "uno", { "a.txt": "1\n" });
    const lost = on.world.commit("reflog", "dos", { "a.txt": "2\n" });
    const path = await on.open("reflog");
    await on.call("reset_to_commit", { repoPath: path, oid: on.git("reflog", "rev-parse HEAD~1"), mode: "hard", expectedHead: lost, keep: true });
    expect(read(path, "a.txt")).toBe("1\n");
    const entries = await on.call<D.ReflogEntry[]>("list_reflog", { repoPath: path, limit: 20 });
    expect(entries.map((one) => one.new_oid)).toEqual(on.git("reflog", "log -g --format=%H").split("\n"));
    await on.call("restore_reflog_entry", { repoPath: path, oid: lost });
    expect([on.git("reflog", "rev-parse HEAD"), read(path, "a.txt")]).toEqual([lost, "2\n"]);
    const backups = await on.call<D.BackupRef[]>("list_backups", { repoPath: path });
    expect(backups.every((one) => one.name.startsWith("refs/gitflow/backups/"))).toBe(true);
    expect(backups.map((one) => one.oid)).toContain(lost);
  });

  it("discards with a copy, says first what will have none, and brings the copy back", async () => {
    on.world.init("copias");
    on.world.commit("copias", "base", { "a.txt": "1\n", ".gitignore": "*.log\n" });
    const path = await on.open("copias");
    on.world.write("copias", { "a.txt": "cambiado\n", "nuevo.txt": "n\n", "x.log": "registro\n", ".env": `TOKEN=${["ghp", "Zk3v9QmT7LxW2rNb8YcD4sHf6JpG1aEuV5oR"].join("_")}\n` });
    const kept = await on.call<D.KeptFile[]>("preview_discard", { repoPath: path, paths: ["a.txt", "nuevo.txt", ".env"], staged: false });
    expect(Object.fromEntries(kept.map((one) => [one.path, [one.kind, one.missing]]))).toMatchObject({ "a.txt": [expect.any(String), null], "nuevo.txt": ["new", null], ".env": ["new", expect.any(String)] });
    const copy = await on.call<D.RecoveryCopy>("discard_changes", { repoPath: path, paths: ["a.txt", "nuevo.txt"], keep: true });
    expect([read(path, "a.txt"), existsSync(join(path, "nuevo.txt")), read(path, "x.log")]).toEqual(["1\n", false, "registro\n"]);
    // It does not write over what came after.
    on.world.write("copias", { "nuevo.txt": "otro\n" });
    const back = await on.call<D.RestoredFiles>("restore_recovery", { repoPath: path, id: copy.id, paths: [] });
    expect(read(path, "a.txt")).toBe("cambiado\n");
    expect(read(path, "nuevo.txt")).toBe("otro\n");
    expect(back.beside).toHaveLength(1);
    if (process.platform !== "win32") expect(statSync(on.app.profile).mode & 0o077).toBe(0);
  });
});

describe("protection", () => {
  it("holds a locked branch from any side, CodeFlow's locks too", async () => {
    on.world.init("cerrada");
    const base = on.world.commit("cerrada", "base", { "a.txt": "1\n" });
    const tip = on.world.commit("cerrada", "dos", { "a.txt": "2\n" });
    on.git("cerrada", "branch vieja");
    on.git("cerrada", "config branch.vieja.codeflowLocked true");
    const path = await on.open("cerrada");
    await on.call("set_branch_locked", { repoPath: path, name: "main", locked: true });
    expect(on.git("cerrada", "config branch.main.gitflowLocked")).toBe("true");
    on.world.write("cerrada", { "a.txt": "3\n" });
    on.git("cerrada", "add a.txt");
    const locks = (await on.snapshot(path)).branches.map((one) => [one.name, one.is_locked, one.lock_source]);
    expect(locks).toEqual(expect.arrayContaining([["main", true, "own"], ["vieja", true, "codeflow"]]));
    for (const refused of [
      () => on.commit(path, "no"),
      () => on.call("reset_to_commit", { repoPath: path, oid: base, mode: "soft", expectedHead: tip, keep: false }),
      () => on.call("delete_branch", { repoPath: path, name: "vieja", isRemote: false }),
      () => on.call("merge_branch", { repoPath: path, branchName: "refs/heads/vieja", mode: "no_ff" }),
      () => on.call("apply_commits", { repoPath: path, oids: [tip], revert: true, options: { noCommit: false, mainline: null } }),
    ]) expect(await refusal(refused())).toMatch(/^BRANCH_LOCKED/);
    expect(on.git("cerrada", "rev-parse main")).toBe(tip);
    // It can take another name, and the padlock goes with it.
    await on.call("rename_branch", { repoPath: path, name: "main", newName: "principal" });
    expect((await on.snapshot(path)).branches.find((one) => one.name === "principal")?.is_locked).toBe(true);
    // What CodeFlow wrote stays as it was.
    await on.call("set_branch_locked", { repoPath: path, name: "vieja", locked: false });
    expect(on.git("cerrada", "config branch.vieja.codeflowLocked")).toBe("true");
  });

  it("does not run what a name or an address says", async () => {
    on.world.init("nombres");
    on.world.commit("nombres", "base", { "a.txt": "1\n" });
    const path = await on.open("nombres");
    const mark = on.world.path("ejecutado");
    for (const bad of [`--upload-pack=touch ${mark}`, `-x`, `$(touch ${mark})`, `a; touch ${mark}`]) {
      await refusal(on.call("create_branch", { repoPath: path, name: bad, startPoint: null, switch: false }));
      await refusal(on.call("checkout_detached", { repoPath: path, rev: bad }));
      await refusal(on.call("merge_branch", { repoPath: path, branchName: bad, mode: "auto" }));
      await refusal(on.call("git_clone", { url: bad, dest: on.world.path("clon"), recursive: false }));
    }
    expect(await refusal(on.call("git_clone", { url: `ext::sh -c "touch ${mark}"`, dest: on.world.path("clon"), recursive: false }))).not.toMatch(/^it was done/);
    expect(existsSync(mark)).toBe(false);
    rmSync(on.world.path("clon"), { recursive: true, force: true });
    for (const outside of ["../fuera.txt", "/etc/hosts", ".git/config"]) {
      expect(await refusal(on.call("discard_changes", { repoPath: path, paths: [outside], keep: false }))).not.toMatch(/^it was done: \{/);
      expect(await refusal(on.call("resolve_conflict", { repoPath: path, relPath: outside, resolution: { kind: "text", text: "x" } }))).not.toMatch(/^it was done/);
    }
    expect(on.git("nombres", "branch --list").split("\n")).toHaveLength(1);
  });

  it("leaves a lock of git's where it is", async () => {
    on.world.init("candado");
    on.world.commit("candado", "base", { "a.txt": "1\n" });
    const path = await on.open("candado");
    on.world.write("candado", { "a.txt": "2\n" });
    const lock = join(path, ".git/index.lock");
    writeFileSync(lock, "");
    expect(await refusal(on.call("stage_all", { repoPath: path }))).not.toMatch(/^it was done/);
    expect(existsSync(lock)).toBe(true);
    rmSync(lock);
    await on.call("stage_all", { repoPath: path });
    expect(on.git("candado", "status --porcelain=v1")).toBe("M  a.txt");
  });
});

describe("the other tools", () => {
  it("finds the commit that broke it and goes back to the branch", async () => {
    on.world.init("mitad");
    for (let i = 1; i <= 12; i++) on.world.commit("mitad", `c${i}`, { "n.txt": `${i}\n` });
    const path = await on.open("mitad");
    const [good, bad] = [on.git("mitad", "rev-parse HEAD~11"), on.git("mitad", "rev-parse HEAD")];
    await on.call("bisect", { repoPath: path, step: { kind: "start", verdict: "bad", rev: bad } });
    await on.call("bisect", { repoPath: path, step: { kind: "mark", verdict: "good", rev: good } });
    let { bisect } = await on.snapshot(path);
    for (let i = 0; i < 6 && !bisect.first_bad; i++) {
      expect(on.git("mitad", "rev-parse HEAD")).toBe(bisect.candidate);
      await on.call("bisect", { repoPath: path, step: { kind: "mark", verdict: Number(read(path, "n.txt")) >= 8 ? "bad" : "good", rev: null } });
      ({ bisect } = await on.snapshot(path));
    }
    expect(on.git("mitad", ["log", "-1", "--format=%s", bisect.first_bad!])).toBe("c8");
    await on.call("bisect", { repoPath: path, step: { kind: "reset" } });
    expect([on.git("mitad", "branch --show-current"), (await on.snapshot(path)).bisect.active]).toEqual(["main", false]);
  });

  it("writes a patch git can apply", async () => {
    on.world.init("parche");
    on.world.commit("parche", "base", { "a.txt": "1\n" });
    const oid = on.world.commit("parche", "Añadir ñ", { "a.txt": "1\nñ\n", "b c.txt": "b\n" });
    const path = await on.open("parche");
    const file = on.world.path("uno.patch");
    await on.app.choose(file);
    expect(await on.call("save_patch", { repoPath: path, oid })).toBe(file);
    on.git("parche", "checkout -q -b aqui HEAD~1");
    on.git("parche", ["am", "-q", file]);
    expect(on.git("parche", "rev-parse HEAD^{tree}")).toBe(on.git("parche", "rev-parse main^{tree}"));
    expect(on.git("parche", "log -1 --format=%s")).toBe("Añadir ñ");
  });

  it("keeps a rule to itself or shares it, after showing what it hides", async () => {
    on.world.init("reglas");
    on.world.commit("reglas", "base", { "a.txt": "1\n" });
    const path = await on.open("reglas");
    on.world.write("reglas", { "x.log": "x\n", "y.tmp": "y\n" });
    const own = await on.call<D.IgnorePreview>("preview_ignore", { repoPath: path, pattern: "*.log", shared: false });
    expect(own.hides).toEqual(["x.log"]);
    expect(on.git("reglas", "status --porcelain=v1")).toContain("x.log");
    await on.call("add_ignore_rule", { repoPath: path, pattern: "*.log", shared: false, before: own.before });
    expect([on.git("reglas", "status --porcelain=v1"), existsSync(join(path, ".gitignore"))]).toEqual(["?? y.tmp", false]);
    const shared = await on.call<D.IgnorePreview>("preview_ignore", { repoPath: path, pattern: "*.tmp", shared: true });
    await on.call("add_ignore_rule", { repoPath: path, pattern: "*.tmp", shared: true, before: shared.before });
    expect(on.git("reglas", "status --porcelain=v1")).toBe("?? .gitignore");
  });
});
