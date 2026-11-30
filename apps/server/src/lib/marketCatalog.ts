import { createHash } from "node:crypto";
import { productPromoCase, projectCase, templateCatalog } from "./templateCatalog";
import type { TemplateStructure } from "./templateCatalog";

// ACT: 阶段 1 的远程清单。条目从随包常量派生，服务端可改文案与上下架状态，
// 客户端按 revision 缓存；媒体仍随包，清单只描述内容与白名单内的模板 id。
export type MarketCase = (TemplateStructure | (Omit<TemplateStructure, "id" | "cover"> & {
  id: typeof projectCase.id | typeof productPromoCase.id;
  preview: string;
})) & {
  /** 上下架：false 时客户端不展示 */
  listed: boolean;
  /** 高于当前客户端版本时禁用同款入口 */
  minClientVersion?: string;
};

export type MarketCatalog = { revision: string; cases: MarketCase[] };

/** 运营改这份覆盖表即可调整文案与上下架，不需要发版。 */
const overrides: Record<string, Partial<Pick<MarketCase, "name" | "summary" | "subject" | "style" | "materials" | "provenance" | "listed" | "minClientVersion">>> = {};

const baseCases: MarketCase[] = [
  ...templateCatalog.map(item => ({ ...item, listed: true })),
  { ...projectCase, listed: true } as MarketCase,
  { ...productPromoCase, listed: true } as MarketCase,
];

export function marketCatalog(): MarketCase[] {
  return baseCases.map(item => ({ ...item, ...overrides[item.id] }));
}

/** 由清单内容派生 revision，内容不变则不变，客户端据此跳过重绘。 */
export function marketCatalogRevision(): string {
  return createHash("sha256").update(JSON.stringify(marketCatalog())).digest("hex").slice(0, 16);
}
