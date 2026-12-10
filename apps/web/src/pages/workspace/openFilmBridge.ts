/**
 * OpenFilm Studio 的宿主桥接（与桌面端 window.lumoRequestOpenFilm 通信）。
 * ACT: 这些类型与请求/应答逻辑原先埋在时间线面板里；336 的步骤三要删掉自研时间线，
 * 但宿主仍需要这套桥接，所以先抽成独立模块，未来的 Studio 宿主与旧面板共用一份。
 */

export type StudioClipTransfer = { inPoint: number; outPoint: number; speed: number; volume: number; fadeIn?: number; fadeOut?: number };
export type StudioVideo = { path: string; name: string; mimeType: string };
export type StudioClip = { id: string; name: string; at: number };
export type StudioClipField = "volume" | "speed" | "time" | "disabled";
export type StudioClipValue = boolean | number | [number, number] | null;
export type StudioClipEdit = { clipId: string; field: StudioClipField; value: StudioClipValue; previousValue: StudioClipValue };
export type OpenFilmMessage = { requestId: string; regionPng?: string; clipEdit?: StudioClipEdit; url?: string; error?: string; clips?: StudioClip[]; video?: StudioVideo; result?: unknown };
export type StudioAction = "open" | "listVideos" | "copyVideo" | "renderVideo" | "renderRange" | "importDraft" | "importLegacy" | "setClipProperty" | "captureRegion"
  // 336 步骤三：Agent 操作用的新动作（取代自研时间线）
  | "readClips" | "readMediaBin" | "insertClip" | "removeClip" | "splitClip" | "setCaptions";
export type StudioRegion = { time: number; box: { x: number; y: number; w: number; h: number }; stage: { w: number; h: number }; clipIds: string[] };
export type StudioTimeRange = { start: number; end: number };

/** Studio 时间线里的一个片段（readClips 的返回项）。 */
export type StudioClipInfo = { id: string; track: number; at: number; inPoint: number; outPoint: number; speed: number; volume: number; src: string };

export type StudioHostRequest = {
  directory: string;
  requestId: string;
  action: StudioAction;
  videoPath?: string;
  clipTiming?: StudioClipTransfer;
  clipId?: string;
  draft?: unknown;
  overlayAt?: number;
  projectId?: string;
  field?: StudioClipField;
  value?: StudioClipValue;
  expectedValue?: StudioClipValue;
  region?: StudioRegion;
  range?: StudioTimeRange;
  clip?: { source: string; at: number; inPoint: number; outPoint: number; speed?: number; volume?: number };
  at?: number;
};

type StudioHostWindow = Window & { lumoRequestOpenFilm?: (message: StudioHostRequest) => void };

export function studioHost(): StudioHostWindow {
  return window as StudioHostWindow;
}

/** 当前窗口是否挂着桌面端注入的桥接。 */
export function studioBridgeAvailable(): boolean {
  return typeof studioHost().lumoRequestOpenFilm === "function";
}

const pending = new Set<() => void>();

/** 取消所有挂起请求（切换项目/关闭工作区时调用）。 */
export function cancelPendingStudioRequests() {
  for (const cancel of [...pending]) cancel();
}

/**
 * 发一条请求并等桌面端回执（window 事件 `lumo:open-film-studio` 带同一个 requestId）。
 * `isCurrent` 用来在项目切换后丢弃迟到回执。
 */
export function requestStudioBridge(options: {
  directory: string;
  request: Omit<StudioHostRequest, "directory" | "requestId">;
  timeout: number;
  isCurrent?: (directory: string) => boolean;
}): Promise<OpenFilmMessage> {
  const send = studioHost().lumoRequestOpenFilm;
  if (!send || !studioBridgeAvailable()) return Promise.reject(new Error("当前构建没有 OpenFilm 运行时"));
  const { directory } = options;
  const requestId = crypto.randomUUID();
  return new Promise<OpenFilmMessage>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("lumo:open-film-studio", receive);
      pending.delete(cancel);
    };
    const cancel = () => { cleanup(); reject(new Error("剪辑项目已切换")); };
    function receive(event: Event) {
      const result = (event as CustomEvent<OpenFilmMessage>).detail;
      if (result?.requestId !== requestId) return;
      if (options.isCurrent && !options.isCurrent(directory)) return cancel();
      cleanup();
      resolve(result);
    }
    const timer = setTimeout(() => { cleanup(); reject(new Error("剪辑编辑器请求超时")); }, options.timeout);
    pending.add(cancel);
    window.addEventListener("lumo:open-film-studio", receive);
    try { send({ ...options.request, directory, requestId }); }
    catch (error) { cleanup(); reject(error); }
  });
}
