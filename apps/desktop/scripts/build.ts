import { $ } from "bun";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, readFileSync, statfsSync, statSync } from "node:fs";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeAtomicSync } from "@lumo/file";
import { dirname, resolve } from "node:path";
import copyDocumentPackages from "../../server/scripts/copyDocumentPackages";
import copySandboxPackages from "../../server/scripts/copySandboxPackages";
import signWindows from "./signWindows";
import desktopConfig from "../../../electrobun.config";
import prepareRuntime from "./prepareRuntime";
import prepareMacRuntime from "./prepareMacRuntime";

// ACT: electrobun 在压缩完包之后如果写产物失败（最常见是磁盘不够），会只以退出码 1 结束、
// 不打印任何原因，构建看起来「莫名其妙失败」。这里先在构建前把空间要求讲清楚。
function ensureDiskSpace() {
  // 带运行时有两种情形：显式指定目录，或稳定目录里已有 bundle（构建会打进包）。
  const declared = process.env.LUMO_OPENFILM_BUNDLE_DIR?.trim();
  const bundle = declared || (existsSync(resolve(projectDir, "build/openFilmStudio/bundle")) ? "bundle" : "");
  // 带 OpenFilm 运行时的包约 1.0G，压缩与产物另需空间；普通包约 300M。
  // 实测：带运行时的包在剩余约 5.2 GB 时能完成压缩（3.0 GB 时才静默失败），留 0.8 GB 余量。
  const requiredGb = bundle ? 5 : 3;
  const stats = statfsSync(projectDir);
  const freeGb = (stats.bavail * stats.bsize) / 1024 ** 3;
  if (freeGb < requiredGb) {
    throw new Error(`磁盘剩余 ${freeGb.toFixed(1)} GB，${bundle ? "带 OpenFilm 运行时" : "桌面"}构建至少需要 ${requiredGb} GB：请先清理后再构建（否则会在压缩阶段以退出码 1 静默失败）`);
  }
}

const projectDir = resolve(import.meta.dir, "../../..");
// ACT(task-65)：构建时注入版本与构建日期（vite 的 import.meta.env.appVersion / buildDate 由它们派生）。
// ACT(task-94)：版本号不再只认 repo 旁的一条路径——Windows 构建机通常没有 release-latest，
// 会静默回退 2.0.0（产品看到 v2.0.0）。这里按 repo/cwd 的多个候选路径找 BUILD.json，并对外暴露来源。
function findBuildVersionFile() {
  const roots = [projectDir, process.cwd(), resolve(projectDir, ".."), resolve(process.cwd(), "..")];
  const candidates = new Set<string>();
  for (const root of roots) {
    for (const rel of ["release-latest/308/BUILD.json", "../release-latest/308/BUILD.json", "../../release-latest/308/BUILD.json", "BUILD.json", "308/BUILD.json"]) {
      candidates.add(resolve(root, rel));
    }
  }
  for (const file of candidates) {
    try {
      const buildInfo = JSON.parse(readFileSync(file, "utf8")) as { deliveryVersion?: string };
      const match = /^v?\d+\.(\d+)/.exec(String(buildInfo.deliveryVersion ?? ""));
      if (match) return { version: `2.${match[1]}.0`, file };
    } catch { /* 继续找 */ }
  }
  return undefined;
}

function resolveBuildAppVersion() {
  const explicit = process.env.LUMO_APP_VERSION?.trim();
  if (explicit) return explicit;
  const found = findBuildVersionFile();
  if (found) return found.version;
  // 找不到时仍然构建（开发环境常见），但 package 模式会在下面提示必须显式传版本。
  return "2.0.0";
}
process.env.LUMO_APP_VERSION = resolveBuildAppVersion();
process.env.LUMO_BUILD_DATE = process.env.LUMO_BUILD_DATE?.trim() || new Date().toISOString();
console.info(`[build] app version=${process.env.LUMO_APP_VERSION} buildDate=${process.env.LUMO_BUILD_DATE}`);
if (!process.env.LUMO_APP_VERSION?.trim() && resolveBuildAppVersion() === "2.0.0") {
  console.warn("[build] 未找到版本来源（LUMO_APP_VERSION / BUILD.json），安装包将显示 v2.0.0。"
    + "Windows 构建机请显式传：LUMO_APP_VERSION=2.46.0 bun run package:desktop");
}

const mode = process.argv[2];
if (process.argv.length !== 3 || !["build", "dev", "typecheck", "package", "assets-check"].includes(mode!)) {
  throw new Error("用法：bun apps/desktop/scripts/build.ts <build|dev|typecheck|package|assets-check>");
}
// dev 与 typecheck 不产出安装包，不做空间要求。
if (mode === "build" || mode === "package") ensureDiskSpace();
const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";
// ACT: typecheck 只读取当前源码和已有 SDK 文件，不安装依赖或生成文件。
if (mode === "typecheck") {
  await $`${process.execPath} run tsc --project apps/desktop/tsconfig.json`.cwd(projectDir);
  process.exit(0);
}
const webAssetsDirectory = resolve(projectDir, "build/web/assets");
function resetWebAssets() {
  rmSync(webAssetsDirectory, { recursive: true, force: true });
}
// ACT: 同一入口的 hashed chunk 只能有一份；多份说明 assets 没清干净或有并发构建，直接让构建失败。
function assertSingleWebAssets(directory = webAssetsDirectory, requireExists = true) {
  if (!existsSync(directory)) {
    // 构建前预检允许「还没有产物」（干净状态）；构建后必须存在，缺产物本身就是失败。
    if (!requireExists) return false;
    throw new Error(`web 构建产物缺失：${directory}`);
  }
  const entries = readdirSync(directory);
  const counts = ["index", "appShell", "home"].map(prefix => ({
    prefix,
    count: entries.filter(name => new RegExp(`^${prefix}-[\\w-]+\\.js$`).test(name)).length,
  }));
  const offenders = counts.filter(item => item.count !== 1);
  if (offenders.length) {
    throw new Error(`web 构建产物不唯一（assets 未清空或有并发构建，死代码会进包）：${offenders.map(item => `${item.prefix}-*.js=${item.count}`).join("，")}；目录 ${directory}`);
  }
  return true;
}
// ACT: 自检可独立运行（bun apps/desktop/scripts/build.ts assets-check），不触发整包构建；
// LUMO_ASSETS_RESET=1 时先执行与正式构建相同的清理，便于单独验证清理逻辑。
if (mode === "assets-check") {
  if (process.env.LUMO_ASSETS_RESET === "1") resetWebAssets();
  if (!assertSingleWebAssets(webAssetsDirectory, false)) console.info(`web assets 尚无构建产物（干净状态），跳过自检：${webAssetsDirectory}`);
  else console.info(`web assets 自检通过：${webAssetsDirectory}`);
  process.exit(0);
}
if (!["darwin", "win32", "linux"].includes(process.platform) || !["x64", "arm64"].includes(process.arch)) {
  throw new Error("桌面构建需要 Windows、macOS 或 Linux 的 x64/arm64 环境。");
}
// ACT: 本机打包与 CI 共用账号服务配置。开发模式仍允许未配置时启动本地版。
if (mode !== "dev") {
  const address = process.env.VITE_LUMO_ACCOUNT_SERVICE_URL?.trim() || "https://app.lumoai.pro/";
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (url?.protocol !== "https:" || !url.hostname || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("VITE_LUMO_ACCOUNT_SERVICE_URL 必须是 Lumo 账号服务的 HTTPS 根地址。");
  }
  process.env.VITE_LUMO_ACCOUNT_SERVICE_URL = url.href;
}
if (mode === "dev") process.env.LUMO_DATA_DIR = resolve(projectDir, "data");
if (isMac) {
  const startupTarget = process.arch === "x64" ? "macX64" : "macArm64";
  for (const name of ["libthorvg.dylib", "nativeSplash.dylib"]) {
    if (!existsSync(resolve(projectDir, "packages/startup/assets", startupTarget, name))) {
      throw new Error("缺少当前架构的 macOS 启动库，请先运行 bun packages/startup/scripts/buildMac.ts，再重新构建桌面应用。");
    }
  }
}
// ACT: 批次3 要求 OpenFilm 包由构建自己产出运行时：缺 bundle 就跑准备脚本，
// 已存在则复用（重跑要 10–25 分钟，且需要 node ≥22.18 与 pnpm 9.15.9）。
// ACT: OpenFilm Studio 的 UI 只读 localStorage('openfilm.theme') 且默认 dark（跨源 iframe 无法注入 CSS）。
// 在构建期给它打一个**幂等**补丁：支持 ?theme=light|dark|system 且默认 system，Lumo 按当前主题传参，
// 这样「外壳浅色 / 编辑器深色」的割裂可以从根上缓解。补丁在复用已有 bundle 时也会执行。
async function patchOpenFilmTheme(bundleDir: string) {
  const file = resolve(bundleDir, "source/packages/openfilm/studio/ui/index.html");
  if (!existsSync(file)) return;
  const html = await Bun.file(file).text();
  if (html.includes("LUMO_THEME_PARAM")) return;
  const defaultLine = "    var t = 'dark';";
  if (!html.includes(defaultLine)) throw new Error("OpenFilm 主题补丁失败：index.html 初始化脚本结构变化，请更新补丁");
  const storedLine = "    try { t = localStorage.getItem('openfilm.theme') || 'dark'; } catch (e) {}";
  if (!html.includes(storedLine)) throw new Error("OpenFilm 主题补丁失败：未找到 localStorage 读取行，请更新补丁");
  const patched = html
    .replace(defaultLine, [
      "    /* LUMO_THEME_PARAM: ?theme= 优先于本地存储（默认 system，跟随系统） */",
      "    var q = null;",
      "    try { q = new URLSearchParams(location.search).get('theme'); } catch (e) {}",
      "    var t = q || 'system';",
    ].join("\n"))
    .replace(storedLine, "    try { t = q || localStorage.getItem('openfilm.theme') || 'system'; } catch (e) {}");
  await Bun.write(file, patched);
  console.info("[build] 已为 OpenFilm Studio 打主题参数补丁:", file);
}

// ACT：OpenFilm 运行时是剪辑功能的必需资产，所有平台构建/打包时都要准备（此前只有 macOS，
// Windows 手工流程漏跑 prepareOpenFilmStudio → 包内缺 openFilmStudio/，剪辑页报「没有运行时」）。
if ((mode === "build" || mode === "package") && process.env.LUMO_OPENFILM !== "0") {
  const openFilmBundle = resolve(projectDir, "build/openFilmStudio/bundle");
  const entry = resolve(openFilmBundle, "source/packages/openfilm/studio/server/main.mjs");
  if (process.env.LUMO_OPENFILM_REBUILD === "1" || !existsSync(entry)) {
    // 前置检查：给出可操作错误，而不是跑到一半失败或静默跳过。
    if (!isMac) {
      console.info("[build] 非 macOS 平台：检查 OpenFilm 构建前置（Node ≥22.18 / pnpm 9.15.9 / git）…");
      // 注意：process.execPath 是 Bun 自己，必须找系统 node。
      const nodeBinary = Bun.which("node");
      const nodeVersion = nodeBinary ? (spawnSync(nodeBinary, ["--version"], { encoding: "utf8" }).stdout?.trim() ?? "") : "";
      const nodeMajor = Number(nodeVersion.replace(/^v/, "").split(".")[0]);
      const nodeMinor = Number(nodeVersion.replace(/^v/, "").split(".")[1]);
      if (!(nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 18))) {
        throw new Error(`OpenFilm 运行时需要 Node.js ≥22.18（当前 ${nodeVersion || "未找到 node"}）。请安装 Node 22.18+ 后重试。`);
      }
      const pnpmVersion = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).stdout?.trim() ?? "";
      if (pnpmVersion !== "9.15.9") {
        throw new Error(`OpenFilm 运行时需要 pnpm 9.15.9（当前 ${pnpmVersion || "未安装"}）。请运行：corepack enable && corepack prepare pnpm@9.15.9 --activate`);
      }
      const gitVersion = spawnSync("git", ["--version"], { encoding: "utf8" }).stdout?.trim() ?? "";
      if (!gitVersion) throw new Error("OpenFilm 运行时需要 git（用于应用 OpenFilm 补丁）。请安装 git 后重试。");
    }
    console.info("[build] 准备 OpenFilm 运行时（首次或显式重建，约 10–25 分钟）…");
    await $`${process.execPath} ${resolve(projectDir, "apps/desktop/scripts/prepareOpenFilmStudio.ts")}`
      .cwd(projectDir).env({ ...process.env, LUMO_OPENFILM_BUNDLE: "1" });
  } else {
    console.info("[build] 复用已有 OpenFilm 运行时:", openFilmBundle);
  }
  await patchOpenFilmTheme(openFilmBundle);
}

const ffmpegBuild = await Bun.build({
  entrypoints: [resolve(projectDir, "packages/ffmpeg/src/ffmpegWorker.ts")],
  outdir: resolve(projectDir, "build/desktop/ffmpeg"),
  target: "bun",
  minify: true,
});
if (!ffmpegBuild.success) throw new AggregateError(ffmpegBuild.logs, "FFmpeg 执行线程构建失败。");
const sandboxBuild = await Bun.build({
  entrypoints: [resolve(projectDir, "packages/tools/sandbox/src/sandboxProcess.ts")],
  outdir: resolve(projectDir, "build/desktop/sandbox"),
  target: "bun",
  minify: true,
  external: ["just-bash"],
});
if (!sandboxBuild.success) throw new AggregateError(sandboxBuild.logs, "沙盒执行进程构建失败。");
if (process.platform === "linux") {
  const launcherBuild = await Bun.build({
    entrypoints: [resolve(projectDir, "apps/desktop/src/linuxLauncher.ts")],
    outdir: resolve(projectDir, "build/desktop/linux"),
    target: "bun",
    minify: true,
  });
  if (!launcherBuild.success) throw new AggregateError(launcherBuild.logs, "Linux 启动器构建失败。");
}
if (isWindows && process.arch === "x64") {
  const startupBuild = await Bun.build({
    entrypoints: [resolve(projectDir, "packages/startup/src/windowsSplashWorker.ts")],
    outdir: resolve(projectDir, "build/desktop/startup"),
    target: "bun",
    minify: true,
  });
  if (!startupBuild.success) throw new AggregateError(startupBuild.logs, "启动动画线程构建失败。");
}
if (isWindows) {
  const protocolDir = resolve(projectDir, "build/desktop/protocol");
  const csc = resolve(process.env.WINDIR!, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  // ACT: .NET Framework 4.8.1 的 AnyCPU 助手在 ARM64 原生运行，安装器检查该运行时。
  const helperPlatform = `/platform:${process.arch === "arm64" ? "anycpu" : "x64"}`;
  const version = desktopConfig.app.version;
  if (!/^\d+\.\d+\.\d+$/.test(version) || version.split(".").some(part => Number(part) > 65534)) {
    throw new Error("Windows 版本号必须为 X.Y.Z，每段不超过 65534。");
  }
  mkdirSync(protocolDir, { recursive: true });
  const assemblyInfo = resolve(protocolDir, "assemblyInfo.cs");
  writeAtomicSync(assemblyInfo, [
    "using System.Reflection;",
    '[assembly: AssemblyTitle("Lumo")]',
    '[assembly: AssemblyProduct("Lumo")]',
    '[assembly: AssemblyCompany("HBAI-Ltd")]',
    '[assembly: AssemblyDescription("Lumo desktop component")]',
    '[assembly: AssemblyCopyright("Copyright (c) HBAI-Ltd")]',
    `[assembly: AssemblyVersion("${version}.0")]`,
    `[assembly: AssemblyFileVersion("${version}.0")]`,
    `[assembly: AssemblyInformationalVersion("${version}")]`,
    "",
  ].join("\n"));
  await prepareRuntime();
  await $`${csc} /nologo /target:winexe ${helperPlatform} /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /out:${resolve(protocolDir, "runtimeDownloader.exe")} ${assemblyInfo} ${resolve(projectDir, "build/desktop/runtime/runtimeConfig.cs")} ${resolve(projectDir, "apps/desktop/native/runtimeDownloader.cs")}`;
  await $`${csc} /nologo /target:winexe ${helperPlatform} /optimize+ /reference:System.Windows.Forms.dll /out:${resolve(protocolDir, "startupLauncher.exe")} ${assemblyInfo} ${resolve(projectDir, "apps/desktop/native/startupLauncher.cs")}`;
  await $`${csc} /nologo /target:winexe ${helperPlatform} /optimize+ /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll /out:${resolve(protocolDir, "protocolLauncher.exe")} ${assemblyInfo} ${resolve(projectDir, "apps/desktop/native/protocolLauncher.cs")}`;
  await $`${csc} /nologo /target:winexe ${helperPlatform} /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /out:${resolve(protocolDir, "saveFileDialog.exe")} ${assemblyInfo} ${resolve(projectDir, "apps/desktop/native/saveFileDialog.cs")}`;
  await $`${csc} /nologo /target:winexe ${helperPlatform} /optimize+ /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll /reference:Microsoft.CSharp.dll /out:${resolve(protocolDir, "updateHelper.exe")} ${assemblyInfo} ${resolve(projectDir, "apps/desktop/native/updateHelper.cs")}`;
  // ACT: 在 SDK 生成归档、Hash 和增量补丁前签名，避免签名后破坏更新基线。
  if (mode !== "dev") {
    await signWindows(["startupLauncher.exe", "protocolLauncher.exe", "saveFileDialog.exe", "updateHelper.exe", "runtimeDownloader.exe"].map(name => resolve(protocolDir, name)));
  }
}
// ACT: 开发套件随插件内置，清理旧版宿主 SDK 缓存，不改动已安装的用户工具。
rmSync(resolve(projectDir, "build/desktop/pluginSdk"), { recursive: true, force: true });
// ACT: 团队暂不打包；恢复时也在 package.json 的 dev:plugins 中加回 --filter './packages/teams/*'。
if (mode === "dev") {
  await $`${process.execPath} run dev:plugins`.cwd(projectDir);
} else {
  // ACT: Bun 1.4.3 的 --filter 在 Linux 误读小驼峰工作区；修复前按实际目录构建。
  for (const group of ["tools", "nodes", "ext"]) {
    const groupDirectory = resolve(projectDir, "packages", group);
    rmSync(resolve(projectDir, "build", group), { recursive: true, force: true });
    for (const entry of readdirSync(groupDirectory, { withFileTypes: true })) {
      if (!entry.isDirectory() || !existsSync(resolve(groupDirectory, entry.name, "package.json"))) continue;
      await $`${process.execPath} run build`
        .cwd(resolve(groupDirectory, entry.name))
        .env({ ...process.env, NODE_ENV: "production" });
    }
  }
}
// ACT: LUMO_KEEP_OUTDIR=1 时 vite 只覆盖不删除，历次构建的 hashed chunk 会永久累积
// （v6.24 因此混进两套产物、死代码进包）。这里只清会被累积的 assets，保留 cases/covers/favicon 等
// 非 assets 产物——KEEP_OUTDIR 的原始目的不变。
resetWebAssets();
await $`${process.execPath} run build`.cwd(resolve(projectDir, "apps/web")).env({ ...process.env, LUMO_KEEP_OUTDIR: "1" });
// ACT: 打包前先自检单图，早失败早止损。
assertSingleWebAssets();
await $`${process.execPath} run build`.cwd(resolve(projectDir, "packages/mcp"));
const agentDirectory = dirname(realpathSync(Bun.resolveSync("@earendil-works/pi-coding-agent", resolve(projectDir, "apps/server"))));
const photonDirectory = dirname(Bun.resolveSync("@silvia-odwyer/photon-node", agentDirectory));
const photonOutput = resolve(projectDir, "build/desktop/photon");
rmSync(photonOutput, { recursive: true, force: true });
cpSync(photonDirectory, photonOutput, { recursive: true });
await copyDocumentPackages(resolve(projectDir, "build/desktop/node_modules"));
await copySandboxPackages(resolve(projectDir, "build/desktop/node_modules"));
// ACT: 安全红线——总账号 access_token 绝不能进客户端包（会被逆向提取）。
// 构建前扫描将要打包的产物：命中真实 token 值、硬编码赋值、或超长 sk- 密钥 → 直接失败。
const secretChecks: { label: string; pattern: RegExp }[] = [
  { label: "硬编码 LUMO_ACCESS_TOKEN 赋值", pattern: /LUMO_ACCESS_TOKEN\s*[=:]\s*["'][A-Za-z0-9._-]{16,}/ },
  { label: "疑似长密钥（sk-*）", pattern: /\bsk-[A-Za-z0-9]{32,}\b/ },
];
const runtimeSecret = process.env.LUMO_ACCESS_TOKEN?.trim();
if (runtimeSecret && runtimeSecret.length >= 16) {
  secretChecks.push({ label: "当前环境 LUMO_ACCESS_TOKEN 泄露进产物", pattern: new RegExp(runtimeSecret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
}
const textExtensions = /\.(js|mjs|cjs|ts|tsx|jsx|json|html|css|txt|md|map)$/i;
async function assertNoSecretInBuild(roots: string[]) {
  const hits: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "browsers" || entry.name === "openFilmStudio") continue;
        await walk(full);
        continue;
      }
      if (!entry.isFile() || !textExtensions.test(entry.name)) continue;
      const size = statSync(full).size;
      if (size > 8 * 1024 * 1024) continue;
      const text = await Bun.file(full).text().catch(() => "");
      for (const check of secretChecks) {
        if (!check.pattern.test(text)) continue;
        hits.push(`${full} ← ${check.label}`);
        break;
      }
    }
  };
  for (const root of roots) {
    if (!existsSync(root)) continue;
    await walk(root);
  }
  if (hits.length) throw new Error(`构建防线：产物中出现疑似密钥（禁止把总账号 token 打进客户端包）：\n${hits.slice(0, 10).join("\n")}`);
}

await assertNoSecretInBuild([resolve(projectDir, "build/web"), resolve(projectDir, "build/tools"), resolve(projectDir, "build/nodes"), resolve(projectDir, "build/ext")]);
// ACT(task-90)：ASR 的 whisper-cli 必须进包（Resources/app/asr/whisper-cli，保留 +x）。
// 从仓库内置的按平台目录复制，覆盖旧产物；目录不存在时不声明（electrobun.config 的 copy 同步条件化）。
const asrSource = resolve(projectDir, `packages/asr/whisper/bin/${process.platform}-${process.arch}/whisper-cli`);
rmSync(resolve(projectDir, "build/asr"), { recursive: true, force: true });
if (existsSync(asrSource)) {
  mkdirSync(resolve(projectDir, "build/asr"), { recursive: true });
  copyFileSync(asrSource, resolve(projectDir, "build/asr/whisper-cli"));
  chmodSync(resolve(projectDir, "build/asr/whisper-cli"), 0o755);
  // 兜底：tools/ 是 electrobun 一定会复制的目录，放一份保证打包版可用。
  mkdirSync(resolve(projectDir, "build/tools/asr"), { recursive: true });
  copyFileSync(asrSource, resolve(projectDir, "build/tools/asr/whisper-cli"));
  chmodSync(resolve(projectDir, "build/tools/asr/whisper-cli"), 0o755);
  console.info("[build] ASR 二进制已就绪：build/asr/whisper-cli");
} else {
  console.info(`[build] 当前平台无内置 ASR 二进制（${process.platform}-${process.arch}），跳过 build/asr`);
}
const cli = resolve(projectDir, "apps/desktop/node_modules/electrobun/bin/electrobun.cjs");
if (isMac && mode !== "dev") {
  // ACT: 外置 Bun 的 macOS Bundle 身份尚待实机验证，正式构建继续内置；显式开启仅用于验证精简安装包。
  if (process.env.LUMO_EXTERNAL_RUNTIME === "1") await prepareMacRuntime();
}
// ACT: SDK 调用 Windows PowerShell 压缩产物，避免继承 PowerShell 7 的同名模块。
const buildEnv = { ...process.env };
if (isWindows && mode !== "dev") buildEnv.PSModulePath = resolve(process.env.WINDIR!, "System32/WindowsPowerShell/v1.0/Modules");
await $`${process.execPath} ${cli} ${mode === "dev" ? "dev" : "build"} ${mode === "dev" ? [] : ["--env=stable"]}`.cwd(projectDir).env(buildEnv);
// ACT(task-90)：electrobun 复制资源后兜底恢复 whisper-cli 可执行位（QA C29 校验包内 mode）。
// 实际暂存路径是 build/desktop/app/<target>/Lumo.app/Contents/Resources/app/asr/whisper-cli（Lead 实测）。
for (const stagedAsrCli of [
  resolve(projectDir, "build/desktop/app/asr/whisper-cli"),
  ...(existsSync(resolve(projectDir, "build/desktop/app"))
    ? readdirSync(resolve(projectDir, "build/desktop/app"), { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .flatMap(entry => [
        resolve(projectDir, `build/desktop/app/${entry.name}/Lumo.app/Contents/Resources/app/asr/whisper-cli`),
        resolve(projectDir, `build/desktop/app/${entry.name}/Lumo.app/Contents/Resources/app/tools/asr/whisper-cli`),
      ])
    : []),
]) {
  if (!existsSync(stagedAsrCli)) continue;
  chmodSync(stagedAsrCli, 0o755);
  console.info(`[build] 已确认包内 ASR 可执行位：${stagedAsrCli}`);
}
await assertNoSecretInBuild([resolve(projectDir, "build/desktop/app"), resolve(projectDir, "build/desktop/artifacts")]);
if (mode === "package") {
  await $`${process.execPath} ${resolve(import.meta.dir, isMac ? "packageMacPkg.ts" : isWindows ? "packageWindows.ts" : "packageLinux.ts")}`.cwd(projectDir).env(buildEnv);
}
