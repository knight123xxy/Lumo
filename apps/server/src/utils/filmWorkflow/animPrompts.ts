import { readdir, readFile, stat } from "@lumo/file";
import { join, resolve } from "node:path";
import { z } from "zod";
import conf from "@/utils/conf";

/**
 * code-animation-prompts 素材索引（323）。
 * 341 条里只有 A–G 26 条带实现，其余是风格词或转引第三方，许可与可用性不同，必须分开标。
 * 素材不进默认生成上下文（324 预算），选中某条才注入。
 */
export const animPrompt = z.strictObject({
  id: z.string().min(1).max(32),
  series: z.string().min(1).max(32),
  title: z.string().min(1).max(120),
  kind: z.enum(["code", "prompt-only", "third-party"]),
  hasCode: z.boolean(),
  /// 只登记真正实测过的条目；未实测不写 usable，避免把「有代码」当成「能渲染」。
  verified: z.enum(["deterministic", "not-rendered", "non-deterministic", "failed"]).optional(),
  note: z.string().max(200).optional(),
});
export type AnimPrompt = z.infer<typeof animPrompt>;

// ACT: 实测记录（2026-12-05，960×540，同 t 两次比像素哈希）。只覆盖真跑过的条目。
const verifiedNotes: Record<string, { verified: AnimPrompt["verified"]; note: string }> = {
  A3: { verified: "deterministic", note: "同时刻两次一致，t=2 与 t=6 画面不同" },
  A4: { verified: "deterministic", note: "同时刻两次一致，t=2 与 t=6 画面不同" },
  A5: { verified: "deterministic", note: "同时刻两次一致，t=2 与 t=6 画面不同" },
  C1: { verified: "failed", note: "drawImage 失败：依赖未初始化的离屏缓冲" },
  G1: { verified: "non-deterministic", note: "同时刻两次哈希不同，含真随机" },
};

const thirdPartySeries = ["L_Lemo-Opuscar", "V_mg-styles-15"];

function promptRoot() {
  const raw = (conf.get("settings", {}) as Record<string, unknown>).animPromptRoot;
  const configured = typeof raw === "string" ? raw.trim() : "";
  return configured || resolve(process.cwd(), "assets/code-animation/prompts");
}

// ACT: 341 条按目录分系列，编号取文件名前缀；标题取文件名去编号后的部分。
export async function listAnimPrompts(options: { root?: string } = {}) {
  const root = options.root ?? promptRoot();
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw Object.assign(new Error("动画规格素材目录不存在，请在设置里填写 animPromptRoot"), { status: 409 });
  const prompts: AnimPrompt[] = [];
  for (const series of await readdir(root)) {
    const seriesDir = join(root, series);
    const seriesInfo = await stat(seriesDir).catch(() => null);
    if (!seriesInfo?.isDirectory()) continue;
    for (const file of await readdir(seriesDir)) {
      if (!file.endsWith(".md") || file.startsWith("_")) continue;
      const id = file.replace(/_.*$/, "");
      const title = file.replace(/^[^_]+_/, "").replace(/\.md$/, "");
      const text = await readFile(join(seriesDir, file), "utf8").catch(() => "");
      const thirdParty = thirdPartySeries.some(name => series.startsWith(name));
      const hasCode = /```(?:js|javascript)\n/.test(text);
      prompts.push({ id, series, title,
        kind: thirdParty ? "third-party" : hasCode ? "code" : "prompt-only",
        hasCode, ...(verifiedNotes[id] ? verifiedNotes[id] : {}) });
    }
  }
  prompts.sort((a, b) => a.series.localeCompare(b.series) || a.id.localeCompare(b.id, "zh-Hans-CN", { numeric: true }));
  const counts = { total: prompts.length, code: prompts.filter(item => item.kind === "code").length,
    promptOnly: prompts.filter(item => item.kind === "prompt-only").length, thirdParty: prompts.filter(item => item.kind === "third-party").length,
    verified: prompts.filter(item => item.verified).length };
  return { root, counts, prompts };
}

/** 只返回可渲染且已验确定性的条目，供视觉导演按需取用。 */
export async function listRenderablePrompts(options: { root?: string } = {}) {
  const { prompts, ...rest } = await listAnimPrompts(options);
  return { ...rest, prompts: prompts.filter(item => item.kind === "code" && item.verified === "deterministic") };
}