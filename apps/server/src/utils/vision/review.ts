import { getConfiguredProviders } from "@/utils/ai/provider";
import { getConfiguredModel } from "@/utils/ai";
import { modelGateway } from "@/utils/multiTenant/gateway";

// ACT(task-91 E②)：渲染自检——抽帧 + 视觉模型按「风格特征清单」打分，返回缺口供下一轮修正。
// 使用用户自己配置的视觉模型 Key（如 算力汇 的 gemini-3.8-flash），不调云端账号。
export type FrameReview = { score: number; gaps: string[]; model: string; provider: string };

type VisionCandidate = { providerId: string; apiUrl: string; apiKey: string; model: string; protocol?: string };
const PLATFORM_VISION_MODEL = "deepseek-v4-flash-vision-exp";

/** 所有可用的视觉模型（按优先级：gemini flash → 其它视觉/多模态）；主用失败时逐个回退。 */
export function visionCandidates(): VisionCandidate[] {
  const candidates: VisionCandidate[] = [];
  for (const provider of getConfiguredProviders() as { id?: string; apiUrl?: string; apiKey?: string; models?: { id?: string; input?: unknown }[] }[]) {
    if (!provider.apiUrl || !provider.apiKey) continue;
    for (const item of provider.models ?? []) {
      const model = item.id ?? "";
      const declaresImage = Array.isArray(item.input) && (item.input as unknown[]).includes("image");
      if (!declaresImage && !/gemini.*flash|gemini.*pro|vision|gpt-4o|claude|qwen.*vl|glm.*v|doubao.*vision/i.test(model)) continue;
      candidates.push({ providerId: provider.id ?? "", apiUrl: provider.apiUrl, apiKey: provider.apiKey, model });
    }
  }
  // 优先级：gemini-3.8-flash → claude-fable-5-2 → 其它视觉模型
  const rank = (model: string) => /gemini-3\.8-flash/i.test(model) ? 0 : /claude-fable-5-2/i.test(model) ? 1 : /gemini/i.test(model) ? 2 : /claude/i.test(model) ? 3 : 4;
  return candidates.sort((left, right) => rank(left.model) - rank(right.model));
}

/** 平台官方视觉模型优先（官方模式用户没有本地 Key 时必须能直接用）。 */
async function platformVisionCandidate(): Promise<VisionCandidate | undefined> {
  if (!modelGateway.enabled()) return undefined;
  try {
    const configured = await getConfiguredModel("multiTenant", PLATFORM_VISION_MODEL);
    const protocol = configured.provider.protocol;
    if (!/openai-(completions|responses)/.test(protocol)) return undefined;
    return { providerId: "multiTenant", apiUrl: configured.baseUrl || configured.provider.apiUrl, apiKey: configured.provider.apiKey, model: configured.model.id, protocol };
  } catch { return undefined; }
}

export async function hasVisionProvider(): Promise<boolean> {
  if (await platformVisionCandidate()) return true;
  return visionCandidates().length > 0;
}

export type ReviewAttemptError = { model: string; provider: string; status?: number; message: string };

/** 评审并返回每次尝试的失败原因（reviewVisual 用来给用户具体错误，而不是笼统「调用失败」）。 */
export async function reviewStyleFramesDetailed(input: { images: Uint8Array[]; checklist: string[]; styleName: string; signal?: AbortSignal }): Promise<{ review?: FrameReview; errors: ReviewAttemptError[] }> {
  const errors: ReviewAttemptError[] = [];
  const platform = await platformVisionCandidate().catch(error => {
    errors.push({ model: PLATFORM_VISION_MODEL, provider: "multiTenant", message: error instanceof Error ? error.message : String(error) });
    return undefined;
  });
  const candidates = [...(platform ? [platform] : []), ...visionCandidates()];
  if (!candidates.length) return { errors };
  const checklist = input.checklist.filter(Boolean).slice(0, 12);
  const prompt = [
    `你在验收一条「${input.styleName}」风格的渲染画面。只能依据下面的特征清单判断，不要自由发挥或夸奖。`,
    "特征清单：",
    ...checklist.map((item, index) => `${index + 1}. ${item}`),
    "",
    "看这几帧画面，判断每条特征是否真的体现出来。只返回 JSON：",
    '{"score": 0-100 的整数（整体还原度）, "gaps": ["未体现/不明显的特征，每条一句，最多5条"]}',
  ].join("\n");
  const content: unknown[] = [{ type: "text", text: prompt }];
  for (const image of input.images.slice(0, 3)) {
    content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${Buffer.from(image).toString("base64")}` } });
  }
  // 逐个候选尝试（主用超时/失败自动换备用视觉模型），单次 75s 超时。
  for (const target of candidates) {
    const response = await fetch(`${target.apiUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${target.apiKey}` },
      body: JSON.stringify({ model: target.model, messages: [{ role: "user", content }], temperature: 0 }),
      signal: input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(75_000)]) : AbortSignal.timeout(75_000),
    }).catch(() => undefined);
    if (!response?.ok) {
      const errorText = response ? (await response.text().catch(() => "")).slice(0, 300) : "请求被中断或超时";
      errors.push({ model: target.model, provider: target.providerId, status: response?.status, message: errorText || `HTTP ${response?.status ?? "?"}` });
      continue;
    }
    const body = await response.json().catch(() => undefined) as { choices?: { message?: { content?: string } }[] } | undefined;
    const text = body?.choices?.[0]?.message?.content ?? "";
    const json = /\{[\s\S]*\}/.exec(text)?.[0];
    if (!json) { errors.push({ model: target.model, provider: target.providerId, message: `响应没有 JSON：${text.slice(0, 160)}` }); continue; }
    try {
      const parsed = JSON.parse(json) as { score?: unknown; gaps?: unknown };
      const score = typeof parsed.score === "number" ? Math.max(0, Math.min(100, Math.round(parsed.score))) : undefined;
      if (score === undefined) continue;
      const gaps = Array.isArray(parsed.gaps) ? parsed.gaps.filter((item): item is string => typeof item === "string").slice(0, 5) : [];
      return { review: { score, gaps, model: target.model, provider: target.providerId }, errors };
    } catch (error) { errors.push({ model: target.model, provider: target.providerId, message: error instanceof Error ? error.message : String(error) }); continue; }
  }
  return { errors };
}

/** 兼容旧调用：只返回评审结果。 */
export async function reviewStyleFrames(input: { images: Uint8Array[]; checklist: string[]; styleName: string; signal?: AbortSignal }): Promise<FrameReview | undefined> {
  const result = await reviewStyleFramesDetailed(input);
  return result.review;
}
