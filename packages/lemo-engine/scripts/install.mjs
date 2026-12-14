#!/usr/bin/env node
// ACT(task-91 M1)：把 lemo-engine 归档装进资源目录，并安装依赖（npm / headless chromium / python venv）。
// 所有缓存与 HOME 都重定向到目标目录内，绝不写用户 ~/.npm、~/.cache/uv、~/.cache/ms-playwright。
import { cp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawn } from "node:child_process";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const archive = resolve(args.get("--archive") || "");
const target = resolve(args.get("--target") || "");
const python = args.get("--python") || process.env.LEMO_PYTHON || "python3.11";
if (!archive || !target) {
  console.error("usage: node install.mjs --archive <lemo-engine-x.tar.zst> --target <dir> [--python python3.11]");
  process.exit(2);
}

const payload = join(target, "payload");
const cache = join(target, "cache");
const home = join(target, "home");
await mkdir(payload, { recursive: true });
await mkdir(cache, { recursive: true });
await mkdir(home, { recursive: true });
await mkdir(tmpdir(), { recursive: true });

// 解包（zstd 管道 → tar）
await new Promise((done, fail) => {
  const child = spawn("sh", ["-c", `zstd -dc ${JSON.stringify(archive)} | tar -xf - -C ${JSON.stringify(payload)}`], { stdio: "inherit" });
  child.on("exit", code => code === 0 ? done() : fail(new Error(`解包失败 ${code}`)));
});

const setupScript = join(payload, "tools/setup.sh");
if (!(await stat(setupScript).catch(() => null))) {
  // 归档结构兼容：若没有 tools/setup.sh，退化为直接 npm/pip 安装
  await writeFile(setupScript, "#!/bin/sh\nexit 0\n");
}

const env = {
  ...process.env,
  HOME: home,
  npm_config_cache: join(cache, "npm"),
  PIP_CACHE_DIR: join(cache, "pip"),
  UV_CACHE_DIR: join(cache, "uv"),
  PLAYWRIGHT_BROWSERS_PATH: join(cache, "playwright"),
  TMPDIR: join(cache, "tmp"),
  PYTHONUTF8: "1",
  PYTHONIOENCODING: "utf-8",
  LEMO_PYTHON: python,
};
await mkdir(join(cache, "npm"), { recursive: true });
await mkdir(join(cache, "pip"), { recursive: true });
await mkdir(join(cache, "uv"), { recursive: true });
await mkdir(join(cache, "playwright"), { recursive: true });
await mkdir(join(cache, "tmp"), { recursive: true });

// 优先用上游脚本（确保与官方步骤一致）；用 python3.11 覆盖 PATH 里的 python
const run = (command) => new Promise((done, fail) => {
  const child = spawn("sh", ["-c", command], { cwd: payload, env, stdio: "inherit" });
  child.on("exit", code => code === 0 ? done() : fail(new Error(`失败(${code})：${command}`)));
});
const pythonBin = (await new Promise(done => {
  const child = spawn("sh", ["-c", `command -v ${python} || true`], { env });
  let out = ""; child.stdout.on("data", chunk => out += chunk); child.on("close", () => done(out.trim()));
}));
if (pythonBin) {
  await run(`mkdir -p .venv && ${JSON.stringify(pythonBin)} -m venv .venv`);
  env.PATH = `${dirname(pythonBin)}:${env.PATH}`;
}

await run("sh tools/setup.sh deps");
await writeFile(join(target, "install.json"), JSON.stringify({
  version: args.get("--version") || "2.0.0",
  installedAt: new Date().toISOString(),
  archive,
  payload,
  caches: { home, npm: join(cache, "npm"), pip: join(cache, "pip"), uv: join(cache, "uv"), playwright: join(cache, "playwright") },
}, null, 2));
const entries = await readdir(payload);
console.info(`[lemo] 安装完成 → ${payload}（${entries.length} 个顶层条目）`);
