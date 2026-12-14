import { mkdir, rm, stat } from "@lumo/file";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// ACT(task-91 M2)：lemo-engine 装依赖（与 Spike 步骤一致）：npm install + headless chromium + Python venv。
// 所有缓存/HOME 重定向到资源目录，绝不写用户目录；安装过程通过 onPhase 回传阶段给 UI。
export type InstallPhase = (phase: string) => void;

async function run(command: string[], cwd: string, env: Record<string, string>, signal: AbortSignal | undefined, onPhase: InstallPhase, label: string) {
  const child = Bun.spawn(command, { cwd, env, signal, stdout: "pipe", stderr: "pipe" });
  const decoder = new TextDecoder();
  const consume = async (stream: ReadableStream<Uint8Array> | null) => {
    if (!stream) return;
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true });
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (trimmed) onPhase(`${label}：${trimmed.slice(0, 160)}`);
      }
    }
  };
  await Promise.all([consume(child.stdout as ReadableStream<Uint8Array>), consume(child.stderr as ReadableStream<Uint8Array>)]);
  const code = await child.exited;
  if (code !== 0) throw new Error(`${label} 失败（退出码 ${code}）`);
}

function findPython(): string | undefined {
  for (const candidate of ["python3.12", "python3.13", "python3.11", "python3"]) {
    try {
      const probe = Bun.spawnSync([candidate, "-c", "import sys; sys.exit(0 if sys.version_info >= (3,11) else 1)"], { stdout: "ignore", stderr: "ignore" });
      if (probe.exitCode === 0) return candidate;
    } catch { /* 继续找 */ }
  }
  return undefined;
}

export async function installLemoEngine(payloadDirectory: string, signal: AbortSignal | undefined, onPhase: InstallPhase): Promise<Record<string, string>> {
  const base = dirname(payloadDirectory);
  const cache = join(base, "cache");
  const paths = {
    home: join(cache, "home"),
    npm: join(cache, "npm"),
    pip: join(cache, "pip"),
    uv: join(cache, "uv"),
    playwright: join(cache, "playwright"),
    tmp: join(cache, "tmp"),
  };
  for (const path of Object.values(paths)) await mkdir(path, { recursive: true, mode: 0o700 });
  if (!existsSync(join(payloadDirectory, "package.json"))) throw new Error("引擎归档缺少 package.json（归档内容不对）");
  const python = findPython();
  onPhase(python ? `检测到 Python：${python}` : "未检测到 Python 3.11+（将尝试 uv）");
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => typeof value === "string")) as Record<string, string>,
    HOME: paths.home,
    npm_config_cache: paths.npm,
    PIP_CACHE_DIR: paths.pip,
    UV_CACHE_DIR: paths.uv,
    PLAYWRIGHT_BROWSERS_PATH: paths.playwright,
    TMPDIR: paths.tmp,
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
  };
  if (python) {
    // sh 版的 tools/setup.sh 会自己找 python3.11+；把 3.11 放到 PATH 最前
    const where = Bun.spawnSync(["sh", "-c", `command -v ${python}`], { env }).stdout.toString().trim();
    if (where) env.PATH = `${dirname(where)}:${env.PATH}`;
  }
  const setup = join(payloadDirectory, "tools/setup.sh");
  if (!existsSync(setup)) throw new Error("引擎归档缺少 tools/setup.sh（归档内容不对）");
  await mkdir(paths.tmp, { recursive: true });
  await run(["sh", "tools/setup.sh", "deps"], payloadDirectory, env, signal, onPhase, "安装依赖");
  const nodeModules = await stat(join(payloadDirectory, "node_modules")).catch(() => null);
  const venv = await stat(join(payloadDirectory, ".venv")).catch(() => null);
  if (!nodeModules || !venv) throw new Error("依赖安装后缺少 node_modules 或 .venv，安装未完成");
  const chromium = await stat(join(paths.playwright)).catch(() => null);
  if (!chromium) throw new Error("无头 Chromium 未安装成功");
  // 安装缓存（npm/pip/uv）不再需要；Chromium 保留（渲染运行时要用），可省约 150MB。
  await rm(paths.npm, { recursive: true, force: true }).catch(() => undefined);
  await rm(paths.pip, { recursive: true, force: true }).catch(() => undefined);
  await rm(paths.uv, { recursive: true, force: true }).catch(() => undefined);
  for (const path of [paths.npm, paths.pip, paths.uv]) await mkdir(path, { recursive: true, mode: 0o700 }).catch(() => undefined);
  onPhase("依赖安装完成（node_modules + venv + chromium）");
  return paths;
}
