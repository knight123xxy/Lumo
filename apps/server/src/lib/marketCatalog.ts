import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { mkdir, readFile, writeAtomic } from "@lumo/file";
import conf from "@/utils/conf";
import casesDocument from "../../../../market/cases.json";
import { normalizeCases, type MarketCaseEntry } from "./market/schema";

// 348 上架机制 A：应用市场条目外置为仓库根的 market/cases.json，构建期由 bun 内联进包，
// 打包后不依赖外部文件。**上架 = 改该文件 + 提交 + 产品 review 这份 diff**。
// 该文件是唯一白名单来源；远程清单只能覆盖白名单内条目的文案/封面/样片/上下架/
// 最低客户端版本，**不能新增 id**（白名单外条目在 parseManifest 里直接丢弃）。
const defaultCatalogUrl = "https://lumoai.pro/market/catalog.json";
const catalogUrl = process.env.LUMO_MARKET_CATALOG_URL?.trim() || defaultCatalogUrl;
// LUMO_MARKET_DISABLE_REMOTE=1：彻底不走远程（不拉取、不读缓存），纯本地上架。
const remoteDisabled = process.env.LUMO_MARKET_DISABLE_REMOTE === "1";
const cacheTtl = 5 * 60 * 1000;
const fetchTimeout = 4000;

export type RemoteMedia = { coverUrl?: string; previewUrl?: string };

export type MarketCase = MarketCaseEntry & RemoteMedia;
export type MarketCatalog = { revision: string; cases: MarketCase[]; source: "remote" | "cache" | "bundled" };

/** 上架白名单：唯一来源是 market/cases.json（构建期内联）。 */
export const baseCases: MarketCase[] = normalizeCases(casesDocument);

const whitelist = new Set<string>(baseCases.map(item => item.id));

/**
 * 远程清单只允许「改」白名单内条目的展示字段，不允许「加」条目：
 * 能力边界 = name/summary/subject/style/materials/provenance/listed/minClientVersion/coverUrl/previewUrl。
 */
const manifestCaseSchema = z.object({
  id: z.string().min(1).max(96),
  name: z.string().min(1).max(200).optional(),
  summary: z.string().max(2000).optional(),
  subject: z.string().max(400).optional(),
  style: z.string().max(400).optional(),
  materials: z.string().max(1000).optional(),
  provenance: z
    .object({
      output: z.string().max(4000),
      version: z.string().max(400),
      source: z.string().max(4000),
      license: z.string().max(4000),
    })
    .partial()
    .optional(),
  listed: z.boolean().optional(),
  minClientVersion: z.string().max(64).optional(),
  coverUrl: z.string().url().max(2048).optional(),
  previewUrl: z.string().url().max(2048).optional(),
});

const manifestSchema = z.object({ cases: z.array(manifestCaseSchema).max(500) });

type ManifestCase = z.infer<typeof manifestCaseSchema>;
type Manifest = { at: number; entries: Map<string, ManifestCase>; source: "remote" | "cache" | "bundled" };

let memory: Manifest | undefined;

function cachePath() {
  return resolve(dirname(conf.path), "market", "catalog.json");
}

function parseManifest(raw: string): Map<string, ManifestCase> {
  const parsed = manifestSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error("清单格式不正确");
  const entries = new Map<string, ManifestCase>();
  // 白名单外的 id 一律忽略：远程不能新增客户端未内置的条目。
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
  // ACT: 关闭远程时完全用随包数据，不读缓存也不发请求，保证纯本地上架结果可预测。
  if (remoteDisabled) return { at: Date.now(), entries: new Map(), source: "bundled" };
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
  // 只合并展示字段；id 与条目本身来自 cases.json，远程无法新增或替换条目。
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
  };
}

export async function marketCatalog(): Promise<MarketCatalog> {
  const manifest = await readManifest();
  const cases = baseCases.map(item => applyRemote(item, manifest.entries.get(item.id)));
  return { revision: createHash("sha256").update(JSON.stringify(cases)).digest("hex").slice(0, 16), cases, source: manifest.source };
}
