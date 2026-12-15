import { readFile, readdir } from "@lumo/file";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { activeResource } from "@/utils/resources/registry";
import { findResource } from "@/utils/resources/manifest";
import { cancelLemoJob, enqueueLemoJob, estimateLemoSeconds, getLemoJob, validateLemoProjectFiles } from "@/utils/resources/lemoJobs";
import { matchStyle } from "@/utils/resources/styleMatch";
import type { ToolModule } from "../types";

// ACT(task-91 M3)：lemo 渲染工具。异步：立即返回 taskId/排队位置/ETA；进度用 lemoRenderStatus 查询；
// 未安装引擎/风格包时返回 resource_missing（由 D2 确认框直达下载）。

type StyleEntry = { slug: string; name: string; cn: string; category: string; needsImage?: boolean };

async function listStyles(): Promise<StyleEntry[]> {
  const styles = await activeResource("lemo-styles");
  if (!styles) return [];
  const directory = join(styles.payloadPath, "styles");
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const result: StyleEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const raw = await readFile(join(directory, entry.name, "style.json"), "utf8").catch(() => null);
    let meta: Record<string, unknown> = {};
    if (raw) { try { meta = JSON.parse(raw) as Record<string, unknown>; } catch { meta = {}; } }
    result.push({
      slug: entry.name,
      name: typeof meta.en === "string" ? meta.en : entry.name,
      cn: typeof meta.cn === "string" ? meta.cn : "",
      category: typeof meta.category_cn === "string" ? meta.category_cn : (typeof meta.category_en === "string" ? meta.category_en : ""),
      needsImage: Array.isArray(meta.needs) && (meta.needs as unknown[]).includes("image-generation"),
    });
  }
  return result;
}

export const toolModule: ToolModule = {
  id: "lemo",
  label: "lemo 风格渲染",
  create({ cwd }) {
    const renderInput = z.strictObject({
      style: z.string().trim().min(1).max(120).describe("lemo 风格：slug（如 art-deco）或中文/英文名"),
      script: z.string().trim().max(4000).optional().describe("占位模式的画面文案/脚本；有 projectFiles 时可省略"),
      projectFiles: z.record(z.string(), z.string()).optional()
        .describe("Agent 按 STYLE.md 写的工程文件（必须含 index.html 与 window.DUR/render(t)/READY 契约）；传入则跳过占位生成器"),
      duration: z.number().min(1).max(120).optional().describe("片长秒数，默认 10"),
      aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:5"]).optional().describe("画幅，默认 16:9"),
      outputName: z.string().trim().max(80).optional().describe("产物文件名（不含扩展名）"),
    });
    const tools: ToolDefinition[] = [{
      name: "lemoRender", label: "lemo 渲染出片",
      description: "用 lemo 引擎渲染 MP4（异步队列，CPU 密集，全局同时只渲染一条）。"
        + "优先用法：读风格包的 STYLE.md，按契约写 index.html+main.js 放进 projectFiles；不传 projectFiles 时用占位生成器兜底（仅文字卡片）。"
        + "立即返回 taskId 与前面排队数量、预估耗时；用 lemoRenderStatus 查进度，用 lemoRenderCancel 取消。"
        + "产物写入项目 assets/lemo/，可直接进剪辑台。未安装引擎/风格包时返回 resource_missing（界面可直达下载）。",
      parameters: z.toJSONSchema(renderInput), executionMode: "sequential",
      async execute(_id, rawInput) {
        const input = renderInput.parse(rawInput);
        const engine = await activeResource("lemo-engine");
        const stylesResource = await activeResource("lemo-styles");
        const missing = !engine || !stylesResource;
        if (missing) {
          const payload = {
            status: "resource_missing" as const,
            resources: [
              !engine ? { id: "lemo-engine", name: findResource("lemo-engine")?.name, size: findResource("lemo-engine")?.size, license: findResource("lemo-engine")?.license, installSize: findResource("lemo-engine")?.installSize } : null,
              !stylesResource ? { id: "lemo-styles", name: findResource("lemo-styles")?.name, size: findResource("lemo-styles")?.size, license: findResource("lemo-styles")?.license, licenseNote: findResource("lemo-styles")?.licenseNote } : null,
            ].filter(Boolean),
            hint: "lemo 渲染需要引擎与风格包；界面会弹确认框（含大小/许可），确认后自动下载安装。",
          };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const styles = await listStyles();
        if (!styles.length) throw new Error("风格包未正确安装（styles 目录为空），请在设置→外部资源中重新安装 lemo 风格包");
        const match = matchStyle(styles as never, input.style);
        const matched = match.style;
        if (!matched) {
          const payload = {
            status: "style_not_found" as const, style: input.style,
            samples: styles.slice(0, 12).map(style => ({ slug: style.slug, name: style.cn || style.name, group: style.category })),
            // 相近风格建议（名称/英文/拼音近似，Dice ≥ 0.6 才给，避免瞎猜）
            suggestions: match.suggestions,
            hint: match.suggestions.length
              ? `没有「${input.style}」这个风格；你可能想用：${match.suggestions.map(item => `${item.slug}（${item.name}）`).join("、")}。`
              : "没有匹配的风格，请从 samples 里挑一个 slug 重试。",
          };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        if (matched.needsImage) {
          const payload = { status: "unsupported" as const, reason: `风格「${matched.cn || matched.name}」需要外部生图能力，当前 Lumo 渲染管线未接入，请换一个纯代码风格。`, style: matched.slug };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const duration = input.duration ?? 10;
        const aspectRatio = input.aspectRatio ?? "16:9";
        const projectFiles = input.projectFiles;
        if (projectFiles) {
          try { validateLemoProjectFiles(projectFiles); }
          catch (error) {
            const payload = { status: "project_invalid" as const, reason: error instanceof Error ? error.message : String(error), hint: "修好 index.html/main.js（必须含 window.DUR / window.render(t) / window.READY）后重试。" };
            return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
          }
        } else if (!input.script?.trim()) {
          throw new Error("缺少 script：不传 projectFiles 时必须提供 script（占位生成器需要文案）");
        }
        const outputName = (input.outputName?.trim() || `lemo-${Date.now()}`).replace(/\.[a-z0-9]+$/i, "");
        const eta = await estimateLemoSeconds(matched.slug, duration);
        const status = enqueueLemoJob({ style: matched.slug, script: input.script ?? "", durationSeconds: duration, aspectRatio, outputName, cwd, projectFiles });
        const ahead = status.position;
        const payload = {
          status: "queued" as const, mode: projectFiles ? "project" as const : "template" as const,
          taskId: status.taskId, style: matched.slug, styleName: matched.cn || matched.name,
          ...(match.resolvedFrom && match.resolvedFrom !== "slug" ? { requestedStyle: input.style, resolvedFrom: match.resolvedFrom } : {}),
          durationSeconds: duration, aspectRatio, position: status.position, ahead, etaSeconds: eta.seconds, etaMeasured: eta.measured,
          hint: "渲染是 CPU 密集任务（全局同时一条）；用 lemoRenderStatus 查进度，完成后产物在 assets/lemo/。",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      },
    }, {
      name: "lemoRenderStatus", label: "查询 lemo 渲染进度",
      description: "查询 lemo 渲染任务状态：排队位置/渲染百分比/阶段/产物路径/失败原因。",
      parameters: z.toJSONSchema(z.strictObject({ taskId: z.string().trim().min(1).max(120) })), executionMode: "sequential",
      async execute(_id, rawInput) {
        const { taskId } = (rawInput as { taskId: string });
        const job = getLemoJob(taskId);
        if (!job) {
          const payload = { status: "unknown" as const, taskId, hint: "任务不存在或已结束（服务重启后内存任务会丢失，产物仍在 assets/lemo/）。" };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const { taskId: id, ...rest } = job;
        // ACT：done 时返回 items，复用 toolMessage 的视频卡片（预览/拖拽/发送到剪辑台）。
        const items = job.state === "done" && job.outputPath
          ? [{ path: job.outputPath, mediaType: "video" as const, mimeType: "video/mp4", durationSeconds: job.durationSeconds }]
          : undefined;
        const payload = { status: "ok" as const, taskId: id, ...rest, ...(items ? { items } : {}) };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      },
    }, {
      name: "lemoRenderCancel", label: "取消 lemo 渲染",
      description: "取消排队中或渲染中的 lemo 任务；会终止渲染进程及其 Chromium 子进程。",
      parameters: z.toJSONSchema(z.strictObject({ taskId: z.string().trim().min(1).max(120) })), executionMode: "sequential",
      async execute(_id, rawInput) {
        const { taskId } = (rawInput as { taskId: string });
        const cancelled = cancelLemoJob(taskId);
        const payload = { status: cancelled ? ("cancelled" as const) : ("unknown" as const), taskId };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      },
    }, {
      name: "readLemoStyle", label: "读取 lemo 风格定义（STYLE.md）",
      description: "读取某个 lemo 风格的完整定义：STYLE.md 原文 + style.json 元数据（分类/是否需生图/时长/画幅）。"
        + "不要用 ls/read 去拼 data/resources 路径——直接传风格名（slug 或中英文名，自动模糊匹配）。",
      parameters: z.toJSONSchema(z.strictObject({
        style: z.string().trim().min(1).max(120).describe("风格 slug（如 swiss-motion）或中英文名（如 瑞士动态排版 / swiss-editorial）"),
      })), executionMode: "sequential",
      async execute(_id, rawInput) {
        const input = rawInput as { style: string };
        const styles = await listStyles();
        if (!styles.length) {
          const payload = {
            status: "resource_missing" as const,
            resources: [{ id: "lemo-styles", name: findResource("lemo-styles")?.name, size: findResource("lemo-styles")?.size, license: findResource("lemo-styles")?.license, licenseNote: findResource("lemo-styles")?.licenseNote }],
            hint: "lemo 风格包未安装：请到 设置 → 外部资源 下载（约 0.83MB，CC BY-NC 4.0）。",
          };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const match = matchStyle(styles as never, input.style);
        if (!match.style) {
          const payload = {
            status: "style_not_found" as const, style: input.style,
            samples: styles.slice(0, 12).map(style => ({ slug: style.slug, name: style.cn || style.name, group: style.category })),
            suggestions: match.suggestions,
            hint: match.suggestions.length
              ? `没有「${input.style}」；你可能想用：${match.suggestions.map(item => `${item.slug}（${item.name}）`).join("、")}。`
              : "没有匹配的风格，请从 samples 里挑一个 slug 重试。",
          };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const stylesResource = await activeResource("lemo-styles");
        if (!stylesResource) throw new Error("风格包路径不可用，请重新安装 lemo 风格包");
        const directory = join(stylesResource.payloadPath, "styles", match.style.slug);
        const styleMd = await readFile(join(directory, "STYLE.md"), "utf8").catch(() => null);
        const styleJsonRaw = await readFile(join(directory, "style.json"), "utf8").catch(() => null);
        if (!styleMd) {
          const payload = { status: "style_not_found" as const, style: match.style.slug, hint: "该风格缺少 STYLE.md，可能风格包损坏，请重新安装。" };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        let meta: Record<string, unknown> = {};
        if (styleJsonRaw) { try { meta = JSON.parse(styleJsonRaw) as Record<string, unknown>; } catch { meta = {}; } }
        const payload = {
          status: "ok" as const,
          slug: match.style.slug, name: match.style.cn || match.style.name, category: match.style.category,
          resolvedFrom: match.resolvedFrom,
          path: `data/resources/lemo-styles@${stylesResource.version}/payload/styles/${match.style.slug}/STYLE.md`,
          styleMd: styleMd.slice(0, 40000),
          styleJson: meta,
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      },
    }];
    return tools;
  },
};
