import { readFile, readdir } from "@lumo/file";
import { join } from "node:path";
import aiStylesJson from "./aiStyles.generated.json" with { type: "json" };
import { activeResource } from "./registry";

// ACT(task-91 M4-B)：风格索引（双来源，不硬合并）。
// - lemo：运行时读已安装风格包（99 个 STYLE.md/style.json），source="lemo"
// - ai：构建期快照（apps/web videoStyles 80 个），source="ai"
// - mapping：slug/名称精确或近似匹配，只用于「去重提示/跳转」，两套管线各自独立。

export type StyleIndexItem = {
  slug: string;
  name: string;
  group: string;
  source: "lemo" | "ai";
  hasStyleMd?: boolean;
  summary?: string;
  needsImage?: boolean;
  aiEquivalentSlug?: string;
};

const aiStyles = aiStylesJson as { slug: string; name: string; group: string; summary: string }[];

function normalize(value: string) {
  return value.trim().toLowerCase().replace(/[\s_\-·（）()：:。.,，、]/g, "");
}

async function listLemoStyles(): Promise<StyleIndexItem[]> {
  const styles = await activeResource("lemo-styles");
  if (!styles) return [];
  const directory = join(styles.payloadPath, "styles");
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const result: StyleIndexItem[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const raw = await readFile(join(directory, entry.name, "style.json"), "utf8").catch(() => null);
    let meta: Record<string, unknown> = {};
    if (raw) { try { meta = JSON.parse(raw) as Record<string, unknown>; } catch { meta = {}; } }
    const styleMd = await readFile(join(directory, entry.name, "STYLE.md"), "utf8").catch(() => null);
    const name = typeof meta.cn === "string" && meta.cn ? meta.cn : (typeof meta.name === "string" ? meta.name : entry.name);
    result.push({
      slug: entry.name,
      name,
      group: typeof meta.category_cn === "string" && meta.category_cn ? meta.category_cn
        : (typeof meta.category_en === "string" ? meta.category_en : ""),
      source: "lemo",
      hasStyleMd: Boolean(styleMd),
      ...(typeof meta.line_cn === "string" && meta.line_cn ? { summary: meta.line_cn } : (typeof meta.en === "string" ? { summary: meta.en } : {})),
      needsImage: Array.isArray(meta.needs) && (meta.needs as unknown[]).includes("image-generation"),
    });
  }
  // 映射到 AI 目录（只做提示，不合并）
  const bySlug = new Map(aiStyles.map(style => [normalize(style.slug), style]));
  const byName = new Map(aiStyles.map(style => [normalize(style.name), style]));
  for (const item of result) {
    const match = bySlug.get(normalize(item.slug)) ?? byName.get(normalize(item.name));
    if (match) item.aiEquivalentSlug = match.slug;
  }
  return result.sort((left, right) => left.slug.localeCompare(right.slug));
}

export async function listStyleIndex(): Promise<{ installed: boolean; lemo: StyleIndexItem[]; ai: StyleIndexItem[]; mapping: { lemo: string; ai: string }[] }> {
  const lemo = await listLemoStyles();
  const ai: StyleIndexItem[] = aiStyles.map(style => ({
    slug: style.slug, name: style.name, group: style.group, source: "ai" as const, summary: style.summary,
  }));
  const mapping = lemo.filter(item => item.aiEquivalentSlug).map(item => ({ lemo: item.slug, ai: item.aiEquivalentSlug! }));
  return { installed: lemo.length > 0, lemo, ai, mapping };
}
