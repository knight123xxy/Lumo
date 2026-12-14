import { getConfiguredProviders } from "@/utils/ai/provider";

// ACT(task-91 E②)：渲染自检——抽帧 + 视觉模型按「风格特征清单」打分，返回缺口供下一轮修正。
// 使用用户自己配置的视觉模型 Key（如 算力汇 的 gemini-3.8-flash），不调云端账号。
export type FrameReview = { score: number; gaps: string[]; model: string; provider: string };

type VisionCandidate = { providerId: string; apiUrl: string; apiKey: string; model: string };

/** 所有可用的视觉模型（按优先级：gemini flash → 其它视觉/多模态）；主用失败时逐个回退。 */
function visionCandidates(): VisionCandidate[] {
  const candidates: VisionCandidate[] = [];
  for (const provider of getConfiguredProviders() as { id?: string; apiUrl?: string; apiKey?: string; models?: { id?: string }[] }[]) {
    if (!provider.apiUrl || !provider.apiKey) continue;
    for (const model of (provider.models ?? []).map(item => item.id ?? "")) {
      if (!/gemini.*flash|gemini.*pro|vision|gpt-4o|claude/i.test(model)) continue;
      candidates.push({ providerId: provider.id ?? "", apiUrl: provider.apiUrl, apiKey: provider.apiKey, model });
    }
  }
  return candidates.sort((left, right) => Number(!/gemini/i.test(left.model)) - Number(!/gemini/i.test(right.model)));
}

export async function reviewStyleFrames(input: { images: Uint8Array[]; checklist: string[]; styleName: string; signal?: AbortSignal }): Promise<FrameReview | undefined> {
  const candidates = visionCandidates();
  if (!candidates.length) return undefined;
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
    if (!response?.ok) continue;
    const body = await response.json().catch(() => undefined) as { choices?: { message?: { content?: string } }[] } | undefined;
    const text = body?.choices?.[0]?.message?.content ?? "";
    const json = /\{[\s\S]*\}/.exec(text)?.[0];
    if (!json) continue;
    try {
      const parsed = JSON.parse(json) as { score?: unknown; gaps?: unknown };
      const score = typeof parsed.score === "number" ? Math.max(0, Math.min(100, Math.round(parsed.score))) : undefined;
      if (score === undefined) continue;
      const gaps = Array.isArray(parsed.gaps) ? parsed.gaps.filter((item): item is string => typeof item === "string").slice(0, 5) : [];
      return { score, gaps, model: target.model, provider: target.providerId };
    } catch { continue; }
  }
  return undefined;
}
