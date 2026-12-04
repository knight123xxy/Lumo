import { caseThemes, productPromoCase, projectCase, templateCatalog } from "@/lib/templateCatalog";
import { t } from "@/lib/i18n";
import { listMediaModels, generateMedia } from "@/utils/media/generation";
import { createWorkspaceFfmpeg, executeWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { analyzeSong, analyzeSongSchema, proposeSong, proposeSongSchema, renderSongPreview, previewSongSchema, editSongSceneSchema, songVersionSchema, renderSongSceneEdit, renderSongExport } from "@/utils/lyricMv";
import { createBrowserContext } from "@/utils/browser";
import { createSandboxContext } from "@lumo/tool-sandbox/host";
import { canvasSchemas, isNodeToolAllowed, nodeToolPermissionsSchema } from "@lumo/tool-canvas/runtime";
import { getRuntimePlatform } from "@/lib/platform";
import { importImage } from "@/utils/workspace/chatImages";
import { basename, dirname, join, relative, resolve } from "node:path";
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
import { modelGateway, requireDirectModelAccess } from "@/utils/multiTenant/gateway";
import { z } from "zod";
import { productPromoOperations, studioVolumeSchema, studioSpeedSchema, studioTrimSchema, studioDisabledSchema, automaticFilmSchema, importVideoCodingPlanSchema, timelineOperations } from "@/agent/bridge/canvas";
import { renderTemplate, templateSlotsSchema } from "@/utils/showcase";
import * as mediaTasks from "@/utils/media/tasks";
import { directorInput } from "@/utils/filmWorkflow/contentDirector";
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
    if (!modelGateway.enabled()) return generateMedia(cwd, mediaType, request, signal);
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

// 供确认卡片展示的中文名，与 render.ts 的风格保持一致。
const lyricStyleNames: Record<string, string> = { pixel: "像素街机", paper: "纸偶剧场", editorial: "杂志排印", neon: "霓虹光轨" };
const lyricStyleTreatments: Record<string, string[]> = {
  pixel: ["像素逐字点亮", "街机字幕条滑入", "像素方块拼字", "像素残影逐行展开"],
  paper: ["纸片从两侧合拢", "翻页揭示歌词", "剪纸幕布升起", "卡片叠放露出文字"],
  editorial: ["粗体关键词先出现", "文字沿版心逐行展开", "双栏文字错拍进场", "边注先浮现再落主标题"],
  neon: ["光线描出字形", "光束横扫揭开歌词", "轮廓字逐层叠亮", "发光文字沿纵深推进"],
};

export async function createAgentTools(cwd: string, canvas?: CanvasContext, question?: QuestionContext, includeMcp = true,
  textTransport?: AgentTextTransport): Promise<ToolDefinition[]> {
  const tools: ToolDefinition[] = [];
  if (question) tools.push({
    name: "draftContentDirections", label: "生成内容导演讲法或脚本",
    description: "根据当前项目、用户原话和硬性要求生成两到三个候选讲法。展示讲法并等用户明确选择。选案后沿用同一主题和硬性要求，传入用户选定的 selectedDirectionId，按项目已保存的时长和资料卡生成脚本。有效结果保存到项目，未结构化时展示原文并说明。",
    promptGuidelines: [
      "用户要求科普内容导演时，复用当前项目已有资料。缺少资料时，若已启用 web_search 和 web_fetch，先搜索并阅读可靠原文，再用 saveContentResearch 提交来源和事实卡供用户审核。搜索摘要不能作为已核实的依据。检索工具不可用或未找到原文时，说明缺口并保留待核实状态。",
      "用户指定 DeepSeek V4.1 Flash 1017 时传 modelId: deepseek-v4.1-flash-1017。只有用户明确选择了已展示的候选讲法，才传 selectedDirectionId。",
    ],
    parameters: z.toJSONSchema(directorInput, { io: "input" }), executionMode: "sequential",
    async execute(_id, input, signal) {
      const deadline = AbortSignal.timeout(120_000);
      const { runContentDraft } = await import("@/utils/filmWorkflow");
      const result = await runContentDraft(cwd, directorInput.parse(input), signal ? AbortSignal.any([signal, deadline]) : deadline, textTransport);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (question) {
    const { contentResearchInput, readContentResearch, saveContentResearch } = await import("@/utils/filmWorkflow");
    tools.push({
      name: "readContentResearch", label: "读取科普简报与资料",
      description: "读取当前工程已保存的时长、简报、候选讲法、来源和事实卡。开始调研或继续选案前使用。",
      parameters: z.toJSONSchema(z.strictObject({})),
      async execute(_id, _input, signal) {
        signal?.throwIfAborted();
        const result = await readContentResearch(cwd);
        signal?.throwIfAborted();
        return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
      },
    });
    tools.push({
      name: "saveContentResearch", label: "审核并保存科普资料",
      description: "将当前工程调研得到的来源和事实卡追加到工程。先展示完整资料供用户审核。只有亲自核对了原文的数字才标为 verified。无法确认的数字标为 pending 或留空。",
      parameters: z.toJSONSchema(contentResearchInput), executionMode: "sequential",
      async execute(toolCallId, input, signal) {
        const research = contentResearchInput.parse(input);
        const result = await saveContentResearch(cwd, research, async () => {
          const answer = await question.ask(toolCallId, {
            title: "审核科普资料",
            question: JSON.stringify(research, null, 2),
            fields: [{ field: "approved", title: "保存以上来源与事实卡", type: "switch", required: true }],
          }, signal);
          return !answer.skipped && answer.values?.approved === true;
        }, signal);
        return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
      },
    });
  }
  tools.push({
    name: "narrateVoiceScript", label: "按句合成配音",
    description: "把当前科普脚本的句子逐句合成为配音，返回每句的音频路径与解码时长。只传需要配音的句子；同一文本、音色、语速和模型命中缓存，不会重复合成或重复计费。单句 30 秒超时，失败重试两次后只标记该句。需要先在设置里配置语音供应商。",
    promptGuidelines: [
      "开始前先读取工程脚本，把要配音的句子连同 id 一起传入，保持原句顺序。",
      "改一句台词时只传这一句，其余句子的音频与时长不变。",
      "返回里有 error 的句子要单独说明原因并可重试，不要把整片失败。",
    ],
    parameters: z.toJSONSchema(z.strictObject({
      providerId: z.string().trim().min(1).max(120).describe("语音供应商 ID，例如 minimaxAudio"),
      modelId: z.string().trim().min(1).max(200).describe("语音模型 ID，例如 speech-02-hd"),
      voice: z.string().trim().min(1).max(256).describe("音色上游 ID，须在供应商白名单内"),
      speed: z.number().finite().min(0.4).max(2.5).optional().describe("语速，科普默认 0.95、口播默认 1.0"),
      lines: z.array(z.strictObject({ id: z.string().min(1).max(64), text: z.string().trim().min(1).max(2000) })).min(1).max(200),
    })),
    executionMode: "sequential",
    async execute(_id, input, signal) {
      const { synthesizeVoiceScript, voiceScriptInput } = await import("@/utils/filmWorkflow/narration");
      const deadline = AbortSignal.timeout(600_000);
      const lines = await synthesizeVoiceScript(cwd, voiceScriptInput.parse(input), signal ? AbortSignal.any([signal, deadline]) : deadline);
      return { content: [{ type: "text", text: JSON.stringify({ lines }) }], details: { lines } };
    },
  });
  tools.push({
    name: "analyzeLyricMvSong", label: "分析歌词 MV 歌曲",
    description: "读取当前项目内歌曲的时长与可选 LRC 时间轴，或校验指定选段。audioPath 和 lrcPath 都可省略：省略时自动使用项目里的音频。项目里没有音频时，请用户把歌曲拖进对话框或点歌词 MV 节点的上传按钮，不要向用户索要文件路径。时间单位为原曲毫秒。没有 LRC 时提示用户补充歌词或时间码。",
    parameters: z.toJSONSchema(analyzeSongSchema),
    async execute(_id, input, signal) {
      const result = await analyzeSong(cwd, analyzeSongSchema.parse(input), signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (!canvas) tools.push({
    name: "proposeLyricMvPlans", label: "生成歌词 MV 画面故事",
    description: "根据用户已确认的原曲毫秒选段和歌词意境，返回四个互不相同的画面故事方案。每案给出片名、简介、开场钩子、结尾兑现和 3–6 个可见动作节拍，并各自使用一种画风。再次调用时传入上次已展示的 name 与 description 作为 prior，避免重复。音频与歌词路径可省略，省略时自动使用项目里的音频；不要向用户索要路径。返回各案供用户选案。",
    parameters: z.toJSONSchema(proposeSongSchema),
    async execute(_id, input, signal) {
      const result = await proposeSong(cwd, { ...proposeSongSchema.parse(input), story: true }, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (canvas && question) {
    const nodeContext = createAgentToolContext(cwd, {}, canvas).canvas!;
    const nodeSelectionSchema = z.strictObject({ nodeId: z.string().min(1).max(256) });
    const selectionSchema = z.object({
      song: z.string(), range: z.object({ startMs: z.number(), endMs: z.number() }), reviewToken: z.uuid(),
      selection: z.object({
        name: z.string(), description: z.string(), style: z.string(), styleName: z.string(),
        hook: z.string().optional(), payoff: z.string().optional(), beats: z.array(z.string()).optional(),
      }),
    });
    tools.push({
      name: "renderLyricMvPreview", label: "在画布生成歌词 MV 预览",
      description: "仅在用户在歌词 MV 节点选定画面故事后调用。读取该节点用户实际选中的故事、选段和方案，等待页面确认，然后把可播放预览写回同一节点。",
      parameters: z.toJSONSchema(nodeSelectionSchema), executionMode: "sequential",
      async execute(toolCallId, input, signal) {
        const { nodeId } = nodeSelectionSchema.parse(input);
        const selected = selectionSchema.safeParse(await nodeContext.call({ name: "nodeTools", args: { nodeId, name: "node:getLyricMvSelection", args: {} } }, signal));
        if (!selected.success) throw new Error("请先在画布选定画面故事");
        const { song, range, selection, reviewToken } = selected.data;
        const answer = await question.ask(toolCallId, {
          title: "确认生成歌词 MV 预览",
          question: `歌曲：${song}\n段落：原曲 ${range.startMs / 1000}–${range.endMs / 1000} 秒\n画面故事：《${selection.name}》\n${selection.description}\n画风：${selection.styleName}`,
          fields: [{ field: "approved", title: "确认生成", type: "switch", required: true }],
        }, signal);
        signal?.throwIfAborted();
        if (answer.skipped || answer.values?.approved !== true) {
          const result = { rendered: false, reason: "userDeclined" };
          return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
        }
        const result = z.object({ output: z.string().min(1), versionId: z.uuid(), durationMs: z.number().positive() }).parse(
          await nodeContext.call({ name: "nodeTools", args: { nodeId, name: "node:pickLyricMvPlan", args: { reviewToken } } }, signal),
        );
        return { content: [{ type: "text", text: JSON.stringify({ ...result, nodeId, playback: "请在画布歌词 MV 节点播放预览" }) }], details: result };
      },
    });
  }
  if (!canvas && question) tools.push({
    name: "renderLyricMvPreview", label: "生成歌词 MV 有声预览",
    description: "按用户选定的歌词 MV 画面故事渲染最多 12 秒的有声预览。使用同一项目的音频、可选 LRC、原曲毫秒区间，以及 proposeLyricMvPlans 返回的 storyPlan 和 storyRange。经页面确认后返回 MP4 路径和可重开的版本。",
    parameters: z.toJSONSchema(previewSongSchema), executionMode: "sequential",
    async execute(toolCallId, input, signal) {
      const args = previewSongSchema.parse(input);
      const { startMs, endMs } = args.range;
      // 确认卡片写清用户能看懂的信息：哪首歌、哪一段、哪个故事。
      const storyName = args.storyPlan?.name ?? lyricStyleNames[args.style] ?? args.style;
      const storyLine = args.storyPlan?.description ?? lyricStyleTreatments[args.style]?.[args.treatment ?? 0] ?? "";
      const answer = await question.ask(toolCallId, {
        title: "确认生成歌词 MV 预览",
        question: `歌曲：${(args.audioPath ?? "项目内音频").split("/").at(-1) ?? "项目内音频"}\n段落：原曲 ${(startMs / 1000).toFixed(1)}–${(Math.min(endMs, startMs + 12_000) / 1000).toFixed(1)} 秒\n画面故事：《${storyName}》\n${storyLine}`,
        fields: [{ field: "approved", title: "确认生成", type: "switch", required: true }],
      }, signal);
      signal?.throwIfAborted();
      const result = !answer.skipped && answer.values?.approved === true
        ? await renderSongPreview(cwd, args, signal)
        : { rendered: false, reason: "userDeclined" };
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });
  if (question) {
    const operations = [
      {
        name: "editLyricMvScene", label: "修改歌词 MV 场景",
        description: "使用当前项目中已保存版本的 versionId 和场景 ID 修改该场景的歌词。经页面确认后生成新版本，可继续读取原版本。",
        schema: editSongSceneSchema,
        describe: (input: unknown) => {
          const { versionId, sceneId, text } = editSongSceneSchema.parse(input);
          return `${versionId}\n${sceneId}\n${text || "清除该场景歌词"}`;
        },
        render: (input: unknown, signal?: AbortSignal) => renderSongSceneEdit(cwd, editSongSceneSchema.parse(input), signal),
      },
      {
        name: "exportLyricMvSelection", label: "导出歌词 MV 选段",
        description: "按当前项目中已保存的 versionId 导出完整选段，保留歌词修改。经页面确认后返回新版本和项目内 MP4 路径。",
        schema: songVersionSchema,
        describe: (input: unknown) => songVersionSchema.parse(input).versionId,
        render: (input: unknown, signal?: AbortSignal) => renderSongExport(cwd, songVersionSchema.parse(input).versionId, signal),
      },
    ];
    for (const { name, label, description, schema, describe, render } of operations) {
      tools.push({ name, label, description, parameters: z.toJSONSchema(schema), executionMode: "sequential",
        async execute(toolCallId, input, signal) {
          const details = describe(input);
          const answer = await question.ask(toolCallId, {
            title: label, question: details,
            fields: [{ field: "approved", title: "确认执行", type: "switch", required: true }],
          }, signal);
          signal?.throwIfAborted();
          const result = !answer.skipped && answer.values?.approved === true
            ? await render(input, signal) : { rendered: false, reason: "userDeclined" };
          return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
        },
      });
    }
  }
  if (canvas?.embeddedTimeline) {
    const descriptions = {
      readTimeline: { label: "读取内置时间线", description: "读取当前项目内置时间线的播放头、所选片段与其区间，以及按起点排列的片段列表。时间单位为秒，使用 nextOffset 读取下一页。", },
      trimTimelineClip: { label: "裁切内置时间线片段", description: "用读取结果返回的片段 ID 裁切视频或音频。start 和 end 是保留的源素材秒数，必须在当前源入点与出点内。保留时间线起点，其他片段不移动。页面确认后保存，可在时间线撤销。" },
      tightenTimelineSpeech: { label: "处理口播停顿", description: "处理内置时间线中一段未裁切且未变速的音视频。tighten 缩短沉默，speedUp 加速停顿。页面确认后另存媒体并更新片段，可撤销。已有字幕或会碰到下一段时须先手动处理。" },
      subtitleTimelineSpeech: { label: "识别口播字幕", description: "在支持音频识别的浏览器里为指定音视频片段按句或短语生成多条可编辑字幕，每条有独立起止时间，可逐条修改。先完成停顿处理，确保字幕跟随最终片段。需要页面确认。" },
      exportTimelineMp4: { label: "导出时间线 MP4", description: "经页面确认，将当前内置时间线导出到项目内，保留可编辑工程，有字幕时使用可切换字幕轨。" },
      subtitleTimelineFromScript: { label: "按文稿生成字幕", description: "识别服务不可用或用户已有文稿时，按文稿断句生成多条独立字幕条并对齐到指定片段区间，可逐条修改。需要页面确认。" },
      setTimelineClipVolume: { label: "调整内置时间线片段音量", description: "用读取结果返回的视频或音频片段 ID 调整音量。0 为静音，1 为原音量，2 为两倍音量。页面确认后保存，可在时间线撤销。" },
    };
    for (const name of Object.keys(timelineOperations) as (keyof typeof timelineOperations)[]) {
      const schema = timelineOperations[name];
      tools.push({
        name, ...descriptions[name], parameters: z.toJSONSchema(schema), executionMode: "sequential",
        ...(name === "readTimeline" ? { promptGuidelines: ["用户要求局部剪辑时先读取当前时间线。优先根据当前选区或用户指定的顺序、轨道和时间定位片段；有歧义则询问。用原生剪辑工具执行并以实际结果为准，不直接写时间线 JSON。"] } : {}),
        async execute(_id, input, signal) {
          const result = await canvas.call({ name, args: schema.parse(input) }, signal);
          return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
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
  if (canvas?.videoCodingTimeline) tools.push({
    name: "importVideoCodingPlan", label: "将已保存场景分轨入剪辑台",
    description: "用户要求入轨时，将当前项目内明确选定的已保存歌词 MV 或知识讲解版本追加到内置时间线。使用真实返回的归档版本 ID 和工作流类型。镜头未完成时先完成渲染。",
    parameters: z.toJSONSchema(importVideoCodingPlanSchema), executionMode: "sequential",
    async execute(_id, input, signal) {
      const result = await canvas.call({ name: "importVideoCodingPlan", args: importVideoCodingPlanSchema.parse(input) }, signal);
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
      const projects = terms.every(term => Object.values(projectCase).some(value => (typeof value === "string" ? value : Object.values(value).join(" ")).toLowerCase().includes(term)))
        ? [{ ...projectCase, detail: `#/home/cases/${projectCase.id}`, copyFromDetail: true }]
        : [];
      const promo = terms.every(term => [productPromoCase.name, "Product Promo OpenMotion 产品宣传 产品录屏 动效", productPromoCase.id].some(value => value.toLowerCase().includes(term)))
        ? [{ ...productPromoCase, detail: `#/home/cases/${productPromoCase.id}`, studio: "Product Promo" }] : [];
      const matches = [...result, ...projects, ...promo];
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
