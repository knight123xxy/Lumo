// 生成产物 → 画布节点的轻量桥接（task-58）。
// ACT: toolMessage 与画布面板不是父子关系（同层兄弟面板），provide/inject 传不到；
// 这里用一个模块级 sink：画布面板挂载时注册“当前画布是否活跃/就绪 + 添加媒体节点”的实现，
// 对话卡片在收到生成产物时调用。未注册（画布未打开）时保持原行为，不影响其他面板。
export type CanvasMediaKind = "image" | "video" | "audio";

export type CanvasMediaPayload = {
  /** 工作区相对路径（画布节点用 useWorkspaceFiles(directory).read(url) 读取） */
  path: string;
  /** 节点标题（文件名） */
  name: string;
  mimeType: string;
  kind: CanvasMediaKind;
};

export type CanvasMediaSink = {
  /** 当前用户是否正停在画布面板（否则不打扰） */
  isActive: () => boolean;
  /** 画布是否已就绪（工程已加载、可写节点） */
  isReady: () => boolean;
  /** 把产物落成画布节点；返回实际添加数量与跳过原因 */
  addMedia: (payloads: CanvasMediaPayload[]) => Promise<{ added: number; skipped: string[] }>;
};

let sink: CanvasMediaSink | undefined;

export function registerCanvasMediaSink(next?: CanvasMediaSink) {
  sink = next;
}

export function canvasMediaSink(): CanvasMediaSink | undefined {
  return sink;
}
