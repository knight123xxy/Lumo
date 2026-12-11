// 整集模板结构目录。供应用市场页与模板弹窗共用，避免两处硬编码不一致。
// 应用市场条目（含已下线的项目案例）已迁到 market/cases.json，这里不再保留案例常量。
export type CaseProvenance = { output: string; version: string; source: string; license: string };
export type TemplateStructure = { id: "vertical-beat" | "product-three" | "knowledge-qa" | "data-brief"; name: string; summary: string; cover: string; subject: string; style: string; materials: string; provenance: CaseProvenance };

// 322/产品决定：只保留有真实成片的三条主线，模板类示例案例下架。
export const templateCatalog: TemplateStructure[] = [];

export const caseThemes = [
  { id: "celadon-paper", name: "青瓷白" },
  { id: "amber-noir", name: "琥珀黑金" },
  { id: "blueprint-stone", name: "蓝图纸" },
] as const;
export type CaseThemeId = (typeof caseThemes)[number]["id"];
