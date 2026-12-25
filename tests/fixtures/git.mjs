import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** As git and GitFlow write a path, on Windows too. */
export const slashed = (path) => (process.platform === "win32" ? path.replaceAll("\\", "/") : path);

/**
 * Repositories made for a test and thrown away after it. Everything runs with a home, an identity and a
 * configuration of its own: nothing of the person's git is read, and nothing is ever sent anywhere.
 */
export class World {
  constructor(dir = realpathSync.native(mkdtempSync(join(tmpdir(), "gitflow-world-")))) {
    this.dir = dir = slashed(dir);
    this.home = join(dir, "home");
    mkdirSync(this.home, { recursive: true });
    this.config = join(this.home, ".gitconfig");
    writeFileSync(this.config, "[user]\n\tname = Ana Rojas\n\temail = ana@example.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n[protocol \"file\"]\n\tallow = always\n[gc]\n\tauto = 0\n");
    this.clock = Date.UTC(2026, 10, 2, 9, 0, 0) / 1000;
  }

  get env() {
    return {
      HOME: this.home, USERPROFILE: this.home, XDG_CONFIG_HOME: join(this.home, ".config"),
      GIT_CONFIG_GLOBAL: this.config, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: devNull,
      GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", GITFLOW_NO_SHELL_PATH: "1",
    };
  }

  /** Runs git and gives what it said. Fails with it when it does not go well, unless `allow` is set. */
  git(at, args, { allow = false, input, as, date } = {}) {
    const list = typeof args === "string" ? args.split(" ") : args;
    const [name, email] = as ?? [];
    const when = date ?? (this.clock += 1700);
    const stamp = `${when} -0300`;
    const once = () => execFileSync("git", list, {
      cwd: this.path(at), input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 28,
      // Looking at it takes no lock: the app may be writing at that very moment.
      env: { ...process.env, ...this.env, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", GIT_EDITOR: "true", GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp, ...(name && { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email }) },
    }).trimEnd();
    try {
      // The app has the index for a moment. One that is never let go still fails.
      for (let tries = 0; ; tries++) {
        try {
          return once();
        } catch (error) {
          if (tries >= 50 || !/index\.lock': File exists/.test(error.stderr ?? "")) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        }
      }
    } catch (error) {
      if (allow) return `${error.stdout ?? ""}${error.stderr ?? ""}`.trimEnd();
      throw new Error(`git ${list.join(" ")} (${at})\n${error.stdout ?? ""}${error.stderr ?? ""}`, { cause: error });
    }
  }

  path(at) {
    const plain = slashed(at);
    return plain.startsWith(this.dir) ? plain : slashed(join(this.dir, plain));
  }
  write(at, files) {
    for (const [name, content] of Object.entries(files)) {
      const file = join(this.path(at), name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
  }
  append(at, name, text) {
    appendFileSync(join(this.path(at), name), text);
  }
  commit(at, message, files = {}, options = {}) {
    this.write(at, files);
    this.git(at, "add -A");
    this.git(at, ["commit", "-q", "--allow-empty", "-m", message], options);
    return this.git(at, "rev-parse HEAD");
  }
  init(at) {
    mkdirSync(this.path(at), { recursive: true });
    this.git(at, "init -q -b main");
    return this.path(at);
  }
  bare(at) {
    mkdirSync(this.path(at), { recursive: true });
    this.git(at, "init -q --bare -b main");
    return this.path(at);
  }
  clone(from, to) {
    this.git(".", ["clone", "-q", this.path(from), this.path(to)]);
    return this.path(to);
  }
  remove() {
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
