import { caseThemes, templateCatalog } from "@/lib/templateCatalog";
import { t } from "@/lib/i18n";
import { listMediaModels, generateMedia } from "@/utils/media/generation";
import { createWorkspaceFfmpeg, executeWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { createBrowserContext } from "@/utils/browser";
import { createSandboxContext } from "@lumo/tool-sandbox/host";
import { canvasSchemas, isNodeToolAllowed, nodeToolPermissionsSchema } from "@lumo/tool-canvas/runtime";
import { getRuntimePlatform } from "@/lib/platform";
import { importImage } from "@/utils/workspace/chatImages";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { access, constants, copyFile, createReadStream, mkdir, readFile, readdir, stat, withFileAccess } from "@lumo/file";
import {
  defineTool, createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createLsToolDefinition,
  detectSupportedImageMimeTypeFromFile, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { CanvasContext, QuestionContext, ToolContext, ToolFiles, MediaGenerationRequest } from "@lumo/tools-scaffold/runtime";
import { asrRequestSchema } from "@lumo/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { isWithin, resolveWorkspacePath, writeWorkspaceFile, renameWorkspaceFile, removeWorkspaceFile, lockWorkspaceFiles, protectWorkspaceRoot } from "@/utils/workspace/files";
import { listTools, loadTool, validateToolConfig } from "@/utils/plugins/tools";
import { listNodeServerTools, loadNodeServerTool } from "@/utils/plugins/nodes";
import { createSkillContext } from "@/agent/skills";
import { createAssetContext } from "@/agent/assets";
import { readDocument } from "@/utils/documents";
import { createMcpAgentTools } from "@/utils/mcp/servers";
import { currentIdentity } from "@/utils/multiTenant/context";
import { getChannel } from "@/utils/channel";
import { hosting } from "@/utils/channel/hosting";
import { getAccountToken } from "@/utils/ai/provider";
import { listWorkspaceProjects } from "@/utils/workspace/projects";
import { searchPluginMarket } from "@/lib/pluginMarket";
import { modelGateway, requireDirectModelAccess } from "@/utils/multiTenant/gateway";
import { z } from "zod";
import { productPromoOperations, studioVolumeSchema, studioSpeedSchema, studioTrimSchema, studioDisabledSchema, automaticFilmSchema, timelineOperations } from "@/agent/bridge/canvas";
import { renderTemplate, templateSlotsSchema } from "@/utils/showcase";
import * as mediaTasks from "@/utils/media/tasks";
import type { AgentTextTransport } from "@/agent/runtime/types";

export function createAgentToolContext(cwd: string, config: Record<string, unknown> = {}, canvas?: CanvasContext, question?: QuestionContext, workspaceAvailable = true): ToolContext {
  const actor = currentIdentity();
  const sourceCanvas = canvas;
  if (sourceCanvas) {
    canvas = {
      get id() { return sourceCanvas.id; },
      get tools() { return sourceCanvas.tools; },
      getNodeLabel: sourceCanvas.getNodeLabel?.bind(sourceCanvas),
      call(request, signal) {
        if (request.name === "nodeTools") {
          const { name } = canvasSchemas.nodeTools.parse(request.args);
          const permissions = nodeToolPermissionsSchema.parse(conf.get("settings", {}).agentNodeTools ?? {});
          if (!isNodeToolAllowed(name, permissions)) {
            throw new Error(t`Agent 已禁用节点函数 ${name}，请在顶部节点工具控制中开启后再调用`);
          }
        }
        return sourceCanvas.call(request, signal);
      },
    };
  }
  const skillsDirectory = join(dirname(conf.path), "skills");
  const requireWorkspace = () => { if (!workspaceAvailable) throw new Error("此对话未提供工作目录，无法使用文件或媒体操作"); };
  async function generate(mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal) {
    requireWorkspace();
    signal?.throwIfAborted();
    // 只有网关模型（providerId=multiTenant）走平台持久任务；本地 provider 直接本地生成。
    if (!modelGateway.enabled() || request.providerId !== "multiTenant") return generateMedia(cwd, mediaType, request, signal);
    if (!actor) throw Object.assign(new Error("请先登录 算力汇"), { status: 401 });
    const taskId = crypto.randomUUID();
    await mediaTasks.start(cwd, taskId, mediaType, request, {}, actor);
    return mediaTasks.wait(cwd, taskId, actor, signal);
  }
  const resolvePath = async (path: string, readOnly = false) => {
    requireWorkspace();
    const absolute = resolve(cwd, path);
    const root = readOnly && isWithin(skillsDirectory, absolute) ? skillsDirectory : cwd;
    return (await resolveWorkspacePath(root, relative(root, absolute), true)).path;
  };
  const withWritePaths = async (paths: string[], operation: (targets: string[]) => Promise<void>) => {
    const targets = await Promise.all(paths.map(path => resolvePath(path)));
    const release = lockWorkspaceFiles(targets);
    try { await operation(targets); }
    finally { release(); }
  };
  const files: ToolFiles = {
    importImage: url => { requireWorkspace(); return importImage(cwd, url); },
    readFile: async (path, readOnly = false, options) => {
      options?.signal?.throwIfAborted();
      const target = await resolvePath(path, readOnly);
      if (options?.maxBytes === undefined) return readFile(target, { signal: options?.signal });
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 0) throw new Error("文件读取上限无效");
      const chunks: Buffer[] = [];
      let size = 0;
      // ACT: 多读一字节判断超限，避免 stat 后文件增长导致整个大文件进入内存。
      for await (const chunk of createReadStream(target, { end: options.maxBytes, signal: options.signal })) {
        const content = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += content.byteLength;
        if (size > options.maxBytes) throw Object.assign(new Error("文件超过读取大小上限"), { code: "EFBIG" });
        chunks.push(content);
      }
      return Buffer.concat(chunks, size);
    },
    access: async (path, readOnly = false) => access(await resolvePath(path, readOnly)),
    stat: async (path, readOnly = false) => stat(await resolvePath(path, readOnly)),
    readdir: async (path, readOnly = false, signal) => readdir(await resolvePath(path, readOnly), { signal }),
    detectImageMimeType: async (path, readOnly = false) => {
      const target = await resolvePath(path, readOnly);
      return withFileAccess([target], "read", () => detectSupportedImageMimeTypeFromFile(target));
    },
    writeFile: (path, content, exclusive = false) => withWritePaths([path], async ([target]) => {
      await writeWorkspaceFile(target, content, exclusive);
    }),
    mkdir: async (path, recursive = false) => {
      const target = await resolvePath(path);
      // ACT: 递归创建已有目录无需修改，锁父目录会与 Agent 自己持有的会话文件锁冲突。
      if (recursive && (await stat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      }))?.isDirectory()) return;
      const release = lockWorkspaceFiles([target]);
      try { await mkdir(target, { recursive }); }
      finally { release(); }
    },
    rename: (path, target) => withWritePaths([path, target], async ([source, destination]) => {
      protectWorkspaceRoot(cwd, source);
      protectWorkspaceRoot(cwd, destination);
      await renameWorkspaceFile(source, resolve(dirname(destination), basename(resolve(cwd, target))));
    }),
    remove: (path, recursive = false) => withWritePaths([path], async ([target]) => {
      protectWorkspaceRoot(cwd, target);
      await removeWorkspaceFile(cwd, target, recursive);
    }),
    copyFile: (path, target, exclusive = false) => withWritePaths([path, target], async ([source, destination]) => {
      await copyFile(source, destination, exclusive ? constants.COPYFILE_EXCL : 0);
    }),
  };
  return {
    cwd, config, files, resolvePath, writeFile: files.writeFile, canvas, question, requireDirectModelAccess,
    skills: workspaceAvailable ? createSkillContext(cwd) : undefined, assets: workspaceAvailable ? createAssetContext(cwd) : undefined,
    browser: createBrowserContext(cwd),
    // ACT: OHOS 使用禁用 WASM 的嵌入式 Node，无法启动当前沙盒子进程。
    sandbox: workspaceAvailable && getRuntimePlatform().os !== "ohos" ? createSandboxContext({ files, resolvePath }) : undefined,
    asr: {
      async transcribe(path, options = {}) {
        requireWorkspace();
        options.signal?.throwIfAborted();
        if (!canvas) throw new Error("当前对话未连接画布，无法使用浏览器语音识别");
        const source = await resolvePath(path);
        const args = asrRequestSchema.parse({ path: relative(cwd, source).replaceAll("\\", "/"), lang: options.lang });
        options.signal?.throwIfAborted();
        const result = await canvas.call({ name: "transcribeAudio", args }, options.signal);
        if (typeof result !== "string") throw new Error("语音识别返回了无效的文本");
        return result;
      },
    },
    ffmpeg: signal => { requireWorkspace(); return createWorkspaceFfmpeg(cwd, signal); },
    executeFfmpeg: (request, emit, signal) => { requireWorkspace(); return executeWorkspaceFfmpeg(cwd, request, emit, signal); },
    media: workspaceAvailable ? {
      listModels: listMediaModels,
      generateImage: (request, signal) => generate("image", request, signal),
      generateVideo: (request, signal) => generate("video", request, signal),
      generateAudio: (request, signal) => generate("audio", request, signal),
    } : undefined,
    sdk: {
      defineTool, createWriteToolDefinition, createEditToolDefinition, createLsToolDefinition,
      createReadToolDefinition: (directory, options) => {
        const operations = options?.operations ?? {
          readFile: (path: string) => files.readFile(path, true),
          access: (path: string) => files.access(path, true),
          detectImageMimeType: (path: string) => files.detectImageMimeType(path, true),
        };
        const tool = createReadToolDefinition(directory, { ...options, operations: {
          ...operations,
          readFile: async path => readDocument(path, await operations.readFile(path)),
        } });
        return { ...tool, description: `${tool.description}\nHTML、Markdown、JSON、XML、配置和代码文件读取原文；Office、OpenDocument、RTF、EPUB、CSV、PDF 在本地解析为 Markdown。offset/limit 对应读取后的行。扫描 PDF 需要先做 OCR。` };
      },
      detectSupportedImageMimeTypeFromFile: path => files.detectImageMimeType(path, true),
    },
  };
}

// ACT: 导入工具需要一个明确的源区间。素材时长优先用本机 FFprobe 探测；探测不到就要求模型显式给 outPoint，
// 不猜时长、不引入新依赖（FFmpeg 未安装时直接退化为「必须显式给」）。
async function resolveImportTimelineArgs(cwd: string, args: Record<string, unknown>, signal?: AbortSignal) {
  const source = typeof args.source === "string" ? args.source.trim() : "";
  if (!source) throw new Error("缺少要导入的素材路径");
  const absolute = isAbsolute(source) ? source : resolve(cwd, source);
  if (!isWithin(cwd, absolute)) {
    // ACT: 跨目录素材（Studio exports/、其他 workspace）交给 web 侧复制进本项目 assets；
    // FFprobe 只能读工作区内文件，因此这类素材必须显式给 outPoint。
    const rawOut = typeof args.outPoint === "number" ? args.outPoint : undefined;
    if (rawOut === undefined) throw new Error("跨目录素材无法读取时长，请用 outPoint 指定源区间终点（秒）");
    return { ...args, source: absolute, inPoint: typeof args.inPoint === "number" ? args.inPoint : 0, outPoint: rawOut };
  }
  const inPoint = typeof args.inPoint === "number" ? args.inPoint : 0;
  let outPoint = typeof args.outPoint === "number" ? args.outPoint : undefined;
  if (outPoint === undefined) {
    const duration = await probeMediaDuration(cwd, absolute, signal).catch(() => 0);
    if (!(duration > inPoint)) throw new Error("无法读取素材时长，请用 outPoint 指定要导入的源区间终点（秒）");
    outPoint = duration;
  }
  if (outPoint <= inPoint) throw new Error("出点必须晚于入点");
  // 桌面桥接 insertClip 只接受项目内相对路径（绝对路径会被判为越界），校验与探测用绝对路径。
  return { ...args, source: isAbsolute(source) ? relative(cwd, absolute) : source, inPoint, outPoint };
}

async function probeMediaDuration(cwd: string, path: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const ffmpeg = await createWorkspaceFfmpeg(cwd, signal);
  return await new Promise<number>((done, fail) => {
    // 回调参数用库自带的 FfprobeData 推导（不要在这里强标自定义类型：duration 实际是 string）。
    ffmpeg.ffprobe(path, (error: Error | null, metadata) => {
      if (error) { fail(error); return; }
      // ACT(task-55)：容器 format.duration 常大于实际可裁长度（音频轨比视频轨长、edit list），
      // 直接当 outPoint 会被 Studio 判越界。取音/视频轨里**最短**的时长，再向下取整到 10ms。
      const streamDurations = (metadata?.streams ?? [])
        .filter(stream => stream.codec_type === "video" || stream.codec_type === "audio")
        .map(stream => Number(stream.duration))
        .filter(duration => Number.isFinite(duration) && duration > 0);
      const formatDuration = Number(metadata?.format?.duration);
      const candidate = streamDurations.length ? Math.min(...streamDurations) : formatDuration;
      if (!Number.isFinite(candidate) || candidate <= 0) { fail(new Error("无法读取素材时长")); return; }
      done(Math.floor(candidate * 100) / 100);
    });
  });
}

export function matchMediaModel<T extends { providerId: string; modelId: string; label: string }>(candidates: T[], model?: string): { picked: T | undefined; matched: boolean } {
  if (!model) return { picked: candidates[0], matched: !!candidates[0] };
  const exact = candidates.find(item => item.modelId === model || `${item.providerId}/${item.modelId}` === model || item.label === model);
  if (exact) return { picked: exact, matched: true };
  const lower = model.trim().toLowerCase();
  const ci = candidates.find(item => item.modelId.toLowerCase() === lower || `${item.providerId}/${item.modelId}`.toLowerCase() === lower || item.label.toLowerCase() === lower);
  if (ci) return { picked: ci, matched: true };
  const normalizeModelKey = (value: string) => value.trim().toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[\s_\-·]+/g, "");
  const normalized = normalizeModelKey(model);
  const normMatch = candidates.find(item => normalizeModelKey(item.modelId) === normalized
    || normalizeModelKey(`${item.providerId}/${item.modelId}`) === normalized
    || normalizeModelKey(item.label) === normalized);
  if (normMatch) return { picked: normMatch, matched: true };
  const contains = candidates.find(item => {
    const modelIdKey = normalizeModelKey(item.modelId);
    const labelKey = normalizeModelKey(item.label);
    return (!!modelIdKey && (normalized.includes(modelIdKey) || modelIdKey.includes(normalized)))
      || (!!labelKey && (normalized.includes(labelKey) || labelKey.includes(normalized)));
  });
  return { picked: contains, matched: !!contains };
}


export async function createAgentTools(cwd: string, canvas?: CanvasContext, question?: QuestionContext, includeMcp = true,
  textTransport?: AgentTextTransport): Promise<ToolDefinition[]> {
  const tools: ToolDefinition[] = [];
  if (canvas?.embeddedTimeline) {
    const descriptions = {
      readTimeline: { label: "读取内置时间线", description: "读取当前项目内置时间线：片段列表（秒）、播放头、所选片段，以及媒体库 mediaBin/mediaBinCount。时间线为空 ≠ 没有素材——素材可能在媒体库里，用 importTimelineClip 插进时间线。使用 nextOffset 读取下一页。",
        promptGuidelines: ["用户要求局部剪辑时先读取当前时间线。优先根据当前选区或用户指定的顺序、轨道和时间定位片段；有歧义则询问。用原生剪辑工具执行并以实际结果为准，不直接写时间线 JSON。"] },
      trimTimelineClip: { label: "裁切内置时间线片段", description: "用读取结果返回的片段 ID 裁切视频或音频。start 和 end 是保留的源素材秒数，必须在当前源入点与出点内。保留时间线起点，其他片段不移动。页面确认后保存，可在时间线撤销。" },
      tightenTimelineSpeech: { label: "处理口播停顿", description: "处理内置时间线中一段未裁切且未变速的音视频。tighten 缩短沉默，speedUp 加速停顿。页面确认后另存媒体并更新片段，可撤销。已有字幕或会碰到下一段时须先手动处理。" },
      subtitleTimelineSpeech: { label: "识别口播字幕", description: "在支持音频识别的浏览器里为指定音视频片段按句或短语生成多条可编辑字幕，每条有独立起止时间，可逐条修改。先完成停顿处理，确保字幕跟随最终片段。需要页面确认。" },
      exportTimelineMp4: { label: "导出时间线 MP4", description: "经页面确认，将当前内置时间线导出到项目内，保留可编辑工程，有字幕时使用可切换字幕轨。" },
      subtitleTimelineFromScript: { label: "按文稿生成字幕", description: "识别服务不可用或用户已有文稿时，按文稿断句生成多条独立字幕条并对齐到指定片段区间，可逐条修改。需要页面确认。" },
      setTimelineClipVolume: { label: "调整内置时间线片段音量", description: "用读取结果返回的视频或音频片段 ID 调整音量。0 为静音，1 为原音量，2 为两倍音量。页面确认后保存，可在时间线撤销。" },
      importTimelineClip: {
        label: "导入素材到剪辑台",
        description: "把项目内的视频或音频素材送进剪辑台时间线。素材可能只在媒体库（readTimeline 的 mediaBin）里、时间线还是空的，这正是本工具的用途：source 用项目内相对路径（如 assets/xxx.mp4）或绝对路径；时间单位为秒。默认插到时间线末尾，可用 at 指定起点秒数；inPoint 默认 0，outPoint 是源素材的终点秒数，省略时会尝试用本机 FFprobe 探测素材时长，探测不到则报错要求显式给出。页面确认后插入，返回新片段 clipId，不改动其他片段。素材会自动进入 Studio 媒体库。",
        promptGuidelines: [
          "用户要求把某个素材或成片放进剪辑台时，用 importTimelineClip，不要声称没有导入入口。",
          "source 传项目内相对路径或绝对路径；outPoint 是源素材终点（秒），能确认素材时长就直接给，不要猜。",
          "插入成功后把返回的 clipId 与绝对路径告诉用户，并可用 readTimeline 复核片段已在时间线中。",
        ],
      },
    };
    for (const name of Object.keys(timelineOperations) as (keyof typeof timelineOperations)[]) {
      const schema = timelineOperations[name];
      const { label, description, promptGuidelines } = descriptions[name] as { label: string; description: string; promptGuidelines?: string[] };
      tools.push({
        name, label, description, parameters: z.toJSONSchema(schema), executionMode: "sequential",
        ...(promptGuidelines ? { promptGuidelines } : {}),
        async execute(_id, input, signal) {
          const args = name === "importTimelineClip"
            ? await resolveImportTimelineArgs(cwd, schema.parse(input) as Record<string, unknown>, signal)
            : schema.parse(input);
          const result = await canvas.call({ name, args }, signal);
          const details = name === "importTimelineClip" && result && typeof result === "object"
            ? { ...(result as Record<string, unknown>), absolutePath: resolve(cwd, String((args as Record<string, unknown>).source)) }
            : result;
          return { content: [{ type: "text", text: JSON.stringify(details) }], details };
        },
      });
    }
  }
  if (canvas?.studioSelection) tools.push({
    name: "setStudioClipVolume", label: "调整 Studio 片段音量",
    description: "根据用户要求调整本次引用的 Studio 视频片段音量。使用草稿里的项目和片段 ID，1 为原音量，0 为静音。操作需要用户在页面确认。",
    parameters: z.toJSONSchema(studioVolumeSchema), executionMode: "sequential",
    async execute(_id, input, signal) {
      const result = await canvas.call({ name: "setStudioClipVolume", args: studioVolumeSchema.parse(input) }, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (canvas?.studioSelection) tools.push({
    name: "setStudioClipSpeed", label: "调整 Studio 片段速度",
    description: "按用户要求调整引用的 Studio 视频片段播放倍速。使用草稿里的项目和片段 ID。修改保留素材入出点和片段起点，其他片段保持原位。操作需要页面确认。",
    parameters: z.toJSONSchema(studioSpeedSchema), executionMode: "sequential",
    async execute(_id, input, signal) {
      const result = await canvas.call({ name: "setStudioClipSpeed", args: studioSpeedSchema.parse(input) }, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (canvas?.studioSelection) tools.push({
    name: "trimStudioClip", label: "裁切 Studio 视频片段",
    description: "裁切用户引用的 Studio 视频片段。start 和 end 是源素材秒数，需要根据片段起点、源入点和倍速换算用户指定的时间线区间。保留片段在时间线的起点，其他片段保持原位。用户须在页面确认。",
    parameters: z.toJSONSchema(studioTrimSchema), executionMode: "sequential",
    async execute(_id, input, signal) {
      const result = await canvas.call({ name: "trimStudioClip", args: studioTrimSchema.parse(input) }, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (canvas?.studioSelection) tools.push({
    name: "setStudioClipDisabled", label: "停用或恢复 Studio 视频片段",
    description: "停用或恢复用户引用的 Studio 视频片段。停用保留位置和素材，播放与导出时跳过该片段。需要用户在页面确认。",
    parameters: z.toJSONSchema(studioDisabledSchema), executionMode: "sequential",
    async execute(_id, input, signal) {
      const result = await canvas.call({ name: "setStudioClipDisabled", args: studioDisabledSchema.parse(input) }, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (canvas?.automaticFilm) tools.push({
    name: "createAutomaticFilm", label: "一键成片",
    description: "按已确认主题和当前项目内 1–8 段视频制作 15–30 秒草稿，写入时间线。视频总时长至少 15 秒。先在对话中核对素材和主题。点击页面中的用量确认后才开始生成。",
    parameters: z.toJSONSchema(automaticFilmSchema), executionMode: "sequential",
    async execute(_id, input, signal) {
      const result = await canvas.call({ name: "createAutomaticFilm", args: automaticFilmSchema.parse(input) }, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (canvas?.productPromo) {
    const descriptions = {
      openProductPromo: { label: "打开产品宣传动效", description: "在当前画布项目打开 Product Promo 同款编辑器，源工程绑定当前项目。" },
      runProductPromo: { label: "制作产品宣传动效", description: "get 读取当前项目的 Product Promo 文案、录屏槽位、渲染状态及产物。save 保存项目内素材与文案。preview 生成第 9 秒小样，export 导出 MP4。修改与渲染需要用户页面确认，可停止本轮以取消渲染。" },
      sendProductPromoToTimeline: { label: "发送产品宣传片到剪辑", description: "经页面确认，把当前项目 Product Promo 最近导出的 MP4 送到同一项目的剪辑时间线。先等待导出成功。" },
    };
    for (const name of Object.keys(productPromoOperations) as (keyof typeof productPromoOperations)[]) {
      const schema = productPromoOperations[name];
      tools.push({ name, ...descriptions[name], parameters: z.toJSONSchema(schema), executionMode: "sequential",
        promptGuidelines: name === "runProductPromo" ? ["优先读取当前项目的实际素材与已有动效工程。先预览并交给用户审阅，再按确认导出，最后发送到当前项目剪辑。返回项目与产物的相对路径，不猜测素材或渲染结果。"] : [],
        async execute(_id, input, signal) {
          const result = await canvas.call({ name, args: schema.parse(input) }, signal);
          return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
        },
      });
    }
  }
  const caseQuerySchema = z.strictObject({ query: z.string().trim().min(1).max(80).optional() });
  tools.push({
    name: "listMarketCases", label: "查找应用市场案例",
    description: "按题材、风格或模板名查找应用市场案例。返回详情与成片路径、所需素材及可传给 renderProjectTemplate 的模板 ID。",
    parameters: z.toJSONSchema(caseQuerySchema),
    async execute(_id, input) {
      const { query } = caseQuerySchema.parse(input);
      const terms = query?.toLowerCase().split(/\s+/) ?? [];
      const result = templateCatalog.flatMap(({ cover: _cover, ...item }) => {
        const themes = item.id === "vertical-beat" ? caseThemes : [];
        const searchable = [...Object.values(item).flatMap(value => typeof value === "string" ? [value] : Object.values(value)),
          ...themes.flatMap(theme => [theme.id, theme.name])];
        if (!terms.every(term => searchable.some(value => value.toLowerCase().includes(term)))) return [];
        return [{ ...item, detail: `#/home/cases/${item.id}`, preview: `/cases/${item.id}.mp4`,
          themes: themes.map(theme => ({ ...theme, preview: `/cases/${theme.id}.mp4` })) }];
      });
      // 项目案例与产品宣传片案例已下线（348 D3 / 上架机制 A），不再内联返回；
      // 案例展示数据统一来自 market/cases.json，由服务端清单接口下发。
      const matches = result;
      return { content: [{ type: "text", text: JSON.stringify(matches) }], details: matches };
    },
  });
  const templateInput = templateSlotsSchema.extend({ title: z.string().trim().min(1).max(200) });
  tools.push({
    name: "renderProjectTemplate", label: "渲染项目整集模板",
    description: "在当前项目渲染已确认的竖屏模板，返回 MP4 相对路径和时长。模板有竖屏卡点、产品三段、知识问答和数据简报。素材参数仅使用项目内已核对的路径。",
    parameters: z.toJSONSchema(templateInput), executionMode: "sequential",
    async execute(_id, input, signal) {
      const slots = templateInput.parse(input);
      const result = await renderTemplate(cwd, `exports/模板成片-${crypto.randomUUID()}.mp4`, slots, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  // N7: 在当前面板直接出图/出片。不依赖画布——剪辑台、设置页都能用；产物写进项目 assets（媒体库）。
  const mediaToolInput = z.strictObject({
    type: z.enum(["image", "video", "audio"]),
    prompt: z.string().trim().min(1).max(2000),
    model: z.string().trim().min(1).max(200).optional(),
    aspectRatio: z.string().regex(/^[1-9]\d{0,3}:[1-9]\d{0,3}$/).optional(),
    size: z.string().trim().min(1).max(32).optional(),
    resolution: z.string().trim().min(1).max(32).optional(),
    duration: z.number().positive().max(120).optional(),
    count: z.number().int().min(1).max(4).optional(),
    voice: z.string().trim().min(1).max(256).optional(),
    speed: z.number().min(0.5).max(2).optional(),
    background: z.enum(["auto", "transparent"]).optional(),
    format: z.string().trim().min(1).max(16).optional(),
    sampleRate: z.number().int().min(8000).max(192000).optional(),
  });
  tools.push({
    name: "generateMediaInPanel", label: "在当前面板生成图片/视频",
    description: "不依赖画布，直接按提示词生成图片或视频并保存到当前项目媒体库（assets/）。在任何面板（剪辑台、设置等）都能用，不会切换面板。"
      + "model 省略时自动选当前可用的第一个同类型模型（可用 providerId/modelId 或模型名指定）；aspectRatio 传比例字符串如 16:9、9:16、1:1；size 为图片分辨率（1K/2K/4K 等）；resolution 为视频分辨率；duration 为视频秒数；count 为生成次数 1–4；voice 为音色 id；speed 为音频语速；background 透明背景传 transparent。"
      + "返回每个产物的项目内相对路径、绝对路径与媒体类型；需要放进剪辑台时再用 importTimelineClip。",
    parameters: z.toJSONSchema(mediaToolInput), executionMode: "sequential",
    async execute(_id, input, signal) {
      const { type, prompt, model, aspectRatio, size, resolution, duration, count = 1, voice, speed, background, format, sampleRate } = mediaToolInput.parse(input);
      // ACT(task-68 P0)：五时间点日志（tool 开始 / 上游返回 / 落盘 / 时长探测 / 回传），
      // 用于定位「上游已扣费但客户端没拿到产物」到底断在哪一步；每条都带累计耗时。
      const startedAt = performance.now();
      const mark = (stage: string, extra: Record<string, unknown> = {}) => console.info("[generateMedia]", stage, {
        type, count, model: model ?? "(auto)", ...extra, elapsedMs: Math.round(performance.now() - startedAt),
      });
      mark("start", { aspectRatio, size, resolution, duration });
      const catalog = await listMediaModels();
      const candidates = catalog.filter(item => item.type === type);
      // 回退：有候选就不要让生成直接失败；记录是否发生了回退，返回给 LLM 便于自纠。
      const match = matchMediaModel(candidates, model);
      let picked = match.picked;
      const matched = match.matched;
      const requestedModel = model;
      if (!picked) picked = candidates[0];
      if (!picked) {
        const typeLabel = type === "image" ? "图片" : type === "video" ? "视频" : "音频";
        throw new Error(`当前没有可用的${typeLabel}模型，请先在设置里配置模型或渠道（可用模型：无）`);
      }
      mark("model.resolved", { picked: `${picked.providerId}/${picked.modelId}`, matched });
      const modelFallback = !!requestedModel && !matched;
      if (modelFallback) {
        const available = candidates.map(item => `${item.providerId}/${item.modelId}（${item.label}）`).join("、");
        console.warn(`[generateMediaInPanel] model "${requestedModel}" 未匹配，回退 ${picked.providerId}/${picked.modelId}；可用：${available}`);
      }
      // ACT(task-68 P0)：产物不丢 + 三态可辨。
      // 1) 每条独立 try/catch：count>1 时单条失败不拖垮整批；
      // 2) 用户取消/超时时，**已生成并落盘的产物照旧返回**（上游可能已扣费，不能白扣）；
      // 3) 失败/取消/超时都带回可读原因与 upstreamSubmitted 标记，供前端三态文案 + 计费透明提示。
      const outputs: { path: string; absolutePath: string; mimeType: string; mediaType: string; durationSeconds?: number }[] = [];
      type MediaFailureKind = "cancelled" | "timeout" | "failed";
      const failures: { index: number; kind: MediaFailureKind; reason: string; upstreamSubmitted: boolean }[] = [];
      // 超时阈值：图片 ≥180s、视频 ≥30min、音频 ≥5min（产品要求，避免上游还在跑就被判中断）。
      const timeoutMs = type === "image" ? 180_000 : type === "video" ? 30 * 60_000 : 5 * 60_000;
      const timeoutController = new AbortController();
      const timeoutTimer = setTimeout(() => timeoutController.abort(new Error("生成超时")), timeoutMs);
      const combinedSignal = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal;
      try {
        for (let index = 0; index < count; index += 1) {
          if (signal?.aborted) {
            failures.push({ index, kind: "cancelled", reason: "已取消（你点的停止）", upstreamSubmitted: false });
            break;
          }
          const request = {
            providerId: picked.providerId, modelId: picked.modelId, prompt,
            ...(aspectRatio ? { ratio: aspectRatio } : {}),
            ...(size ? { size } : {}),
            ...(resolution ? { resolution } : {}),
            ...(duration ? { duration } : {}),
            ...(voice ? { voice } : {}),
            ...(speed && speed !== 1 ? { speed } : {}),
            ...(background === "transparent" ? { other: { background: "transparent" } } : {}),
            ...(format ? { format } : {}),
            ...(sampleRate ? { sampleRate } : {}),
          };
          // 进入生成即视为「可能已提交上游」：失败时用于计费透明提示（宁可提示也不让用户以为免费）。
          try {
            const generated = modelGateway.enabled() && picked.providerId === "multiTenant"
              ? await (async () => {
                  const actor = currentIdentity();
                  if (!actor) throw Object.assign(new Error("请先登录 算力汇"), { status: 401 });
                  const taskId = crypto.randomUUID();
                  await mediaTasks.start(cwd, taskId, type, request, {}, actor);
                  return mediaTasks.wait(cwd, taskId, actor, combinedSignal);
                })()
              : await generateMedia(cwd, type, request, combinedSignal);
            mark("upstream.return", { index, files: generated.length });
            for (const item of generated) {
              const absolute = isAbsolute(item.path) ? item.path : resolve(cwd, item.path);
              // B：生成时就探测好时长，调用方（聊天卡片）可直接带 outPoint，省一次探测。
              const durationSeconds = item.mediaType === "image"
                ? undefined
                : await probeMediaDuration(cwd, absolute, combinedSignal).catch(() => undefined);
              const bytes = await stat(absolute).then(info => info.size).catch(() => undefined);
              outputs.push({
                path: relative(cwd, absolute).replaceAll("\\", "/"), absolutePath: absolute, mimeType: item.mimeType, mediaType: item.mediaType,
                ...(durationSeconds !== undefined ? { durationSeconds: Math.round(durationSeconds * 1000) / 1000 } : {}),
              });
              mark("saved", { index, path: relative(cwd, absolute).replaceAll("\\", "/"), bytes: bytes ?? null, durationSeconds: durationSeconds ?? null });
            }
          } catch (error) {
            const cancelled = Boolean(signal?.aborted);
            const timedOut = timeoutController.signal.aborted;
            const reason = error instanceof Error ? error.message : String(error);
            const kind: MediaFailureKind = cancelled ? "cancelled" : timedOut ? "timeout" : "failed";
            failures.push({ index, kind, reason, upstreamSubmitted: true });
            mark("item.failed", { index, kind, reason: reason.slice(0, 160) });
            // 用户取消：不再继续生成剩余条数（避免继续扣费）；单条失败则继续尝试其它条。
            if (cancelled) break;
          }
        }
      } finally {
        clearTimeout(timeoutTimer);
      }
      if (!outputs.length) {
        const first = failures[0];
        const kindLabel = first?.kind === "cancelled" ? "已取消（你点的停止）" : first?.kind === "timeout" ? "生成超时" : "生成失败";
        const billingNote = failures.some(item => item.upstreamSubmitted) ? "；上游可能已产生费用" : "";
        throw new Error(`${kindLabel}：${first?.reason ?? "没有返回任何产物"}${billingNote}`);
      }
      const cancelled = failures.some(item => item.kind === "cancelled");
      const partial = failures.length > 0;
      const result = {
        status: cancelled ? "cancelled" : partial ? "partial" : "generated",
        model: { providerId: picked.providerId, modelId: picked.modelId, label: picked.label },
        ...(modelFallback ? { modelFallback: true, requestedModel } : {}),
        items: outputs, count: outputs.length,
        ...(partial ? {
          failures,
          billing: { upstreamSubmitted: failures.some(item => item.upstreamSubmitted) },
          note: cancelled
            ? "已取消：本次已生成并保存的产物仍可用（上游可能已产生费用）；可重试未完成的部分"
            : "部分失败：已成功的产物仍可用（上游可能已产生费用）；可重试失败的部分",
        } : {}),
        hint: "产物已在项目媒体库（assets/）；要放进剪辑台，用 importTimelineClip 指定 path 与 outPoint",
      };
      mark("result", { items: outputs.length });
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  // 只读工具：Agent 目前只有「改」没有「看」，这两个补上「我有哪些项目 / 我还剩多少算力」。
  const listProjectsInput = z.strictObject({
    limit: z.number().int().min(1).max(50).optional(),
  });
  tools.push({
    name: "listProjects", label: "列出工作区项目",
    description: "列出本机工作区里的项目（名称、最近修改时间、是否已有时间线）。"
      + "当用户问「我有哪些项目」「我之前做的那个片」「我上周做的工程」「我的项目在哪」时，先调用它再回答；"
      + "默认返回最近修改的 10 个，可用 limit 调整（1-50）。只读，不会修改任何项目。",
    parameters: z.toJSONSchema(listProjectsInput), executionMode: "sequential",
    async execute(_id, input) {
      const { limit = 10 } = listProjectsInput.parse(input);
      try {
        const projects = await listWorkspaceProjects(limit);
        const payload = {
          status: "ok" as const,
          count: projects.length,
          projects,
          hint: projects.length
            ? "按最近修改倒序；要看某个项目里的内容，用其它工具读它的时间线/素材。"
            : "工作区里还没有项目（可在 Lumo 首页新建项目）。",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const payload = { status: "unknown" as const, reason: `读取工作区项目失败：${reason}` };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      }
    },
  });
  tools.push({
    name: "readAccountBalance", label: "查询账号余额",
    description: "查询当前 Lumo 账号的剩余算力/积分与今日消耗。"
      + "当用户问「我还剩多少算力」「我的额度/积分还剩多少」「今天用了多少」时调用；"
      + "未登录或接口不可达时返回 status=unknown 与原因，绝不编造数字。只读，不消耗算力。",
    parameters: z.toJSONSchema(z.strictObject({})), executionMode: "sequential",
    async execute() {
      const unknown = (reason: string) => {
        const payload = { status: "unknown" as const, reason };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      };
      const token = getAccountToken();
      if (!token) return unknown("未登录 Lumo 账号，无法查询余额；可在「设置 → 账号」登录后重试");
      try {
        const preview = await getChannel().getPreviewData({ token });
        const today = preview.daily?.at(-1);
        // 平台模式：再补一条托管子账号余额（查不到就注明 unknown，不影响账号余额返回）。
        let platform: { balance: number } | { unknown: string } | undefined;
        if (modelGateway.enabled()) {
          const actor = currentIdentity();
          if (actor?.role === "user") {
            platform = await hosting.getUserSubAccountKey(actor.id)
              .then(key => hosting.getBalance(key))
              .then(balance => ({ balance }))
              .catch(error => ({ unknown: error instanceof Error ? error.message : String(error) }));
          } else {
            platform = { unknown: "当前不是子账号身份，无法查询平台子账号余额" };
          }
        }
        const payload = {
          status: "ok" as const,
          balance: {
            totalPoints: preview.totalPoints,
            bonusBalance: preview.bonusBalance,
            totalConsumption: preview.totalConsumption,
          },
          ...(today ? { today: { date: today.date, total: today.total } } : {}),
          ...(platform ? { platform } : {}),
          unit: "算力点数（Lumo 账号口径）",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      } catch (error) {
        return unknown(`查询账号余额失败：${error instanceof Error ? error.message : String(error)}`);
      }
    },
  });
  // 只读工具：画布全量节点（此前 Agent 只拿到本轮被带上的当前节点，回答不了「画布上有什么」）。
  const listCanvasNodesInput = z.strictObject({
    type: z.string().trim().min(1).max(100).optional().describe("只列该类型的节点，例如 image、video、text"),
    query: z.string().trim().max(200).optional().describe("按节点 ID 或名称过滤"),
    limit: z.number().int().min(1).max(50).optional().describe("本页最多返回多少条，默认 20"),
    cursor: z.string().max(4096).optional().describe("续页：把上一次返回的 nextCursor 原样传入"),
  });
  tools.push({
    name: "listCanvasNodes", label: "列出画布节点",
    description: "只读列出当前画布的全部节点（ID、类型、名称、是否选中），支持按类型/关键词过滤与分页。"
      + "当用户问「画布上有什么」「有哪些节点」「这个画布里的素材/分镜都有哪些」时先调用它，不要凭记忆或只按本轮带上的节点回答。"
      + "默认一页 20 条；返回 hasMore=true 时把 nextCursor 原样传回 cursor 继续。不返回节点正文与函数定义，需要细节再用其它画布工具按 ID 读。",
    parameters: z.toJSONSchema(listCanvasNodesInput), executionMode: "sequential",
    async execute(_id, input, signal) {
      const args = listCanvasNodesInput.parse(input);
      const unknown = (reason: string) => {
        const payload = { status: "unknown" as const, reason };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      };
      if (!canvas) return unknown("当前对话未连接画布，无法列出节点；请在画布项目里重新发送消息");
      try {
        const result = await canvas.call({ name: "findCanvasNodes", args: {
          limit: args.limit ?? 20,
          ...(args.type ? { types: [args.type] } : {}),
          ...(args.query ? { query: args.query } : {}),
          ...(args.cursor ? { cursor: args.cursor } : {}),
        } }, signal) as { canvasId?: string; nodes?: { id: string; type?: string; label?: string; selected?: boolean }[]; hasMore?: boolean; nextCursor?: string | null; totalNodes?: number } | undefined;
        const payload = {
          status: "ok" as const,
          canvasId: result?.canvasId,
          totalNodes: result?.totalNodes,
          count: result?.nodes?.length ?? 0,
          nodes: (result?.nodes ?? []).map(node => ({ id: node.id, type: node.type, title: node.label, ...(node.selected ? { selected: true } : {}) })),
          hasMore: !!result?.hasMore,
          ...(result?.nextCursor ? { nextCursor: result.nextCursor } : {}),
          hint: "totalNodes 是画布节点总数而非命中数；hasMore 为 true 时用 nextCursor 续页。",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      } catch (error) {
        return unknown(`读取画布节点失败：${error instanceof Error ? error.message : String(error)}`);
      }
    },
  });
  // 只读工具：技能搜索（本地已安装 + 技能市场），补 available_skills 目录「无法按关键词找」的缺口。
  const searchSkillsInput = z.strictObject({
    query: z.string().trim().min(1).max(100).describe("关键词，匹配技能名称与描述"),
    limit: z.number().int().min(1).max(20).optional().describe("每类最多返回多少条，默认 8"),
  });
  tools.push({
    name: "searchSkills", label: "搜索技能",
    description: "按关键词搜索本机已安装技能与 Lumo 技能市场，返回名称、描述、是否可用与路径。"
      + "当用户问「有没有 XXX 技能」「能不能做 XXX」「有没有现成流程」时先调用它，再决定用 read 打开哪个 SKILL.md；"
      + "available=true 表示本机已安装可直接用，false 时 reason 说明原因（未安装 / 未登录查不到市场）。只读，不安装任何东西。",
    parameters: z.toJSONSchema(searchSkillsInput), executionMode: "sequential",
    async execute(_id, input, signal) {
      const { query, limit = 8 } = searchSkillsInput.parse(input);
      const keyword = query.toLocaleLowerCase();
      const matches = (value: string | undefined) => typeof value === "string" && value.toLocaleLowerCase().includes(keyword);
      // ACT: 没有工作区时技能目录不可用，静默降级为只查市场（workdir 由会话提供）。
      let localSkills: ReturnType<ReturnType<typeof createSkillContext>["list"]> = [];
      try { localSkills = createSkillContext(cwd).list(); } catch { localSkills = []; }
      const local = localSkills.filter(skill => matches(skill.name) || matches(skill.description)).slice(0, limit).map(skill => ({
        name: skill.name, description: (skill.description ?? "").slice(0, 300), available: true, path: skill.filePath,
        source: "local" as const, ...(skill.disableModelInvocation ? { note: "该技能需用户手动触发" } : {}),
      }));
      const market: { name: string; description?: string; available: boolean; reason?: string; source: "market"; id: number; version?: string }[] = [];
      let marketNote: string | undefined;
      try {
        const result = await searchPluginMarket({ searchKeyword: query, type: "skill", page: 1, limit }, signal);
        const installed = new Set(localSkills.map(skill => skill.name.toLocaleLowerCase()));
        for (const item of result.list) {
          const isInstalled = installed.has(item.name.toLocaleLowerCase());
          market.push({ name: item.name, description: item.desc, available: isInstalled, ...(isInstalled ? {} : { reason: "未安装" }), source: "market", id: item.id, version: item.version });
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        // 渠道层未登录时会回英文；统一成产品文案，本地技能结果不受影响。
        marketNote = /login|登录|not logged/i.test(detail) ? "技能市场需要登录 Lumo 账号才能搜索；本地技能仍可用" : `技能市场暂不可用：${detail}`;
      }
      const payload = {
        status: "ok" as const,
        query,
        localCount: local.length,
        local,
        marketCount: market.length,
        market,
        ...(marketNote ? { marketNote } : {}),
        hint: local.length || market.length ? "先看 available=true 的本地技能，用 read 打开它的 SKILL.md 再执行；市场技能需用户确认后才能安装。" : "没有匹配的技能；可以换更短的关键词，或直接用现有工具完成任务。",
      };
      return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
    },
  });
  const names = new Set(tools.map(tool => tool.name));
  const context = createAgentToolContext(cwd, {}, canvas, question);
  function appendTools(definitions: ToolDefinition[], prompt: string, label: string) {
    for (const tool of definitions) {
      if (!tool.name || typeof tool.execute !== "function") throw new Error(t`${label} 返回了无效的工具`);
      if (names.has(tool.name)) throw new Error(t`工具名称重复：${tool.name}`);
      names.add(tool.name);
      tools.push({ ...tool, promptGuidelines: [...(prompt ? [prompt] : []), ...(tool.promptGuidelines ?? [])] });
    }
  }
  const nodeServices = await listNodeServerTools();
  for (const item of nodeServices) {
    const { plugin, metadata, config } = await loadNodeServerTool(item.name);
    appendTools(await plugin.createTools({ ...context, config }), metadata.prompt ?? "", item.displayName);
  }
  for (const item of await listTools()) {
    if (nodeServices.some(node => node.name === item.name)) continue;
    if (!item.enabled) continue;
    if (item.loadError) throw new Error(`${item.displayName}：${item.loadError}`);
    const { plugin, metadata } = await loadTool(item.name);
    const config = validateToolConfig(plugin, item.config);
    const definitions = await plugin.createTools({ ...context, config });
    appendTools(definitions, metadata.prompt ?? "", item.displayName);
  }
  if (includeMcp) appendTools(await createMcpAgentTools(), "", "MCP");
  return tools;
}
