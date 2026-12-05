import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { mkdir, readFile, writeAtomic } from "@lumo/file";
import conf from "@/utils/conf";
import { productPromoCase } from "./templateCatalog";
import type { TemplateStructure } from "./templateCatalog";

// ACT: 首页清单线上化。条目结构仍以随包常量为白名单，远程只下发文案、上下架与媒体地址，
// 不携带可执行代码；拉不到远程时用上一份缓存，再退回随包内容，保证离线可用。
const defaultCatalogUrl = "https://lumoai.pro/market/catalog.json";
const catalogUrl = process.env.LUMO_MARKET_CATALOG_URL?.trim() || defaultCatalogUrl;
const cacheTtl = 5 * 60 * 1000;
const fetchTimeout = 4000;

export type RemoteMedia = { coverUrl?: string; previewUrl?: string };

/** 首页直接以「代码视频」呈现的案例，没有本地模板结构，只有样片与说明。 */
export const lyricMvCase = {
  id: "lyricMv",
  name: "歌词 MV",
  summary: "上传歌曲，按歌词生成可编辑的代码动效 MV。",
  subject: "音乐、歌词",
  style: "代码动效与歌词排版",
  materials: "一首歌曲；歌词或 LRC 文件可选。",
  preview: "/cases/lyricMv.mp4",
  provenance: {
    output: "短段代码动效 MP4，可重开并继续编辑",
    version: "301 歌词 MV 首版",
    source: "纸偶剧场全曲 MV 的副歌段落",
    license: "仅用于应用内展示，对外发布前需复核音源与歌词授权",
  },
} as const;

/** 知识讲解：以真实科普成片呈现，不挂模板结构。 */
export const explainerCase = {
  id: "explainer",
  name: "知识讲解",
  summary: "一句主题，讲清一个机制或反常识；画面跟着解说逐步拆开。",
  subject: "科普、历史、机制讲解",
  style: "纸偶与代码动效混合，单段一个信息目标",
  materials: "一个主题；脚本与事实来源由内容导演协助补齐，配音可选。",
  preview: "/cases/explainer.mp4",
  provenance: {
    output: "25 秒 1280×720 H.264 成片，可重开继续编辑",
    version: "299/303 知识讲解流水线",
    source: "闪电离你有多远 · 30 秒版",
    license: "Lumo 自有素材，仅限应用内展示；对外发布前需复核事实来源与配乐",
  },
} as const;

export type MarketCase = (TemplateStructure | (Omit<TemplateStructure, "id" | "cover"> & {
  id: typeof productPromoCase.id | typeof explainerCase.id | typeof lyricMvCase.id;
  preview: string;
})) & {
  /** 上下架：false 时客户端不展示 */
  listed: boolean;
  /** 高于当前客户端版本时禁用同款入口 */
  minClientVersion?: string;
} & RemoteMedia;

export type MarketCatalog = { revision: string; cases: MarketCase[]; source: "remote" | "cache" | "bundled" };

const provenanceSchema = z.object({
  output: z.string(), version: z.string(), source: z.string(), license: z.string(),
});

const manifestCaseSchema = z.object({
  id: z.string().min(1).max(96),
  name: z.string().min(1).max(200).optional(),
  summary: z.string().max(2000).optional(),
  subject: z.string().max(400).optional(),
  style: z.string().max(400).optional(),
  materials: z.string().max(1000).optional(),
  provenance: provenanceSchema.partial().optional(),
  listed: z.boolean().optional(),
  minClientVersion: z.string().max(64).optional(),
  coverUrl: z.string().url().max(2048).optional(),
  previewUrl: z.string().url().max(2048).optional(),
});

const manifestSchema = z.object({ cases: z.array(manifestCaseSchema).max(500) });

type ManifestCase = z.infer<typeof manifestCaseSchema>;
type Manifest = { at: number; entries: Map<string, ManifestCase>; source: "remote" | "cache" | "bundled" };

let memory: Manifest | undefined;

export const baseCases: MarketCase[] = [
  // 只保留有真实成片的三条主线：歌词 MV、产品宣传片、知识讲解。
  { ...productPromoCase, listed: true } as MarketCase,
  { ...explainerCase, listed: true } as MarketCase,
  { ...lyricMvCase, listed: true } as MarketCase,
];

const whitelist = new Set<string>(baseCases.map(item => item.id as string));

function cachePath() {
  return resolve(dirname(conf.path), "market", "catalog.json");
}

function parseManifest(raw: string): Map<string, ManifestCase> {
  const parsed = manifestSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error("清单格式不正确");
  const entries = new Map<string, ManifestCase>();
  // 白名单外的 id 一律忽略，远程不能新增客户端未内置的条目。
  for (const entry of parsed.data.cases) {
    if (whitelist.has(entry.id)) entries.set(entry.id, entry);
  }
  return entries;
}

async function readCache() {
  const raw = await readFile(cachePath(), "utf8").catch(() => undefined);
  if (!raw) return undefined;
  try {
    return parseManifest(raw);
  } catch {
    return undefined;
  }
}

async function fetchRemote() {
  const response = await fetch(catalogUrl, { signal: AbortSignal.timeout(fetchTimeout), redirect: "error", cache: "no-store" });
  if (!response.ok) throw new Error(`清单请求失败（HTTP ${response.status}）`);
  const raw = await response.text();
  if (raw.length > 1024 * 1024) throw new Error("清单过大");
  const entries = parseManifest(raw);
  await mkdir(dirname(cachePath()), { recursive: true }).catch(() => {});
  await writeAtomic(cachePath(), raw, { mode: 0o666 }).catch(() => {});
  return entries;
}

async function readManifest(): Promise<Manifest> {
  if (memory && Date.now() - memory.at < cacheTtl) return memory;
  let entries: Map<string, ManifestCase> | undefined;
  let source: Manifest["source"] = "bundled";
  try {
    entries = await fetchRemote();
    source = "remote";
  } catch {
    entries = await readCache();
    if (entries) source = "cache";
  }
  memory = { at: Date.now(), entries: entries ?? new Map(), source };
  return memory;
}

function applyRemote(item: MarketCase, entry: ManifestCase | undefined): MarketCase {
  if (!entry) return item;
  // 只合并文案、上下架与媒体地址，模板 id 与本地结构保持不变。
  return {
    ...item,
    ...(entry.name ? { name: entry.name } : {}),
    ...(entry.summary ? { summary: entry.summary } : {}),
    ...(entry.subject ? { subject: entry.subject } : {}),
    ...(entry.style ? { style: entry.style } : {}),
    ...(entry.materials ? { materials: entry.materials } : {}),
    ...(entry.provenance ? { provenance: { ...item.provenance, ...entry.provenance } } : {}),
    ...(entry.listed === undefined ? {} : { listed: entry.listed }),
    ...(entry.minClientVersion ? { minClientVersion: entry.minClientVersion } : {}),
    ...(entry.coverUrl ? { coverUrl: entry.coverUrl } : {}),
    ...(entry.previewUrl ? { previewUrl: entry.previewUrl } : {}),
  } as MarketCase;
}

export async function marketCatalog(): Promise<MarketCatalog> {
  const manifest = await readManifest();
  const cases = baseCases.map(item => applyRemote(item, manifest.entries.get(item.id)));
  return { revision: createHash("sha256").update(JSON.stringify(cases)).digest("hex").slice(0, 16), cases, source: manifest.source };
}
