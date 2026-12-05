// 整集模板结构目录。供应用市场页与模板弹窗共用，避免两处硬编码不一致。
export type CaseProvenance = { output: string; version: string; source: string; license: string };
export type TemplateStructure = { id: "vertical-beat" | "product-three" | "knowledge-qa" | "data-brief"; name: string; summary: string; cover: string; subject: string; style: string; materials: string; provenance: CaseProvenance };

// 322/产品决定：只保留有真实成片的三条主线，模板类示例案例下架。
export const templateCatalog: TemplateStructure[] = [];

export const projectCase = {
  id: "lumoPromo",
  name: "Lumo 产品宣传片",
  summary: "用产品录屏介绍分镜画布、应用市场和剪辑时间线。",
  subject: "产品演示",
  style: "实录宣传片",
  materials: "示例工程附带产品录屏、片头、片尾与节奏音轨。",
  preview: "/cases/lumoPromo.mp4",
  provenance: { output: "15.5 秒 1080×1920 MP4；附可编辑时间线工程（5 段视频、1 条音轨）", version: "Lumo 产品宣传片 v3", source: "samples/lumo-promo-v3 的录屏、片头片尾与节奏音轨", license: "Lumo 自有素材，可随应用分发；对外二次发布前复核出镜与音乐授权" },
} as const;

export const productPromoCase = {
  id: "productPromo",
  name: "Product Promo",
  summary: "用操作录屏和结果录屏制作一条 20 秒的横屏产品宣传片。",
  subject: "产品演示、功能介绍",
  style: "动效开场、操作与结果展示、品牌收尾",
  materials: "标题、副标题、结尾文案、操作录屏与结果录屏",
  preview: "/cases/productPromo.mp4",
  provenance: {
    output: "20 秒 1920×1080 MP4，可发送到当前项目剪辑器",
    version: "OpenMotion Product Promo · 62ace965 · Lumo 适配版",
    source: "Lumo 产品演示录屏与 OpenMotion Product Promo 模板",
    license: "本机联调样片。公开发布前须复核动画依赖与配乐许可。",
  },
} as const;

export const caseThemes = [
  { id: "celadon-paper", name: "青瓷白" },
  { id: "amber-noir", name: "琥珀黑金" },
  { id: "blueprint-stone", name: "蓝图纸" },
] as const;
export type CaseThemeId = (typeof caseThemes)[number]["id"];
