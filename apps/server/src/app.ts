import logger from "morgan";
import express from "express";
import cors from "cors";
import { dirname, resolve } from "node:path";
import { lstat, readdir, realpath, unlink } from "@lumo/file";
import type { Request, Response, NextFunction } from "express";
import buildRoute from "@/core";
import { errorFromCause } from "@/lib/responseFormat";
import desktopRequest from "@/lib/desktop";
import { getRuntimePlatform } from "@/lib/platform";
import initializePlugins from "@/utils/plugins/initialize";
import { archiveRetiredNodes } from "@/utils/plugins/nodes";
import { archiveRetiredSkills, retiredSkillNames } from "@/utils/plugins/skills";
import { archiveLegacyTextProvider, healTextProviderCredentials } from "@/utils/ai/provider";
import { archiveLegacyProviderFiles } from "@/utils/media/provider";
import { reportResumeCandidates } from "@/utils/resources/downloader";
import { languageRequest, setLocaleFallback, translateError, translateMessage } from "@/lib/i18n";
import { detectLocale, normalizeLocale } from "@lumo/i18n";
import { doubaoAudioProviderSource, ideamineProviderSource, ideamineTextAiProvider, ideamineTextProviderSource, ideamineTextSeedVersion, minimaxAudioProviderSource, siliconflowAudioProviderSource } from "@/utils/media/builtin/builtinProviderSources";

// 文本内置供应商目录版本：唯一来源在 builtinProviderSources（改动内置文本模型时一起 +1），
// customProviders 里同 id 的 version 用来判断升级。

// ACT: 版本只比较数字段；缺失/非法版本按「旧版」处理（老安装没有 version 字段）。
// 与 utils/media/provider.ts 的同类实现分属两套存储（customProviders 与 providers 目录），本轮写范围只在 app.ts。
function compareProviderVersion(installed: unknown, builtin: string) {
  const parts = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const numbers = value.trim().split(/[.+-]/).map(part => Number.parseInt(part, 10));
    return numbers.every(Number.isFinite) ? numbers : null;
  };
  const target = parts(builtin);
  if (!target) return 0;
  const current = parts(installed);
  if (!current) return -1;
  for (let index = 0; index < Math.max(current.length, target.length); index++) {
    const left = current[index] ?? 0, right = target[index] ?? 0;
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}

type TextProviderSeed = { id: string; label: string; apiUrl: string; apiKey: string; protocol: string; models: { id: string; label: string }[] };

// ACT: 文本内置供应商的另一套存储是 settings.customProviders（对话/Agent 只读它，不读 media providers 目录）。
// 升级规则：缺失→追加；版本低或内置模型有缺→合并（保留 apiKey/apiUrl/headers 等用户配置与用户自加模型）；
// 同 id 但用户改过的模型保留用户版本并记日志，不强改；版本不低于内置且模型齐全时不动。
function syncTextProviderSeed(providers: unknown[], seed: TextProviderSeed) {
  const seedEntry: Record<string, unknown> = { ...seed, version: ideamineTextSeedVersion };
  const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  const current = providers.find(item => isRecord(item) && item.id === seed.id) as Record<string, unknown> | undefined;
  if (!current) return { changed: true, providers: [...providers, seedEntry], log: `已写入内置版本 ${ideamineTextSeedVersion}` };
  const installedModels = Array.isArray(current.models) ? current.models.filter(isRecord) : [];
  const missing = seed.models.filter(model => !installedModels.some(item => item.id === model.id));
  const outdated = compareProviderVersion(current.version, ideamineTextSeedVersion) < 0;
  if (!outdated && !missing.length) return { changed: false, providers, log: "" };
  const conflicts: string[] = [];
  const mergedModels = seed.models.map(model => {
    const existing = installedModels.find(item => item.id === model.id);
    if (!existing) return model;
    // 用户动过的模型（label 不同）保留用户版本，只补内置新增字段。
    if (typeof existing.label === "string" && existing.label !== model.label) conflicts.push(model.id);
    return { ...model, ...existing };
  });
  const mergedEntry: Record<string, unknown> = { ...current, version: ideamineTextSeedVersion, models: [...mergedModels, ...installedModels.filter(item => !seed.models.some(model => model.id === item.id))] };
  for (const key of ["label", "apiUrl", "apiKey", "protocol"] as const) {
    if (mergedEntry[key] === undefined) mergedEntry[key] = seedEntry[key];
  }
  const reason = outdated ? `已升级 ${typeof current.version === "string" && current.version ? current.version : "无版本"} → ${ideamineTextSeedVersion}` : `已补齐 ${missing.length} 个内置文本模型`;
  return {
    changed: true,
    providers: providers.map(item => (item === current ? mergedEntry : item)),
    log: conflicts.length ? `${reason}（保留用户配置；用户改过的模型保持原样：${conflicts.join("、")}）` : `${reason}（保留用户配置）`,
  };
}

export async function createApp({
  webRoot,
  appVersion = "",
  dataDirectory,
  toolsRoot,
  nodesRoot,
  extRoot,
  skillsRoot,
  agentsRoot,
  pluginRevision,
}: {
  webRoot: string;
  appVersion?: string;
  dataDirectory?: string;
  toolsRoot?: string;
  nodesRoot?: string;
  extRoot?: string;
  skillsRoot?: string;
  agentsRoot?: string;
  pluginRevision?: string;
}) {
  // conf 由下方的路由动态加载，必须先确定整个进程共用的数据目录。
  if (dataDirectory) process.env.LUMO_DATA_DIR = resolve(dataDirectory);
  const { default: conf } = await import("@/utils/conf");
  // ACT: 主进程与服务端必须使用同一个数据目录。conf 在**导入时**就确定目录；
  // 若有人在注入 LUMO_DATA_DIR 之前导入了 conf（历史 bug：桌面打包版落到 /Applications/data），
  // 这里直接报错，而不是静默使用空目录（否则 providers 读不到 → 本地模型 0 个）。
  const confDirectory = resolve(dirname(conf.path));
  // conf 内部会 realpath；这里也按 realpath 比较，避免 /tmp、符号链接造成假告警。
  const expectedDirectory = process.env.LUMO_DATA_DIR
    ? await realpath(resolve(process.env.LUMO_DATA_DIR)).catch(() => resolve(process.env.LUMO_DATA_DIR!))
    : confDirectory;
  if (confDirectory !== expectedDirectory) {
    throw new Error(`[data] 数据目录不一致：conf=${confDirectory}、期望=${expectedDirectory}；LUMO_DATA_DIR 必须在导入 conf 之前注入`);
  }
  const providerDirectory = resolve(dirname(conf.path), "providers");
  const providerDirectoryInfo = await lstat(providerDirectory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (providerDirectoryInfo) {
    if (providerDirectoryInfo.isSymbolicLink() || !providerDirectoryInfo.isDirectory()) throw new Error("供应商目录不能是符号链接或文件");
    // ACT: 仅迁移清理已移除的内置适配文件；不递归删除目录，不改其他用户供应商。
    for (const file of await readdir(providerDirectory, { withFileTypes: true })) {
      if (file.name.toLowerCase() !== "tfrouter.ts" || (!file.isFile() && !file.isSymbolicLink())) continue;
      await unlink(resolve(providerDirectory, file.name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }
  {
    const files = await readdir(providerDirectory).catch(() => [] as string[]);
    const hasSettings = await lstat(resolve(confDirectory, "settings.json")).then(() => true).catch(() => false);
    console.info(`[data] server dataDirectory=${confDirectory} providers=${files.filter(name => name.endsWith(".ts")).length} settings=${hasSettings ? "yes" : "no"}`);
  }
  // ACT(task-90 A′)：内置供应商 seed 改为「缺失写入 + 源码归一」：只要文件内容与内置源码不一致
  // （渠道/市场更新、旧版合并升级留下的变体、用户手改），一律写回内置源码——平台托管路由在用户
  // 名下只接受内置适配器，否则媒体任务会 503。用户填写的 apiKey/apiUrl 存在 settings.mediaProviderConfigs，
  // 不在供应商文件里，所以文件替换不会丢配置。同步失败只记日志，不阻塞启动。
  // ACT: provider 模块静态依赖 conf，必须在 LUMO_DATA_DIR 确定后再动态加载。
  const { initializeMediaProviderSeeds } = await import("@/utils/media/provider");
  await initializeMediaProviderSeeds(providerDirectory, [
    { fileName: "ideamine.ts", source: ideamineProviderSource },
    { fileName: "ideamineText.ts", source: ideamineTextProviderSource },
    { fileName: "siliconflowAudio.ts", source: siliconflowAudioProviderSource },
    { fileName: "minimaxAudio.ts", source: minimaxAudioProviderSource },
    { fileName: "doubaoAudio.ts", source: doubaoAudioProviderSource },
  ]);
  // ACT(task-87)：报告上次未完成的外部资源下载（不自动续传，等用户再次触发）。
  try { await reportResumeCandidates(); } catch (error) { console.warn("[resources] 未完成下载检查失败", error); }
  // ACT(task-79)：旧供应商备份文件（.bak/.old）清理（移到 providers/retired-backup/，不删）。
  try { await archiveLegacyProviderFiles(); } catch (error) { console.warn("[provider] 旧供应商备份文件清理失败", error); }
  // ACT(task-70)：退役节点（知识讲解/歌词 MV）旧安装残留清理（移到 nodes/retired-backup/，不删）。
  try { await archiveRetiredNodes(); } catch (error) { console.warn("[nodes] 退役节点归档失败", error); }
  // ACT: AI 文本系统（对话/Agent）读 settings.customProviders，不读 media providers 目录；预置算力汇文本供应商让文本模型开箱可用。
  // ACT: 与媒体 seed 同一套版本感知同步：缺失追加、版本低或内置模型有缺就合并升级（保留 apiKey/apiUrl
  // 与用户自加模型），版本不低于内置且模型齐全时不动。失败只记日志，不阻塞启动。
  try {
    const settings = conf.get("settings", {}) as Record<string, unknown>;
    const textProviders: unknown[] = Array.isArray(settings.customProviders) ? settings.customProviders : [];
    const synced = syncTextProviderSeed(textProviders, ideamineTextAiProvider);
    if (synced.changed) {
      settings.customProviders = synced.providers;
      conf.set("settings", settings);
      console.info(`[provider] ideamineText ${synced.log}`);
    }
    // ACT(task-74)：清掉旧版文本供应商 id `ideamine` 的残留（归档到 customProvidersRetired）。
    archiveLegacyTextProvider();
    // ACT(task-90)：升级用户的文本 Key 可能只留在历史归档里，启动时从同源 retired provider 自愈回来。
    const healedTextProviders = healTextProviderCredentials();
    if (healedTextProviders.length) {
      console.info(`[provider] 已从历史归档恢复文本供应商 API Key：${healedTextProviders.join("、")}`);
    }
  } catch (error) {
    console.error("[provider] ideamineText 内置同步失败，保留用户设置：", error);
  }
  const { initializeNetwork } = await import("@/utils/network");
  await initializeNetwork();
  setLocaleFallback(() => normalizeLocale((conf.get("settings", {}).ui as { language?: unknown } | undefined)?.language)
    ?? detectLocale([Intl.DateTimeFormat().resolvedOptions().locale]));
  if (dataDirectory && toolsRoot)
    await initializePlugins(resolve(dataDirectory, "tools"), toolsRoot, /^[a-z][a-zA-Z0-9]*\.tool\.js$/, pluginRevision);
  if (dataDirectory && nodesRoot) await initializePlugins(resolve(dataDirectory, "nodes"), nodesRoot, /^[a-z][a-zA-Z0-9]*\.umd\.js$/, pluginRevision);
  if (dataDirectory && extRoot) {
    const { default: initializeExt } = await import("@/utils/plugins/initializeExt");
    await initializeExt(resolve(dataDirectory, "ext"), extRoot, pluginRevision);
  }
  // ACT(task-73/task-81)：先归档老安装的退役技能，再 seed；seed 时排除退役名单，
  // 否则生产包 build/skills 里的旧技能会被 initializePlugins 重新种回 data/skills，每次重启都刷归档日志。
  try { await archiveRetiredSkills(); } catch (error) { console.warn("[skills] 退役技能归档失败", error); }
  // ACT: 技能和团队只补首次安装，保留用户修改。
  if (dataDirectory && skillsRoot) await initializePlugins(resolve(dataDirectory, "skills"), skillsRoot, undefined, undefined, retiredSkillNames);
  if (dataDirectory && agentsRoot) await initializePlugins(resolve(dataDirectory, "agents"), agentsRoot);
  const app = express();
  app.locals.appVersion = appVersion;
  app.locals.webRoot = resolve(webRoot);
  // ACT: 内置身份取自当前发行包的目录，不依赖作者或安装记录；更新后的同名插件仍属于内置插件。
  app.locals.builtinPlugins = Object.fromEntries(await Promise.all(
    Object.entries({ tool: toolsRoot, node: nodesRoot, ext: extRoot, skill: skillsRoot, agent: agentsRoot }).map(async ([type, root]) => {
      const entries = root ? await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      }) : [];
      const extNameFromFile = type === "ext" ? (await import("@/utils/plugins/ext")).extNameFromFile : undefined;
      const pattern = type === "tool" ? /^[a-z][a-zA-Z0-9]*\.tool\.js$/ : /^[a-z][a-zA-Z0-9]*\.umd\.js$/;
      const names = entries.filter(entry => type === "skill" || type === "agent" ? entry.isDirectory() : entry.isFile() && (extNameFromFile ? !!extNameFromFile(entry.name) : pattern.test(entry.name)))
        .map(entry => entry.isDirectory() ? entry.name : extNameFromFile ? extNameFromFile(entry.name)! : entry.name.replace(/\.(?:tool|umd)\.js$/, ""));
      return [type, new Set(names)];
    }),
  ));

  if (getRuntimePlatform().development) {
    await buildRoute();
    app.use(logger("dev"));
  }
  app.use(cors());
  app.use(languageRequest);
  const { initializeMultiTenantRuntime, multiTenantAccess } = await import("@/utils/multiTenant/runtime");
  initializeMultiTenantRuntime(app);
  app.use(multiTenantAccess);
  const { initializePluginServerRuntime } = await import("@/utils/pluginServer");
  initializePluginServerRuntime(app);
  app.use("/api/pluginServer/message", express.json({ limit: "12mb" }));
  app.use("/a2a", express.json({ limit: "2mb" }));
  app.use(["/api/workspaces/files/write", "/api/assets/save"], express.raw({ type: "application/octet-stream", limit: "100mb" }));
  app.use(express.json({ limit: "100mb" }));
  app.use(express.urlencoded({ extended: true, limit: "100mb" }));
  app.use("/api/desktop", desktopRequest);

  const router = await import("@/router");
  router.default(app);
  const [{ createMcpRouter }, { getMcpTools, runInMcpRequest }, { authorizeMcp }, { skillResources }] = await Promise.all([
    import("@lumo/mcp"),
    import("@/utils/mcp/tools"),
    import("@/utils/mcp/control"),
    import("@/utils/mcp/resources"),
  ]);
  app.use("/mcp", createMcpRouter({ getTools: getMcpTools, authorize: authorizeMcp, resources: skillResources,
    runInRequest: runInMcpRequest,
    translate: translateMessage,
    translateError,
  }));
  const { createA2aRouter } = await import("@/agent/a2a");
  app.use("/a2a", createA2aRouter());
  app.use(express.static(webRoot));

  // 错误处理
  app.use((err: Error & { status?: number }, request: Request, response: Response, next: NextFunction) => {
    if (response.headersSent) return next(err);
    console.error(err);
    const body = errorFromCause(err);
    response.status(body.code).json(body);
  });

  const { initializeMobileLinkRuntime } = await import("@/utils/mobileLink");
  initializeMobileLinkRuntime(app);
  return app;
}
