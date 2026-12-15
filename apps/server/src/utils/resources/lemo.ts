import { mkdir, rm, stat } from "@lumo/file";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// ACT(task-91 M2/M3)：lemo-engine 装依赖。只装渲染必需的三样：
//   1) node_modules（playwright-core + three）
//   2) headless Chromium（渲染器自带浏览器）
//   3) 不需要 Python venv —— Lumo 的渲染管线只用「画面渲染 + 我们自己的 ffmpeg mux」，
//      不跑 lemo 的 TTS/音乐/联系表 python 脚本；这样可省 193MB，且不要求用户机器有 Python。
// 所有缓存/HOME 重定向到资源目录，绝不写用户目录；安装阶段通过 onPhase 回传 UI。

export type InstallPhase = (phase: string) => void;

async function run(command: string[], cwd: string, env: Record<string, string>, signal: AbortSignal | undefined, onPhase: InstallPhase, label: string) {
  // ACT：Windows 的 npm 是 npm.cmd，Bun.spawn 不能直接执行 .cmd → 用 cmd.exe /c 包装。
  const resolved = process.platform === "win32" && /\.cmd$/i.test(command[0]!)
    ? ["cmd.exe", "/d", "/s", "/c", command.map(item => /\s/.test(item) ? `"${item}"` : item).join(" ")]
    : command;
  const child = Bun.spawn(resolved, { cwd, env, signal, stdout: "pipe", stderr: "pipe" });
  const decoder = new TextDecoder();
  const consume = async (stream: ReadableStream<Uint8Array> | null) => {
    if (!stream) return;
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true });
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (trimmed) onPhase(`${label}：${trimmed.slice(0, 140)}`);
      }
    }
  };
  await Promise.all([consume(child.stdout as ReadableStream<Uint8Array>), consume(child.stderr as ReadableStream<Uint8Array>)]);
  const code = await child.exited;
  if (code !== 0) throw new Error(`${label} 失败（退出码 ${code}）`);
}

export async function installLemoEngine(payloadDirectory: string, signal: AbortSignal | undefined, onPhase: InstallPhase): Promise<Record<string, string>> {
  const base = dirname(payloadDirectory);
  const cache = join(base, "cache");
  const paths = {
    home: join(cache, "home"),
    npm: join(cache, "npm"),
    playwright: join(cache, "playwright"),
    tmp: join(cache, "tmp"),
  };
  for (const path of Object.values(paths)) await mkdir(path, { recursive: true, mode: 0o700 });
  if (!existsSync(join(payloadDirectory, "package.json"))) throw new Error("引擎归档缺少 package.json（归档内容不对）");
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => typeof value === "string")) as Record<string, string>,
    HOME: paths.home,
    npm_config_cache: paths.npm,
    PLAYWRIGHT_BROWSERS_PATH: paths.playwright,
    TMPDIR: paths.tmp,
  };
  // ACT：Windows 上打包后的 Lumo 不带 Node/npm，需要系统 Node；缺了给可操作错误而不是静默失败。
  const nodeBinary = Bun.which(process.platform === "win32" ? "node.exe" : "node");
  if (!nodeBinary) throw new Error("lemo 引擎安装需要系统 Node.js（≥18）。请安装 Node.js 后重试；已下载的文件会保留，重试可续传。");
  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  if (!Bun.which(npmCommand)) throw new Error("lemo 引擎安装需要 npm。请安装 Node.js（含 npm）后重试。");
  onPhase("安装 Node 依赖（playwright-core、three）…");
  await run([npmCommand, "install", "--no-audit", "--no-fund", "--loglevel=error"], payloadDirectory, env, signal, onPhase, "npm");
  onPhase("下载无头 Chromium（约 100MB，仅第一次）…");
  const playwrightCli = join(payloadDirectory, "node_modules/playwright-core/cli.js");
  if (!existsSync(playwrightCli)) throw new Error("playwright-core 未安装成功");
  await run([nodeBinary, playwrightCli, "install", "chromium-headless-shell"], payloadDirectory, env, signal, onPhase, "Chromium");
  const nodeModules = await stat(join(payloadDirectory, "node_modules")).catch(() => null);
  if (!nodeModules) throw new Error("依赖安装后缺少 node_modules，安装未完成");
  const chromium = await stat(paths.playwright).catch(() => null);
  if (!chromium) throw new Error("无头 Chromium 未安装成功");
  // 清掉 npm 缓存（不再需要）；Chromium 必须保留（渲染运行时要用）。
  await rm(paths.npm, { recursive: true, force: true }).catch(() => undefined);
  await mkdir(paths.npm, { recursive: true, mode: 0o700 }).catch(() => undefined);
  onPhase("依赖安装完成（node_modules + headless Chromium）");
  return paths;
}
