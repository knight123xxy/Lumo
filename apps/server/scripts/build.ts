import { $ } from "bun";
import { existsSync } from "node:fs";
import { cp, mkdir, realpath, rm } from "@lumo/file";
import { dirname, resolve } from "node:path";
import config from "../../../electrobun.config";
import copyDocumentPackages from "./copyDocumentPackages";
import copySandboxPackages from "./copySandboxPackages";

const projectDir = resolve(import.meta.dirname, "../../..");

// ACT(task-83)：打包前同步 catalog registry（新增工具模块自动进产物）。
await $`${process.execPath} ${resolve(import.meta.dirname, "syncToolCatalog.ts")}`;
const outputDirectory = resolve(projectDir, "build/server");
// ACT(task-90)：把当前平台内置的 whisper-cli 复制进构建产物（ASR 用；模型仍按需下载）。
const whisperSource = resolve(projectDir, `packages/asr/whisper/bin/${process.platform}-${process.arch}/whisper-cli`);
if (existsSync(whisperSource)) {
  await mkdir(resolve(projectDir, "build/asr"), { recursive: true });
  await cp(whisperSource, resolve(projectDir, "build/asr/whisper-cli"), { recursive: false });
  await $`chmod +x ${resolve(projectDir, "build/asr/whisper-cli")}`.quiet().catch(() => undefined);
}

const agentDirectory = dirname(await realpath(Bun.resolveSync("@earendil-works/pi-coding-agent", resolve(projectDir, "apps/server"))));
const photonDirectory = dirname(Bun.resolveSync("@silvia-odwyer/photon-node", agentDirectory));
// ACT: 团队暂不打包，恢复时取消注释。
// await $`${process.execPath} run build:teams`.cwd(projectDir);
await $`${process.execPath} run build`.cwd(resolve(projectDir, "packages/mcp"));
await mkdir(outputDirectory, { recursive: true });
// ACT: 移除旧版构建遗留的宿主 SDK，避免增量构建继续把它带入发布目录。
await rm(resolve(outputDirectory, "pluginSdk"), { recursive: true, force: true });
// ACT: Photon、anydoc 与沙盒依赖保留运行时目录，WASM/Worker 不依赖源码目录或启动位置。
// ACT(task-88)：生成工具清单供 QA 比对（与真实装配同路径枚举一次）。
await $`${process.execPath} ${resolve(import.meta.dirname, "generateToolManifest.ts")}`.env({ ...process.env, NODE_ENV: "production" });
await $`${process.execPath} build src/index.ts --target=bun --minify --external @silvia-odwyer/photon-node --external @firecrawl/anydoc --external @firecrawl/anydoc-wasm --external just-bash --define ${`process.env.appVersion:${JSON.stringify(config.app.version)}`} --outdir ${outputDirectory}`.cwd(resolve(projectDir, "apps/server"));
await $`${process.execPath} build packages/ffmpeg/src/ffmpegWorker.ts --target=bun --minify --outdir ${outputDirectory}`.cwd(projectDir);
await $`${process.execPath} build packages/tools/sandbox/src/sandboxProcess.ts --target=bun --minify --external just-bash --outdir ${outputDirectory}`.cwd(projectDir);
// ACT: 模板渲染脚本以独立 Node 进程运行（Bun 的 WebSocket 不能连接 Chrome DevTools），需随构建复制。
await cp(resolve(projectDir, "apps/server/src/utils/showcase/renderCards.mjs"), resolve(outputDirectory, "renderCards.mjs"));
const photonOutput = resolve(projectDir, "build/server/node_modules/@silvia-odwyer/photon-node");
await rm(photonOutput, { recursive: true, force: true });
await cp(photonDirectory, photonOutput, { recursive: true });
await copyDocumentPackages(resolve(projectDir, "build/server/node_modules"));
await copySandboxPackages(resolve(projectDir, "build/server/node_modules"));
const skillsOutput = resolve(projectDir, "build/skills");
const skillsSource = resolve(projectDir, "packages/skills");
await rm(skillsOutput, { recursive: true, force: true });
// ACT(task-73/task-81)：4 个 Toonflow 时代内置技能已删除，packages/skills 可能不存在；
// 无条件 cp 会 ENOENT 让构建退出码 1，这里仅目录存在时复制。
if (existsSync(skillsSource)) await cp(skillsSource, skillsOutput, { recursive: true });
// ACT: 内置供应商改为在线获取，清除旧构建副本，避免增量发布继续携带静态源码。
await rm(resolve(projectDir, "build/providers"), { recursive: true, force: true });
