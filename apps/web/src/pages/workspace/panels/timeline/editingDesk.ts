// 剪辑台布局：七个面板在四个栏位内组合，预设只在剪辑台内重排。Agent 栏由应用壳独立收放，不进入预设。
export type DeskPanel = "media" | "library" | "preview" | "timeline" | "inspector" | "transcript" | "history";
export type DeskPreset = "default" | "finecut" | "transcript" | "nle" | "portrait";
export type DeskLeftTab = "media" | "library" | "transcript";
export type LibraryCategory = "all" | "favorites" | "effect" | "mg" | "sound" | "transition" | "zoom" | "audio";
export type DeskRightTab = "inspector" | "history";

export type DeskPanels = Record<DeskPanel, boolean>;

export type DeskState = {
  preset: DeskPreset;
  panels: DeskPanels;
  leftTab: DeskLeftTab;
  rightTab: DeskRightTab;
  leftWidth: number;
  rightWidth: number;
};

export const deskPanels: { id: DeskPanel; label: string; phase?: number }[] = [
  { id: "media", label: "媒体池" },
  { id: "library", label: "素材库" },
  { id: "preview", label: "预览" },
  { id: "timeline", label: "时间线" },
  { id: "inspector", label: "检查器" },
  { id: "transcript", label: "文字稿" },
  { id: "history", label: "撤销历史", phase: 4 },
];

export const deskPresets: Record<DeskPreset, { label: string; panels: DeskPanels }> = {
  default: { label: "默认", panels: { media: true, library: false, preview: true, timeline: true, inspector: true, transcript: false, history: false } },
  finecut: { label: "精剪", panels: { media: false, library: false, preview: true, timeline: true, inspector: true, transcript: false, history: false } },
  transcript: { label: "逐字稿编辑", panels: { media: true, library: false, preview: true, timeline: true, inspector: false, transcript: false, history: false } },
  nle: { label: "NLE", panels: { media: true, library: false, preview: true, timeline: true, inspector: true, transcript: false, history: false } },
  portrait: { label: "竖屏预览", panels: { media: true, library: false, preview: true, timeline: true, inspector: false, transcript: false, history: false } },
};

export const deskLimits = { leftMin: 180, leftMax: 420, rightMin: 200, rightMax: 460, previewMin: 220 };

export const deskDefaults: DeskState = {
  preset: "default",
  panels: { ...deskPresets.default.panels },
  leftTab: "media",
  rightTab: "inspector",
  leftWidth: 240,
  rightWidth: 280,
};

const presets = Object.keys(deskPresets) as DeskPreset[];
const leftTabs: DeskLeftTab[] = ["media", "library", "transcript"];
const rightTabs: DeskRightTab[] = ["inspector", "history"];

/** 读入已保存的布局；字段不合法时回退默认值，保留可用的部分。 */
export function normalizeDeskState(value: unknown): DeskState {
  if (!value || typeof value !== "object") return { ...deskDefaults, panels: { ...deskDefaults.panels } };
  const input = value as Partial<DeskState>;
  const clamp = (number: unknown, min: number, max: number, fallback: number) =>
    typeof number === "number" && Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
  const panels = { ...deskDefaults.panels };
  if (input.panels && typeof input.panels === "object") {
    for (const { id } of deskPanels) {
      if (typeof input.panels[id] === "boolean") panels[id] = input.panels[id] as boolean;
    }
  }
  return {
    preset: presets.includes(input.preset as DeskPreset) ? input.preset as DeskPreset : deskDefaults.preset,
    panels,
    leftTab: leftTabs.includes(input.leftTab as DeskLeftTab) ? input.leftTab as DeskLeftTab : deskDefaults.leftTab,
    rightTab: rightTabs.includes(input.rightTab as DeskRightTab) ? input.rightTab as DeskRightTab : deskDefaults.rightTab,
    leftWidth: clamp(input.leftWidth, deskLimits.leftMin, deskLimits.leftMax, deskDefaults.leftWidth),
    rightWidth: clamp(input.rightWidth, deskLimits.rightMin, deskLimits.rightMax, deskDefaults.rightWidth),
  };
}

/** 应用预设时重置面板组合，保留用户调整过的栏宽。 */
export function applyDeskPreset(state: DeskState, preset: DeskPreset): DeskState {
  const panels = { ...deskPresets[preset].panels };
  // 逐字稿预设先把文字稿标签页置灰展示，阶段 3 落地后再切到文字稿内容。
  const leftTab: DeskLeftTab = preset === "transcript" ? "transcript" : state.leftTab === "transcript" ? "media" : state.leftTab;
  const rightTab: DeskRightTab = preset === "default" || preset === "finecut" ? "inspector" : state.rightTab;
  return { ...state, preset, panels, leftTab, rightTab };
}
