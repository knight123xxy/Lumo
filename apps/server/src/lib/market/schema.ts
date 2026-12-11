import { z } from "zod";

// 348 上架机制 A：上架 = 改 market/cases.json 并提交，产品 review 这份 diff 即完成审核。
// 本文件定义该数据的形状，服务端加载与 tools/market/validate.ts 共用以保持唯一口径。

/** 案例封面/样片放在 web 的 public 目录下，写成站内路径，例如 /cases/xxx.mp4。 */
export const coverPreviewSchema = z.string().min(1).max(2048);

export const provenanceSchema = z.object({
  output: z.string().min(1).max(4000),
  version: z.string().min(1).max(400),
  source: z.string().min(1).max(4000),
  // ACT: 许可为必填项（review 时最容易被漏掉、事后最难补的一项）。
  license: z.string().min(1).max(4000),
});

export const marketCaseSchema = z.object({
  id: z.string().min(1).max(96),
  name: z.string().min(1).max(200),
  summary: z.string().min(1).max(2000),
  subject: z.string().min(1).max(400),
  style: z.string().min(1).max(400),
  materials: z.string().min(1).max(1000),
  cover: coverPreviewSchema,
  preview: coverPreviewSchema,
  // 上下架：缺省视为上架（true）。
  listed: z.boolean().optional(),
  minClientVersion: z.string().max(64).optional(),
  provenance: provenanceSchema,
});

export const casesDocumentSchema = z.object({
  version: z.number().int().positive(),
  cases: z.array(marketCaseSchema).max(500),
});

/** 打包进包的案例条目：listed 已归一化为布尔值。 */
export type MarketCaseEntry = z.infer<typeof marketCaseSchema> & { listed: boolean };
export type CasesDocument = z.infer<typeof casesDocumentSchema>;

/** 把 JSON 文档归一化为条目数组；数据不合法时抛出 zod 错误（构建期/开发期可尽早发现）。 */
export function normalizeCases(document: unknown): MarketCaseEntry[] {
  const parsed = casesDocumentSchema.parse(document);
  return parsed.cases.map(item => ({ ...item, listed: item.listed ?? true }));
}
