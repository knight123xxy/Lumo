// 工作区布局预设。剪辑预设同屏显示预览、时间线、素材区与属性，画布预设回到画布，逐字稿预设收起两侧面板放大时间线。
export type WorkspacePreset = "edit" | "canvas" | "transcript";

export type WorkspacePanes = {
  assets: boolean;
  properties: boolean;
  preview: boolean;
  swapped: boolean;
};

export const workspacePresets: Record<WorkspacePreset, { label: string; panel: "canvas" | "timeline"; panes: WorkspacePanes }> = {
  edit: { label: "剪辑", panel: "timeline", panes: { assets: true, properties: true, preview: true, swapped: false } },
  canvas: { label: "画布", panel: "canvas", panes: { assets: true, properties: true, preview: true, swapped: false } },
  transcript: { label: "逐字稿", panel: "timeline", panes: { assets: false, properties: false, preview: true, swapped: false } },
};

export const defaultPanes = workspacePresets.edit.panes;
