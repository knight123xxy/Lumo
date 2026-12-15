// task-96：首页「动效风格」库的数据归一。
// 两个来源：① AI 风格（videoStyles 80 个 + 50 张预览图）② lemo 渲染风格（99 个，/api/resources/styles）。
// 本文件只做数据整理与模板拼装，不硬编码任何单个风格的提示词。
import http from "@/lib/http";
import { styleGroups, stylePreviews, styleSections } from "@/pages/workspace/panels/timeline/videoStyles";
import { buildStyleConstraint } from "@/pages/workspace/panels/timeline/stylePrompt";
import type { ProjectStyle } from "@/pages/workspace/panels/timeline/timelineTypes";

export type StyleSource = "ai" | "lemo";

// task-104：动效预览 URL —— 只在这里改（等 dev2 上传后确认 ② 的最终域名）。
/** ① 精选：随包静态资源（dev3 产物路径，8 个里 text-flash-cuts 无动效素材）。 */
export const CURATED_MOTION_BASE = "/stylePreviews/lemo-motion";
/** ② 其余 91 个：资源包（loose 资源，之后可能改指 app.lumoai.pro 直连）。 */
export const EXPERIMENTAL_MOTION_BASE = "/resources/style-previews@1/lemo-motion";

/**
 * task-100：A 类「精选」8 个 lemo 风格（排版/文字驱动，当前机制 50–65 分；product 判 art-deco「像」）。
 * 清单来自 dev3（docs/374 + 2026-12-15 交接）；text-flash-cuts 需要外部生图，仍算精选但会额外标注「需生图」。
 */
export const CURATED_LEMO_SLUGS = [
  "art-deco",
  "swiss-motion",
  "bauhaus-shapes",
  "flat-space-explainer",
  "pictogram-motion",
  "silhouette-rhythm",
  "spy-titles",
  "text-flash-cuts",
] as const;

export type StyleCard = {
  /** 全局唯一键：来源 + slug（两个来源可能有同名 slug） */
  key: string;
  slug: string;
  name: string;
  group: string;
  summary: string;
  source: StyleSource;
  /** 预览图；缺省时卡片渲染品牌色块占位 */
  cover?: string;
  /** lemo 风格是否需要先生成参考图 */
  needsImage?: boolean;
  /** 预览类型：image=有真实预览图；placeholder=用色块+风格名（dev3 的 previews.json 标记） */
  previewKind?: "image" | "placeholder";
  /** 动效预览 mp4；无素材时为空（卡片保持静态图 + 可选 CSS 微动） */
  motionUrl?: string;
  /** 无动效素材但希望有微动效（AI 风格、text-flash-cuts） */
  cssMotion?: boolean;
  /** 精选（A 类可承诺风格） */
  curated?: boolean;
  /** 实验库（lemo 非精选；AI 风格不加） */
  experimental?: boolean;
  /** 风格要点（AI 来自 styleSections.essence；lemo 暂用 summary）*/
  essence?: string;
  use?: string;
  mood?: string;
  tech?: string;
};

/** AI 风格：直接从 videoStyles 生成，封面用 public/stylePreviews/<slug>.webp（有则用）。 */
export const aiStyleCards: StyleCard[] = styleGroups.flatMap(group => group.styles.map(style => ({
  key: `ai:${style.slug}`,
  slug: style.slug,
  name: style.name,
  group: group.name,
  summary: style.summary,
  source: "ai" as const,
  cover: stylePreviews[style.slug],
  cssMotion: true,
  essence: styleSections[style.slug]?.essence,
  use: style.use,
  mood: style.mood,
  tech: style.tech,
})));

type LemoStyleItem = { slug: string; name: string; group?: string; summary?: string; needsImage?: boolean; hasStyleMd?: boolean };
type PreviewManifest = { items?: { slug: string; name?: string; previewKind?: string }[] } | { slug: string; name?: string; previewKind?: string }[];

/** 读取 dev3 生成的预览清单（public/stylePreviews/lemo/previews.json）；不存在时静默降级为「有图用图」。 */
async function loadPreviewKinds(signal?: AbortSignal) {
  const kinds = new Map<string, { kind: string; name?: string }>();
  try {
    const response = await fetch("/stylePreviews/lemo/previews.json", { signal, cache: "no-cache" });
    if (!response.ok) return kinds;
    const payload = await response.json() as PreviewManifest;
    const items = Array.isArray(payload) ? payload : payload?.items ?? [];
    for (const item of items) {
      if (typeof item?.slug !== "string") continue;
      kinds.set(item.slug, { kind: typeof item.previewKind === "string" ? item.previewKind : "image", name: item.name });
    }
  } catch {
    /* 清单未入库：全部按图片处理，加载失败再回退色块 */
  }
  return kinds;
}

/** lemo 风格：运行时从已安装风格包读取；封面约定 /stylePreviews/lemo/<slug>.webp（无图回退色块）。 */
export async function loadLemoStyleCards(signal?: AbortSignal) {
  const [data, previewKinds] = await Promise.all([
    http<{ installed: boolean; lemo: LemoStyleItem[] }>({ method: "GET", url: "/api/resources/styles", signal }),
    loadPreviewKinds(signal),
  ]);
  const installed = data?.installed === true;
  const cards: StyleCard[] = (data?.lemo ?? []).map(style => {
    const preview = previewKinds.get(style.slug);
    // ACT：previewKind=placeholder 的 3 个风格（comic-history / manga-panels / text-flash-cuts）不加载图，
    // 直接色块 + 风格名（名称优先用清单里的 name，随语言切换）。
    const placeholder = preview?.kind === "placeholder";
    return {
      key: `lemo:${style.slug}`,
      slug: style.slug,
      name: style.name,
      group: style.group || "lemo 渲染",
      summary: style.summary || "",
      source: "lemo" as const,
      cover: placeholder ? undefined : `/stylePreviews/lemo/${style.slug}.webp`,
      previewKind: placeholder ? "placeholder" : "image",
      curated: CURATED_LEMO_SLUGS.includes(style.slug as (typeof CURATED_LEMO_SLUGS)[number]),
      experimental: !CURATED_LEMO_SLUGS.includes(style.slug as (typeof CURATED_LEMO_SLUGS)[number]),
      // text-flash-cuts 是「需生图」风格，没有动效素材：不挂 video，走静态图 + CSS 微动。
      motionUrl: style.slug === "text-flash-cuts"
        ? undefined
        : CURATED_LEMO_SLUGS.includes(style.slug as (typeof CURATED_LEMO_SLUGS)[number])
          ? `${CURATED_MOTION_BASE}/${style.slug}.mp4`
          : `${EXPERIMENTAL_MOTION_BASE}/${style.slug}.mp4`,
      cssMotion: style.slug === "text-flash-cuts",
      needsImage: style.needsImage === true,
      essence: style.summary,
    };
  });
  return { installed, cards };
}

/** 分类：按来源分组顺序拼接（AI 8 组 + lemo 分组），去重保持稳定顺序。 */
export function styleCategoryNames(cards: StyleCard[]) {
  // ACT(task-97)：AI 与 lemo 的分类名来自不同数据源，跨来源同名/大小写/空白差异要合并成同一个 chip。
  const display = new Map<string, string>();
  for (const card of cards) {
    const name = card.group?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!display.has(key)) display.set(key, name);
  }
  return [...display.values()];
}

/** 分类 chip 的统一比较键（跨来源同名合并用）。 */
export function groupKey(name: string) {
  return name.trim().toLowerCase();
}

/** 去掉 markdown 强调，限制长度，让模板在 textarea 里可读可改。 */
function plain(text: string | undefined, max = 80) {
  if (!text) return "";
  const cleaned = text.replace(/\*\*/g, "").replace(/^[-•]\s*/gm, "").replace(/\s+/g, " ").trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

/** 结构化模板的一项：详情弹窗里渲染成单独输入框。 */
export type PromptField = {
  key: string;
  label: string;
  /** 未填写时展示/兜底的提示 */
  placeholder: string;
  value: string;
  /** 可选字段：留空时整行从最终提示词里去掉（例如副标题） */
  optional?: boolean;
};

export type StylePromptTemplate = {
  /** 每行是一个模板，token 形如 {{主标题}}，由 fields 填充 */
  lines: string[];
  fields: PromptField[];
};

/**
 * task-98：把提示词骨架抽成「模板行 + 字段」，详情弹窗据此渲染结构化表单。
 * 字段优先用风格元数据当占位提示（essence/summary/mood），没有就用通用 5 项。
 */
export function buildStylePromptTemplate(card: StyleCard): StylePromptTemplate {
  const essence = plain(card.essence, 40);
  const mood = plain(card.mood, 20) || plain(card.use, 20);
  const duration = card.source === "lemo" ? "3-10 秒（16:9 或 9:16）" : "3-5 秒（16:9）";
  const fields: PromptField[] = [
    { key: "title", label: "主标题", placeholder: "输入片头标题", value: "" },
    { key: "subtitle", label: "副标题", placeholder: "可留空", value: "", optional: true },
    { key: "subject", label: "画面主体", placeholder: essence || "描述画面里出现的对象/文字", value: "" },
    { key: "motion", label: "动效镜头", placeholder: mood || "镜头节奏与动效描述（如快切/推进/震屏）", value: "" },
    { key: "duration", label: "时长", placeholder: duration, value: "" },
  ];
  const lines = [
    `做一个动效片段，风格：${card.name}（{{时长}}）。`,
    `- 主标题：{{主标题}}`,
    `- 副标题：{{副标题}}`,
    `- 画面主体：{{画面主体}}`,
    `- 动效镜头：{{动效镜头}}`,
  ];
  if (plain(card.essence, 80)) lines.push(`- 风格要点：${plain(card.essence, 80)}`);
  if (card.summary) lines.push(`- 效果说明：${plain(card.summary)}`);
  if (card.use) lines.push(`- 适合场景：${plain(card.use, 40)}`);
  if (card.needsImage) lines.push(`- 注意：该风格需要先生成一张参考图（{{画面主体}}）`);
  return { lines, fields };
}

const fieldToken = (field: PromptField) => `{{${field.label}}}`;

/** 用字段值把模板行拼回完整提示词；可选字段留空时整行去掉。 */
export function composeStylePrompt(template: StylePromptTemplate, fields: PromptField[]) {
  const byLabel = new Map(fields.map(field => [field.label, field]));
  const lines: string[] = [];
  for (const line of template.lines) {
    let skipped = false;
    let next = line;
    for (const field of fields) {
      const token = fieldToken(field);
      if (!next.includes(token)) continue;
      const value = field.value.trim();
      if (!value && field.optional) { skipped = true; break; }
      next = next.split(token).join(value || field.placeholder);
    }
    if (!skipped) lines.push(next);
    void byLabel;
  }
  return lines.join("\n");
}

/** 通用提示词骨架（所有风格共用，占位符由用户在详情里改）。 */
export function buildStylePrompt(card: StyleCard) {
  const template = buildStylePromptTemplate(card);
  return composeStylePrompt(template, template.fields);
}

/** 选中风格后注入 Agent 的隐藏约束（用户看不到完整文本，只在对话里看到风格 chip）。 */
export function buildCardConstraint(card: StyleCard) {
  if (card.source === "ai") {
    const style: ProjectStyle = {
      slug: card.slug, name: card.name, summary: card.summary, group: card.group,
      ...(styleSections[card.slug] ?? {}),
    };
    return buildStyleConstraint(style);
  }
  return [
    `风格：${card.name}（lemo 渲染）`,
    card.summary ? `摘要：${card.summary}` : "",
    "要求：按该风格的动效与排版特征生成，优先使用 lemo 渲染流程。",
  ].filter(Boolean).join("\n");
}

/** 卡片封面的色块占位（无预览图时用；同风格稳定，避免每次渲染变色）。 */
export function coverGradient(card: StyleCard) {
  let seed = 2166136261;
  for (const char of card.slug) seed = Math.imul(seed ^ char.codePointAt(0)!, 16777619) >>> 0;
  const hue = seed % 360;
  return `linear-gradient(135deg, hsl(${hue} 62% 46%), hsl(${(hue + 42) % 360} 58% 30%))`;
}
