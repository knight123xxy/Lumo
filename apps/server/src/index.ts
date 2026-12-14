import { resolve } from "node:path";
import { createApp } from "./app";
import config from "../../../electrobun.config";

const startTime = Date.now();
const realPort = Number(process.env.LUMO_SERVER_PORT || 3000);
if (!Number.isInteger(realPort) || realPort < 1 || realPort > 65535) throw new Error("LUMO_SERVER_PORT 必须是 1–65535 之间的整数");
// 源码位于 apps/server/src，生产构建位于 build/server，均从文件位置定位根目录。
const fromSource = import.meta.path.endsWith(".ts");
const appDirectory = resolve(import.meta.dirname, fromSource ? "../../.." : "../..");
// ACT: 打包后数据目录必须由主进程显式注入（桌面主进程先设置 LUMO_DATA_DIR）。
// 以前的静默回退 resolve(appDirectory, "data") 指向不存在的目录（打包版在 Resources 旁），
// 会让 providers 读不到、模型目录只剩平台几个；因此打包版缺失时直接启动报错。
const dataDirectory = process.env.LUMO_DATA_DIR ?? (fromSource ? resolve(appDirectory, "data") : undefined);
if (!dataDirectory) throw new Error("[data] LUMO_DATA_DIR 未注入：主进程与服务端必须使用同一数据目录（打包版不允许回退到 appDirectory/data）");
if (fromSource && !process.env.LUMO_DATA_DIR) console.warn(`[data] 开发模式未设置 LUMO_DATA_DIR，回退到 ${dataDirectory}`);
// ACT(task-90)：ASR 的 whisper-cli 位置（源码在 packages/asr/whisper/bin/<plat>-<arch>，打包后 copy 到 build/asr）。
const { setAsrRoot } = await import("./utils/asr/paths");
setAsrRoot(resolve(appDirectory, fromSource ? `packages/asr/whisper/bin/${process.platform}-${process.arch}` : "asr"));
const app = await createApp({
  webRoot: resolve(appDirectory, "build/web"),
  appVersion: config.app.version,
  dataDirectory,
  toolsRoot: resolve(appDirectory, "build/tools"),
  nodesRoot: resolve(appDirectory, "build/nodes"),
  extRoot: resolve(appDirectory, "build/ext"),
  // ACT: 暂不安装内置团队，随团队打包一同恢复。
  // agentsRoot: resolve(appDirectory, "build/agents"),
  skillsRoot: resolve(appDirectory, fromSource ? "packages/skills" : "build/skills"),
});
const { initializeMcpRuntime } = await import("./utils/mcp/runtime");
const { startMobileLinkRuntime } = await import("./utils/mobileLink");
const { startMultiTenantRuntime } = await import("./utils/multiTenant");
await startMultiTenantRuntime(app);
app.listen(realPort, async (error?: Error) => {
  if (error) throw error;
  await initializeMcpRuntime(app, `http://127.0.0.1:${realPort}`, resolve(appDirectory, fromSource ? "packages/mcp/src/stdio.ts" : "build/mcp/stdio.js"));
  await startMobileLinkRuntime(app).catch(error => console.error("设备互联启动失败：", error));
  console.log(`[服务启动成功]: http://localhost:${realPort}`);
  console.log(`[启动耗时]: ${(Date.now() - startTime).toFixed(2)}ms`);
});
