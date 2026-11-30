import http from "@/lib/http";

export type LyricCue = { startMs: number; endMs: number; text: string };
export type LyricRange = { startMs: number; endMs: number };
export type LyricMvStyle = "pixel" | "paper" | "editorial" | "neon";

export type LyricMvAnalysis = {
  durationMs: number;
  range: LyricRange;
  rangeSource: "custom" | "suggested";
  lyricsStatus: "ok" | "missing" | "timed";
  offsetMs: number;
  cues: LyricCue[];
};

export type LyricMvPlan = {
  id: string;
  style: LyricMvStyle;
  name: string;
  treatment: number;
  description: string;
  example?: { startMs: number; endMs: number; text?: string };
};

export type LyricMvScene = {
  id: string;
  startMs: number;
  endMs: number;
  sourceStartMs: number;
  sourceEndMs: number;
  text: string;
};

export type LyricMvVersion = {
  versionId: string;
  parentVersionId?: string;
  kind?: "preview" | "export";
  output: string;
  durationMs: number;
  range?: LyricRange;
  selection?: LyricRange;
  projectPath?: string;
  scenes?: LyricMvScene[];
};

// 素材：LRC 文件或直接给带时码的歌词，二选一，同时传服务端会 400。
export type LyricMvSource = {
  directory: string;
  audioPath: string;
  lrcPath?: string;
  timedLyrics?: LyricCue[];
};

type RequestOptions = { signal?: AbortSignal };

export function analyzeLyricMvSong(source: LyricMvSource, range: LyricRange | undefined, { signal }: RequestOptions = {}) {
  return http<LyricMvAnalysis>({
    method: "POST",
    url: "/api/lyricMv/analyze",
    data: { ...source, ...(range ? { range } : {}) },
    signal,
    timeout: 60_000,
  });
}

export function proposeLyricMvPlans(source: LyricMvSource, range: LyricRange, style: LyricMvStyle | undefined, round = 0, { signal }: RequestOptions = {}) {
  return http<{ plans: LyricMvPlan[] }>({
    method: "POST",
    url: "/api/lyricMv/propose",
    data: { ...source, range, ...(style ? { style } : {}), round },
    signal,
    timeout: 30_000,
  });
}

// 预览最多渲染 12 秒，成片导出用 export 拉满整个选段。
export function renderLyricMvPreview(source: LyricMvSource, range: LyricRange, plan: { style: LyricMvStyle; treatment: number }, { signal }: RequestOptions = {}) {
  return http<LyricMvVersion>({
    method: "POST",
    url: "/api/lyricMv/preview",
    data: { ...source, range, style: plan.style, treatment: plan.treatment },
    signal,
    timeout: 0,
  });
}

export function editLyricMvScene(directory: string, versionId: string, sceneId: string, text: string, { signal }: RequestOptions = {}) {
  return http<LyricMvVersion>({
    method: "POST",
    url: "/api/lyricMv/editScene",
    data: { directory, versionId, sceneId, text },
    signal,
    timeout: 0,
  });
}

export function exportLyricMvSelection(directory: string, versionId: string, { signal }: RequestOptions = {}) {
  return http<LyricMvVersion>({
    method: "POST",
    url: "/api/lyricMv/export",
    data: { directory, versionId },
    signal,
    timeout: 0,
  });
}

export function getLyricMvVersion(directory: string, versionId: string, { signal }: RequestOptions = {}) {
  return http<LyricMvVersion>({
    method: "POST",
    url: "/api/lyricMv/getVersion",
    data: { directory, versionId },
    signal,
    timeout: 25_000,
  });
}

/** 把毫秒转成 mm:ss.s，界面与 Agent 结果统一用这个格式。 */
export function formatMs(ms: number) {
  const total = Math.max(0, ms) / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${seconds.toFixed(1).padStart(4, "0")}`;
}