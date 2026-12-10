import http from "@/lib/http";
import { productPromoCase, projectCase, templateCatalog } from "@lumo/server/templateCatalog";
import type { TemplateStructure, CaseThemeId } from "@lumo/server/templateCatalog";
import { isRetiredCase } from "@/lib/retiredCapabilities";

/** 与 server/lib/marketCatalog.ts 的 MarketCase 保持一致 */
export type MarketCase = (TemplateStructure | (Omit<TemplateStructure, "id" | "cover"> & {
  id: typeof projectCase.id | typeof productPromoCase.id | "lyricMv";
  preview: string;
})) & {
  listed: boolean;
  minClientVersion?: string;
  /** 线上封面地址；缺省时用随包封面 */
  coverUrl?: string;
  /** 线上样片地址；缺省时用随包样片 */
  previewUrl?: string;
};
export type MarketCatalog = { revision: string; cases: MarketCase[]; source?: "remote" | "cache" | "bundled" };
export type MarketResult = MarketCatalog & { offline: boolean };

const cacheKey = "lumo.marketCatalog";

/** 随包快照：服务端不可达且无缓存时使用，保证应用市场永远能打开。 */
function bundledSnapshot(): MarketCatalog {
  const cases: MarketCase[] = [
    ...templateCatalog.map(item => ({ ...item, listed: true })),
    { ...projectCase, listed: true } as MarketCase,
    { ...productPromoCase, listed: true } as MarketCase,
  ].filter(item => !isRetiredCase(item.id));
  return { revision: "bundled", cases };
}

function readCache(): MarketCatalog | null {
  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MarketCatalog;
    return Array.isArray(parsed.cases) && typeof parsed.revision === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function writeCache(value: MarketCatalog) {
  try {
    window.localStorage.setItem(cacheKey, JSON.stringify(value));
  } catch {
    // 存储不可用（隐私模式/配额满）时静默跳过，下次仍走网络。
  }
}

/**
 * 拉取应用市场清单。
 * 顺序：远程 → 上次缓存 → 随包快照；后两者标记 offline。
 * revision 未变时不重复写入缓存，调用方据此跳过重绘。
 */
export async function loadMarketCatalog(signal?: AbortSignal): Promise<MarketResult> {
  const cached = readCache();
  try {
    const remote = await http<MarketCatalog>({
      method: "GET",
      url: "/api/market/catalog",
      signal,
      headers: cached ? { "If-None-Match": `"${cached.revision}"` } : undefined,
    });
    if (remote && Array.isArray(remote.cases) && remote.cases.length) {
      // 退役专项的案例即使服务端清单里还有，也不再出现。
      const cases = remote.cases.filter(item => !isRetiredCase(item.id));
      const filtered: MarketCatalog = { ...remote, cases, revision: `${remote.revision}:retired` };
      if (!cached || cached.revision !== filtered.revision) writeCache(filtered);
      return { ...filtered, offline: false };
    }
    throw new Error("清单格式不正确");
  } catch (error) {
    if (signal?.aborted) throw error;
    // 304 没有响应体，http 封装会抛错；此时缓存仍然有效，不算离线。
    const status = (error as { status?: number })?.status;
    if (status === 304 && cached) return { ...cached, offline: false };
    if (cached) return { ...cached, offline: true };
    return { ...bundledSnapshot(), offline: true };
  }
}

export type { TemplateStructure, CaseThemeId };
