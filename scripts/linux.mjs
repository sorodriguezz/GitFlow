// The Linux packages, built, installed and tried in Docker from any system.
//   node scripts/linux.mjs [arm64|x64] [--check]     --check runs every suite instead
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const arch = args.find((one) => !one.startsWith("--")) ?? (process.arch === "x64" ? "x64" : "arm64");
const [platform, triple] = { arm64: ["linux/arm64", "aarch64-unknown-linux-gnu"], x64: ["linux/amd64", "x86_64-unknown-linux-gnu"] }[arch] ?? [];
if (!platform) throw new Error("Uso: node scripts/linux.mjs [arm64|x64] [--check]");
const out = join(root, "artefactos");
mkdirSync(out, { recursive: true });
const goal = args.includes("--check") ? ["--target", "check"] : ["--target", "packages", "--output", `type=local,dest=${out}`];
const done = spawnSync("docker", ["buildx", "build", "--platform", platform, "--build-arg", `TRIPLE=${triple}`, "--progress", "plain", "-f", "scripts/linux.Dockerfile", ...goal, "."], { cwd: root, stdio: "inherit" });
rmSync(join(out, "tried"), { force: true });
process.exit(done.status ?? 1);
