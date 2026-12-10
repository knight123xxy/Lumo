import { z } from "zod";
import { dirname } from "node:path";
import type { Request, Response } from "express";
import { mkdir, readFile, writeAtomic } from "@lumo/file";
import { success } from "@/lib/responseFormat";
import { assertAppRequest } from "@/utils/mcp/control";
import { resolveWorkspace } from "@/utils/workspace";
import { resolveWorkspacePath } from "@/utils/workspace/files";

// ACT: 画布成片 → OpenFilm 草稿的适配层。
// 313/343 已判定 filmWorkflow 命名空间必须删除，这里只保留「把已有成片整理成 OpenFilm 能吃的草稿」
// 这一件事，路径与字幕偏移都放在 openFilm/ 下，不恢复 filmWorkflow 路由与工具。

const directoryField = z.string().min(1).max(4096);
const legacyProjectFile = "filmWorkflow/project.json";
const cueOffsetFile = "openFilm/cues.json";
const legacyCueOffsetFile = "filmWorkflow/openFilmCues.json";

const cueOffsetSchema = z.strictObject({
  startSeconds: z.number().finite().min(-30).max(30),
  durationSeconds: z.number().finite().min(-30).max(30),
});

export const openFilmDraftFields = {
  directory: directoryField,
  // canvas：读老画布工程（filmWorkflow/project.json，只读兼容）；timeline：读当前工程的 timeline.json
  source: z.enum(["canvas", "timeline"]).optional(),
};

export const openFilmCueOffsetsFields = {
  directory: directoryField,
  offsets: z.record(z.string().min(1).max(64), cueOffsetSchema),
};

export const openFilmProbeFields = { directory: directoryField };

type DraftClip = { source: string; inPoint: number; outPoint: number; timelineStart: number; speed: number; volume: number };
type DraftCue = { text: string; timelineStart: number; timelineDuration: number };
type FilmImportDraft = { id: string; video: DraftClip[]; audio: DraftClip[]; subtitles: DraftCue[]; summary: { shots: number; audio: number; cues: number; durationMs: number } };

async function readJsonFile(workspace: string, path: string) {
  const file = await resolveWorkspacePath(workspace, path);
  const text = await readFile(file.path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

async function readCueOffsets(workspace: string) {
  for (const path of [cueOffsetFile, legacyCueOffsetFile]) {
    const parsed = z.record(z.string(), cueOffsetSchema).safeParse(await readJsonFile(workspace, path));
    if (parsed.success && Object.keys(parsed.data).length) return parsed.data;
  }
  return {} as Record<string, { startSeconds: number; durationSeconds: number }>;
}

/** 画布/时间线草稿是否可用：只做只读探测，给前端决定是否露出「发送到剪辑台」。 */
export async function probeOpenFilmDraft(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory } = z.strictObject(openFilmProbeFields).parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const canvas = Boolean(await readJsonFile(workspace, legacyProjectFile));
  const timeline = Boolean(await readJsonFile(workspace, "timeline.json"));
  res.set("Cache-Control", "no-store").json(success({ canvas, timeline }));
}

export async function readOpenFilmCueOffsetsHandler(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory } = z.strictObject({ directory: directoryField }).parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  res.set("Cache-Control", "no-store").json(success({ offsets: await readCueOffsets(workspace) }));
}

export async function saveOpenFilmCueOffsets(req: Request, res: Response) {
  assertAppRequest(req);
  const input = z.strictObject(openFilmCueOffsetsFields).parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  const file = await resolveWorkspacePath(workspace, cueOffsetFile, true);
  const kept = Object.fromEntries(Object.entries(input.offsets)
    .filter(([, value]) => Math.abs(value.startSeconds) > 0.0001 || Math.abs(value.durationSeconds) > 0.0001));
  await mkdir(dirname(file.path), { recursive: true });
  await writeAtomic(file.path, JSON.stringify(kept, null, 2));
  res.set("Cache-Control", "no-store").json(success({ offsets: kept }));
}

/**
 * 我们自己的时间线 → OpenFilm 草稿。
 * ACT: 「视频编码结果」和我方字幕最终都落在 timeline.json 里，所以这条路径同时覆盖两类内容：
 *   - 视频轨片段 → video[]（保留 in/out、速度、音量）
 *   - 音频轨片段 → audio[]（含「分离音频」的片段）
 *   - 字幕轨片段 → subtitles[]（文字与起止时间原样搬过去，由桥接层生成 VTT，不依赖 OpenFilm 识别）
 */
async function timelineDraft(workspace: string): Promise<FilmImportDraft> {
  const project = await readJsonFile(workspace, "timeline.json") as {
    version?: number; tracks?: { type?: string; clips?: Record<string, unknown>[] }[];
  } | undefined;
  if (!project) throw Object.assign(new Error("这个工程还没有时间线，先剪辑或先用画布生成成片"), { status: 409 });
  if (project.version !== 1 || !Array.isArray(project.tracks)) throw Object.assign(new Error("时间线格式无效"), { status: 409 });
  const video: DraftClip[] = [];
  const audio: DraftClip[] = [];
  const subtitles: DraftCue[] = [];
  for (const track of project.tracks) {
    if (!Array.isArray(track.clips)) continue;
    for (const clip of track.clips) {
      const source = typeof clip.source === "string" ? clip.source : "";
      const start = Number(clip.timelineStart);
      const duration = Number(clip.timelineDuration);
      if (!Number.isFinite(start) || start < 0) continue;
      if (track.type === "subtitle") {
        const text = typeof clip.text === "string" ? clip.text.trim() : "";
        if (!text || !Number.isFinite(duration) || duration <= 0) continue;
        subtitles.push({ text: text.length > 120 ? `${text.slice(0, 119)}…` : text,
          timelineStart: Math.round(start * 1000) / 1000, timelineDuration: Math.round(Math.max(0.2, duration) * 1000) / 1000 });
        continue;
      }
      if (track.type !== "video" && track.type !== "audio") continue;
      if (!source || !Number.isFinite(duration) || duration <= 0) continue;
      const inPoint = Number.isFinite(Number(clip.inPoint)) ? Number(clip.inPoint) : 0;
      const outPoint = Number.isFinite(Number(clip.outPoint)) ? Number(clip.outPoint) : inPoint + duration;
      if (outPoint <= inPoint) continue;
      const item: DraftClip = {
        source, inPoint: Math.round(inPoint * 1000) / 1000, outPoint: Math.round(outPoint * 1000) / 1000,
        timelineStart: Math.round(start * 1000) / 1000,
        speed: Number.isFinite(Number(clip.speed)) ? Math.min(16, Math.max(0.1, Number(clip.speed))) : 1,
        volume: Number.isFinite(Number(clip.volume)) ? Math.min(2, Math.max(0, Number(clip.volume))) : 1,
      };
      if (track.type === "video") video.push(item); else audio.push(item);
    }
  }
  if (!video.length) throw Object.assign(new Error("时间线上还没有画面片段，无法生成 OpenFilm 草稿"), { status: 409 });
  return {
    id: crypto.randomUUID(), video, audio, subtitles,
    summary: { shots: video.length, audio: audio.length, cues: subtitles.length,
      durationMs: Math.round(Math.max(...video.map(item => item.timelineStart + (item.outPoint - item.inPoint) / item.speed)) * 1000) },
  };
}

/**
 * 老画布工程 → OpenFilm 草稿（只读兼容）。
 * ACT: filmWorkflow 子系统已退役，这里不复用它的渲染/规则模块，只按只读结构取「已渲染成片 + 旁白 + 我方字幕」，
 * 结构不符就明确报错让用户改走 timeline 源，不猜。
 */
async function canvasDraft(workspace: string): Promise<FilmImportDraft> {
  const document = await readJsonFile(workspace, legacyProjectFile) as {
    plan?: unknown;
    shots?: { id?: string; startMs?: number; endMs?: number; lineIds?: string[]; text?: string; visual?: string }[];
    renders?: { shotId?: string; status?: string; output?: string }[];
    narrations?: Record<string, string>;
    script?: { id?: string; narration?: string }[];
  } | undefined;
  if (!document) throw Object.assign(new Error("这个工程没有画布工程，只能用时间线生成草稿"), { status: 409 });
  if (!document.plan) throw Object.assign(new Error("还没有创作方案：先把画布方案与分镜确认完"), { status: 409 });
  if (!Array.isArray(document.shots) || !document.shots.length) throw Object.assign(new Error("还没有分镜，无法生成 OpenFilm 草稿"), { status: 409 });
  const lines = new Map((document.script ?? []).map(line => [line.id, line.narration ?? ""]));
  const shots = [...document.shots].sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
  const cueOffsets = await readCueOffsets(workspace);
  const video: DraftClip[] = [];
  const audio: DraftClip[] = [];
  const subtitles: DraftCue[] = [];
  const missing: string[] = [];
  for (const shot of shots) {
    const id = typeof shot.id === "string" ? shot.id : "";
    const startMs = Number(shot.startMs), endMs = Number(shot.endMs);
    if (!id || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    const render = (document.renders ?? []).filter(item => item.shotId === id && item.status === "ready" && item.output).at(-1);
    if (!render?.output) { missing.push(id); continue; }
    const start = startMs / 1000;
    const duration = Math.max(0.1, (endMs - startMs) / 1000);
    video.push({ source: render.output, inPoint: 0, outPoint: duration, timelineStart: start, speed: 1, volume: 1 });
    const narration = document.narrations?.[id];
    if (narration) audio.push({ source: narration, inPoint: 0, outPoint: duration, timelineStart: start, speed: 1, volume: 1 });
    const text = ((shot.lineIds ?? []).map(lineId => lines.get(lineId) ?? "").filter(Boolean).join(" ").trim()
      || shot.text?.trim() || shot.visual?.trim() || "");
    if (!text) continue;
    const offset = cueOffsets[id];
    const cueStart = Math.max(0, start + (offset?.startSeconds ?? 0));
    const cueDuration = Math.max(0.2, duration - 0.1 + (offset?.durationSeconds ?? 0));
    subtitles.push({ text: text.length > 120 ? `${text.slice(0, 119)}…` : text,
      timelineStart: Math.round(cueStart * 1000) / 1000, timelineDuration: Math.round(cueDuration * 1000) / 1000 });
  }
  if (missing.length) throw Object.assign(new Error(`镜头 ${missing.join("、")} 还没有渲染成品：先制作其余镜头或重渲，再发送到 OpenFilm`), { status: 409 });
  if (!video.length) throw Object.assign(new Error("画布工程没有可用的成片片段"), { status: 409 });
  return {
    id: crypto.randomUUID(), video, audio, subtitles,
    summary: { shots: video.length, audio: audio.length, cues: subtitles.length, durationMs: Math.round((shots.at(-1)?.endMs ?? 0)) },
  };
}

export async function buildOpenFilmDraft(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, source } = z.strictObject(openFilmDraftFields).parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  res.set("Cache-Control", "no-store").json(success(source === "timeline" ? await timelineDraft(workspace) : await canvasDraft(workspace)));
}
