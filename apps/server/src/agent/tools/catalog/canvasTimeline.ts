import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { isAbsolute, relative, resolve } from "node:path";
import { isWithin } from "@/utils/workspace/files";
import { automaticFilmSchema, productPromoOperations, studioDisabledSchema, studioSpeedSchema, studioTrimSchema, studioVolumeSchema, timelineOperations } from "@/agent/bridge/canvas";
import { probeMediaDuration } from "../shared/mediaProbe";

import type { ToolModule } from "../types";

export const toolModule: ToolModule = {
  id: "canvasTimeline",
  label: "画布/时间线/Studio",
  create({ cwd, canvas, question: _question }) {
    const tools: ToolDefinition[] = [];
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

    return tools;
  },
};
