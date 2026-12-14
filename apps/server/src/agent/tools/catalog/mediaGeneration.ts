import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { isAbsolute, relative, resolve } from "node:path";
import { stat } from "@lumo/file";
import { generateMedia, listMediaModels } from "@/utils/media/generation";
import { modelGateway } from "@/utils/multiTenant/gateway";
import { currentIdentity } from "@/utils/multiTenant/context";
import * as mediaTasks from "@/utils/media/tasks";
import { probeMediaDuration } from "../shared/mediaProbe";

import type { ToolModule } from "../types";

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


// ACT(product 2026-12-14)：用户没说用哪个模型时，直接用产品拍板的默认模型，**不要反问**，
// 也不能退化成「目录里第一个」（顺序会变）。偏好顺序与前端 defaultModels.ts 的产品清单保持一致。
const defaultMediaModelPresets: Record<"image" | "video" | "audio", { match?: string; providerId?: string }[]> = {
  image: [{ match: "gpt-image-2.5" }, { match: "gpt-image" }],
  video: [{ match: "seedance-2.0-mini" }, { match: "seedance-2.0" }, { match: "seedance" }],
  audio: [{ providerId: "doubaoAudio" }, { match: "doubao-seed-tts" }, { match: "豆包" }],
};

/** 这条模型走谁的账：official（平台/账号，扣 Lumo 余额）/ local（用户自己的渠道 Key）。 */
export function mediaModelSource(model: { providerId: string; source?: "official" | "local" }): "official" | "local" {
  if (model.source) return model.source;
  const providerId = model.providerId.toLowerCase();
  return providerId === "multitenant" || providerId === "lumo" ? "official" : "local";
}

/**
 * 按产品默认清单挑模型。
 * ACT(product 2026-12-14)：只要有官方（平台/账号）模型，默认就必须选官方——绝不能默认落到本地，
 * 否则用户「登录+有余额」却收到「需要配置自己的 API Key」。只有没有官方模型时才用本地模型。
 * 一个都没命中才退回池内第一项。
 */
export function pickDefaultMediaModel<T extends { providerId: string; modelId: string; label: string; source?: "official" | "local" }>(
  candidates: T[], type: "image" | "video" | "audio",
): T | undefined {
  const official = candidates.filter(item => mediaModelSource(item) === "official");
  const pool = official.length ? official : candidates;
  for (const preset of defaultMediaModelPresets[type]) {
    if (preset.providerId) {
      const hit = pool.find(item => item.providerId === preset.providerId);
      if (hit) return hit;
      continue;
    }
    if (!preset.match) continue;
    const matched = matchMediaModel(pool, preset.match);
    if (matched.matched && matched.picked) return matched.picked;
  }
  return pool[0];
}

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

export const toolModule: ToolModule = {
  id: "mediaGeneration",
  label: "媒体生成",
  create({ cwd }) {
    const tools: ToolDefinition[] = [];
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
      const requestedModel = model;
      // 未指定：直接取产品默认模型（不反问）；指定了但没匹配：回退默认模型并在结果里说明。
      const defaultPicked = !requestedModel ? pickDefaultMediaModel(candidates, type) : undefined;
      let picked = match.picked && (match.matched || !requestedModel) ? match.picked : undefined;
      const matched = !!picked && match.matched;
      if (!picked) picked = defaultPicked ?? pickDefaultMediaModel(candidates, type);
      const defaultApplied = !picked ? false : !requestedModel;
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
        model: {
          providerId: picked.providerId, modelId: picked.modelId, label: picked.label,
          source: mediaModelSource(picked), billing: mediaModelSource(picked) === "official" ? "lumo-balance" : "own-key",
        },
        ...(defaultApplied ? { modelAutoSelected: true } : {}),
        ...(modelFallback ? { modelFallback: true, requestedModel } : {}),
        items: outputs, count: outputs.length,
        ...(partial ? {
          failures,
          billing: { upstreamSubmitted: failures.some(item => item.upstreamSubmitted) },
          note: cancelled
            ? "已取消：本次已生成并保存的产物仍可用（上游可能已产生费用）；可重试未完成的部分"
            : "部分失败：已成功的产物仍可用（上游可能已产生费用）；可重试失败的部分",
        } : {}),
        hint: `产物已在项目媒体库（assets/）；要放进剪辑台，用 importTimelineClip 指定 path 与 outPoint。`
          + (defaultApplied ? `用户未指定模型，已按默认使用 ${picked.label}；不要再反问用户要模型，除非用户明确要求挑选。` : ""),
      };
      mark("result", { items: outputs.length });
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });

    return tools;
  },
};
