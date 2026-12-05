import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { basename, extname } from "node:path";
import { mkdir, readdir, readFile, rename, stat, unlink, writeAtomic } from "@lumo/file";
import { renderLyricPreview, type LyricStyle } from "./render";
import { storyMedia, storyStyleIds } from "./storyScene";
import { captionStyles } from "./stylePacks";
const storyStyleLabel = Object.fromEntries(Object.entries(storyMedia).map(([id, media]) => [id, media.label])) as Record<LyricStyle, string>;
import { directLyricStories, lyricStoryPlanSchema, lyricStoryPriorSchema } from "./storyDirector";
import type { AgentTextTransport } from "@/agent/runtime/types";
import { frameAt, renderFrameRate, renderPlanSchema } from "@/utils/filmWorkflow/renderPlan";
import { z } from "zod";
import type { Request, Response } from "express";
import { success } from "@/lib/responseFormat";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { assertAppRequest } from "@/utils/mcp/control";
import { resolveWorkspace } from "@/utils/workspace";
import { resolveWorkspacePath } from "@/utils/workspace/files";

const directoryField = z.string().min(1).max(4096);
const versionFields = z.strictObject({ directory: directoryField, versionId: z.uuid() });
export const getVersionFields = versionFields.shape;
const versionPath = (versionId: string) => `lyricMv/version-${versionId}.json`;

function buildScenes(cues: { startMs: number; endMs: number; text: string }[], startMs: number, endMs: number) {
  const scenes: { id: string; startMs: number; endMs: number; sourceStartMs: number; sourceEndMs: number; text: string }[] = [];
  function append(from: number, to: number, text: string) {
    scenes.push({ id: `scene-${from}`, startMs: from - startMs, endMs: to - startMs, sourceStartMs: from, sourceEndMs: to, text });
  }
  let cursor = startMs;
  for (const cue of cues) {
    const from = Math.max(cursor, cue.startMs);
    const to = Math.min(endMs, cue.endMs);
    if (from >= to) continue;
    if (cursor < from) append(cursor, from, "");
    append(from, to, cue.text);
    cursor = to;
  }
  if (cursor < endMs) append(cursor, endMs, "");
  return scenes;
}

const timeRange = z.strictObject({ startMs: z.number().int().nonnegative(), endMs: z.number().int().positive() });
const manualLyrics = z.array(timeRange.extend({ text: z.string().trim().min(1).max(2000) })).min(1).max(200);
const lyricScene = timeRange.extend({ id: z.string(), sourceStartMs: z.number().int().nonnegative(), sourceEndMs: z.number().int().positive(), text: z.string() });
const savedVersion = z.object({
  timedLyrics: manualLyrics.optional(),
  versionId: z.uuid(), audioPath: z.string().min(1), lrcPath: z.string().optional(),
  output: z.string(), projectPath: z.string(), range: timeRange, selection: timeRange,
  durationMs: z.number().int().positive(), style: z.enum(storyStyleIds as [LyricStyle, ...LyricStyle[]]),
  treatment: z.number().int().min(0).max(3).optional(), parentVersionId: z.uuid().optional(),
  kind: z.enum(["preview", "export"]).optional(),
  storyPlan: lyricStoryPlanSchema.optional(),
  storyRange: timeRange.optional(),
  scenes: z.array(lyricScene).min(1),
  selectionScenes: z.array(lyricScene).min(1).optional(),
  renderPlan: renderPlanSchema.optional(),
});
type Version = z.infer<typeof savedVersion>;

async function readVersion(workspace: string, versionId: string) {
  const manifest = await resolveWorkspacePath(workspace, versionPath(versionId));
  const info = await stat(manifest.path);
  if (!info.isFile() || info.size > 2 * 1024 * 1024) {
    throw Object.assign(new Error("歌词 MV 版本记录无效"), { status: 422 });
  }
  const version = savedVersion.parse(JSON.parse(await readFile(manifest.path, "utf8")));
  if (version.versionId !== versionId || version.projectPath !== versionPath(versionId)) {
    throw Object.assign(new Error("歌词 MV 版本记录无效"), { status: 422 });
  }
  return version;
}

export async function getVersion(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, versionId } = versionFields.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  res.set("Cache-Control", "no-store").json(success(await readVersion(workspace, versionId)));
}

const editSceneSchema = versionFields.extend({ sceneId: z.string().min(1).max(128), text: z.string().max(2000) });
export const editSceneFields = editSceneSchema.shape;
export const editSongSceneSchema = editSceneSchema.omit({ directory: true });
export const songVersionSchema = versionFields.omit({ directory: true });

export async function editScene(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, versionId, sceneId, text } = editSceneSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  await respondWithVersion(res, signal => renderSongSceneEdit(workspace, { versionId, sceneId, text }, signal));
}

export async function renderSongSceneEdit(workspace: string, { versionId, sceneId, text }: z.infer<typeof editSongSceneSchema>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const source = await readVersion(workspace, versionId);
  if (!source.scenes.some(scene => scene.id === sceneId)) {
    throw Object.assign(new Error("歌词场景不存在"), { status: 404 });
  }
  const update = (scene: z.infer<typeof lyricScene>) => scene.id === sceneId ? { ...scene, text } : scene;
  return publishVersion(workspace, {
    ...source, parentVersionId: versionId, scenes: source.scenes.map(update), selectionScenes: source.selectionScenes?.map(update),
  }, source.kind ?? "preview", signal);
}

export const exportFields = versionFields.shape;

export async function exportSelection(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, versionId } = versionFields.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  await respondWithVersion(res, signal => renderSongExport(workspace, versionId, signal));
}

export async function renderSongExport(workspace: string, versionId: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const source = await readVersion(workspace, versionId);
  const { range, selection, scenes } = source;
  let selectionScenes = source.selectionScenes;
  if (!selectionScenes) {
    const analysis = await analyzeSong(workspace, { audioPath: source.audioPath, lrcPath: source.lrcPath, timedLyrics: source.timedLyrics, range: selection }, signal);
    selectionScenes = [...scenes, ...buildScenes(analysis.cues, range.endMs, selection.endMs).map(scene => ({
      ...scene, startMs: scene.sourceStartMs - selection.startMs, endMs: scene.sourceEndMs - selection.startMs,
    }))];
  }
  return publishVersion(workspace, {
    ...source, range: selection, durationMs: selection.endMs - selection.startMs, parentVersionId: versionId,
    scenes: selectionScenes, selectionScenes,
  }, "export", signal);
}

export async function preview(req: Request, res: Response) {
  assertAppRequest(req);
  const input = previewSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  await respondWithVersion(res, signal => renderSongPreview(workspace, input, signal));
}

export async function renderSongPreview(workspace: string, input: z.infer<typeof previewSongSchema>, signal?: AbortSignal) {
  const analysis = await analyzeSong(workspace, input, signal);
  // 歌词 MV 的主体是歌词；没有歌词时画面只剩背景色，必须先让用户补歌词。
  if (analysis.lyricsStatus !== "timed" || !analysis.cues.length) {
    throw Object.assign(new Error("还没有歌词。请先上传 LRC、粘贴歌词，或用「AI 找歌词」，再生成预览。"), { status: 400 });
  }
  const startMs = analysis.range.startMs;
  const endMs = Math.min(analysis.range.endMs, startMs + 12_000);
  const storyRange = input.storyRange ?? analysis.range;
  // 故事方案按选段编排；预览或 3 秒样品可以只取其中一段，但必须被方案区间覆盖。
  if (input.storyPlan && (storyRange.startMs > startMs || storyRange.endMs < endMs || storyRange.endMs > analysis.durationMs)) {
    throw Object.assign(new Error("画面方案与当前歌曲选段不匹配，请重新生成方案"), { status: 422 });
  }
  const cuts = input.storyPlan ? storyCuts(storyRange, input.storyPlan.beats.length) : [];
  const splitStory = (scenes: z.infer<typeof lyricScene>[]) => scenes.flatMap(scene => {
    const boundaries = [scene.sourceStartMs, ...cuts.filter(cut => cut > scene.sourceStartMs && cut < scene.sourceEndMs), scene.sourceEndMs];
    return boundaries.slice(0, -1).map((from, i) => ({ ...scene, id: `scene-${from}`, sourceStartMs: from, sourceEndMs: boundaries[i + 1], startMs: from - startMs, endMs: boundaries[i + 1] - startMs }));
  });
  const scenes = splitStory(buildScenes(analysis.cues, startMs, endMs));
  return publishVersion(workspace, {
    audioPath: analysis.audioPath, lrcPath: analysis.lrcPath, timedLyrics: input.timedLyrics,
    range: { startMs, endMs }, selection: analysis.range, durationMs: endMs - startMs,
    style: input.storyPlan?.style ?? input.style, treatment: input.treatment, scenes,
    ...(input.storyPlan ? { storyPlan: input.storyPlan, storyRange } : {}),
    selectionScenes: [...scenes, ...splitStory(buildScenes(analysis.cues, endMs, analysis.range.endMs)).map(scene => ({
      ...scene, startMs: scene.sourceStartMs - startMs, endMs: scene.sourceEndMs - startMs,
    }))],
  }, "preview", signal);
}

async function respondWithVersion(res: Response, render: (signal: AbortSignal) => Promise<Version>) {
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  try {
    const version = await render(controller.signal);
    if (!res.destroyed) res.set("Cache-Control", "no-store").json(success(version));
  } finally {
    res.off("close", cancel);
  }
}

function storyCuts(range: Version["range"], count: number) {
  return Array.from({ length: count }, (_, i) => range.startMs + Math.round((range.endMs - range.startMs) * i / count));
}

function storyScenes(input: Pick<Version, "storyPlan" | "storyRange" | "scenes">) {
  const { storyPlan, storyRange } = input;
  if (!storyPlan || !storyRange) return undefined;
  const cuts = storyCuts(storyRange, storyPlan.beats.length);
  return Object.fromEntries(input.scenes.map(scene => [scene.id,
    storyPlan.beats[Math.max(0, cuts.findLastIndex(cut => cut <= scene.sourceStartMs))].scene]));
}

function buildLyricRenderPlan(input: Pick<Version, "range" | "scenes" | "audioPath" | "style" | "treatment" | "storyPlan" | "storyRange">, versionId: string, output: string) {
  const story = storyScenes(input);
  const { startMs, endMs } = input.range;
  const durationFrames = frameAt(endMs - startMs);
  const scenes = input.scenes.map(scene => ({
    ...scene, fromFrame: frameAt(scene.sourceStartMs - startMs), toFrame: frameAt(scene.sourceEndMs - startMs),
  })).filter(scene => scene.fromFrame < scene.toFrame);
  return renderPlanSchema.parse({
    schemaVersion: 1, versionId, source: "lyricMv", fps: renderFrameRate, width: 1920, height: 1080, durationFrames,
    video: scenes.map(({ id, fromFrame, toFrame, text }) => ({
      sceneId: id, fromFrame, toFrame,
      sceneRevision: createHash("sha256").update(JSON.stringify([input.style, input.treatment, text, ...(story ? [story[id], input.storyRange] : [])])).digest("hex"),
      status: "ready", asset: { path: output, sourceInFrame: fromFrame },
    })),
    subtitles: scenes.filter(scene => scene.text).map(({ id, fromFrame, toFrame, text }) => ({
      sceneId: id, fromFrame, toFrame, text, presentation: "burnedIn",
    })),
    audio: [{ fromFrame: 0, toFrame: durationFrames, path: input.audioPath, role: "music", sourceInMs: startMs }],
    output: { container: "mp4", videoCodec: "h264", audioCodec: "aac" },
  });
}

async function publishVersion(workspace: string, input: Omit<Version, "versionId" | "output" | "projectPath">, kind: "preview" | "export", cancel?: AbortSignal): Promise<Version> {
  let pending: string | undefined;
  try {
    const { startMs, endMs } = input.range;
    if (endMs <= startMs || (kind === "preview" && endMs - startMs > 12_000)) {
      throw Object.assign(new Error("歌词 MV 渲染区间无效"), { status: 422 });
    }
    const deadline = AbortSignal.timeout(kind === "preview" ? 90_000 : 600_000);
    const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
    signal.throwIfAborted();
    const { ffmpeg } = await prepareWorkspaceFfmpeg(signal);
    const audio = await resolveWorkspacePath(workspace, input.audioPath);
    const folder = await resolveWorkspacePath(workspace, "lyricMv", true);
    await mkdir(folder.path, { recursive: true });
    const imageFolder = await resolveWorkspacePath(workspace, "lyricMv/sceneImages");
    await mkdir(imageFolder.path, { recursive: true });
    const versionId = crypto.randomUUID();
    const output = `lyricMv/${kind}-${versionId}.mp4`;
    const target = await resolveWorkspacePath(workspace, output);
    pending = (await resolveWorkspacePath(workspace, `lyricMv/pending-${versionId}.mp4`)).path;
    const renderPlan = buildLyricRenderPlan(input, versionId, output);
    await renderLyricPreview({ executable: ffmpeg, audio: audio.path, output: pending, durationMs: endMs - startMs, plan: renderPlan,
      style: input.style, treatment: input.treatment, story: storyScenes(input), signal,
      async sceneImage(key, capture) {
        const digest = createHash("sha256").update(key).digest("hex");
        const { path } = await resolveWorkspacePath(workspace, `lyricMv/sceneImages/${digest}.png`);
        const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
        if (info?.isFile() && info.size >= 8 && info.size <= 10 * 1024 * 1024) {
          const bytes = await readFile(path);
          if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return bytes;
        }
        const image = await capture();
        signal.throwIfAborted();
        await writeAtomic(path, image);
        return image;
      },
    });
    signal.throwIfAborted();
    const projectPath = versionPath(versionId);
    const manifest = await resolveWorkspacePath(workspace, projectPath);
    const version = { ...input, kind, versionId, output, projectPath, renderPlan };
    await rename(pending, target.path);
    pending = undefined;
    await writeAtomic(manifest.path, JSON.stringify(version, null, 2));
    return version;
  } catch (cause) {
    if (cause instanceof Error && cause.name === "TimeoutError") {
      throw Object.assign(new Error("歌词 MV 预览渲染超时", { cause }), { status: 504 });
    }
    throw cause;
  } finally {
    if (pending) {
      const path = await resolveWorkspacePath(workspace, `lyricMv/${basename(pending)}`).catch(() => undefined);
      if (path?.path === pending) await unlink(pending).catch(() => {});
    }
  }
}

const analyzeSchema = z.strictObject({
  directory: z.string().min(1).max(4096),
  // 不传音频路径时自动在项目内查找，避免让用户提供路径。
  audioPath: z.string().min(1).max(1024).optional(),
  lrcPath: z.string().min(1).max(1024).optional(),
  timedLyrics: manualLyrics.optional(),
  range: z.strictObject({ startMs: z.number().int().nonnegative(), endMs: z.number().int().positive() }).optional(),
});
export const analyzeFields = analyzeSchema.shape;
const audioExtensions = new Set([".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus", ".webm", ".mp4"]);
const execute = promisify(execFile);

function parseLyrics(source: string, durationMs: number) {
  const offsets = [...source.matchAll(/^\s*\[offset:([+-]?\d+)\]\s*$/gim)];
  const offsetMs = Number(offsets.at(-1)?.[1] ?? 0);
  if (!Number.isSafeInteger(offsetMs)) throw Object.assign(new Error("LRC 时间偏移无效"), { status: 422 });
  const rows = new Map<number, Set<string>>();
  for (const line of source.split(/\r?\n/)) {
    const stamps = /^\s*((?:\[\d{1,8}:[0-5]\d(?:[.:]\d{1,3})?\])+)(.*)$/.exec(line);
    if (!stamps) continue;
    const text = stamps[2].trim();
    for (const [, min, sec, part] of stamps[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) {
      const startMs = Math.max(0, Number(min) * 60_000 + Number(sec) * 1000 + Number((part ?? "").padEnd(3, "0")) + offsetMs);
      if (startMs >= durationMs) continue;
      const lines = rows.get(startMs) ?? new Set<string>();
      if (text) lines.add(text);
      rows.set(startMs, lines);
    }
  }
  const starts = [...rows.keys()].sort((a, b) => a - b);
  const cues = starts.flatMap((startMs, index) => {
    const text = [...rows.get(startMs)!].join("\n");
    return text ? [{ startMs, endMs: starts[index + 1] ?? durationMs, text }] : [];
  });
  if (!cues.length) throw Object.assign(new Error("LRC 没有可用的带时间歌词，请检查时间戳与偏移"), { status: 422 });
  return { offsetMs, cues };
}

// 用 ffmpeg 的 volumedetect 逐段测平均音量，挑最响的连续窗口作为高潮选段。
// ACT: 按 2 秒粒度采样，够用且比整曲解码快；对慢歌副歌定位已经足够准确。
async function detectChorusRange(ffmpeg: string, audioPath: string, durationMs: number, windowMs: number, signal: AbortSignal) {
  const stepMs = 2_000;
  const levels: { startMs: number; db: number }[] = [];
  for (let startMs = 0; startMs + stepMs <= durationMs; startMs += stepMs) {
    signal.throwIfAborted();
    try {
      const { stderr } = await execute(ffmpeg, [
        "-v", "info", "-nostdin", "-ss", String(startMs / 1000), "-t", String(stepMs / 1000),
        "-i", audioPath, "-af", "volumedetect", "-f", "null", "-",
      ], { signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
      const mean = /mean_volume:\s*(-?[\d.]+) dB/.exec(String(stderr))?.[1];
      levels.push({ startMs, db: mean === undefined ? -99 : Number(mean) });
    } catch {
      // 单段失败不中断整体分析，按静音处理。
      levels.push({ startMs, db: -99 });
    }
  }
  if (!levels.length) return undefined;
  const span = Math.max(1, Math.ceil(windowMs / stepMs));
  let best = { startMs: 0, score: Number.NEGATIVE_INFINITY };
  for (let index = 0; index + span <= levels.length; index++) {
    const slice = levels.slice(index, index + span);
    const score = slice.reduce((sum, item) => sum + item.db, 0) / slice.length;
    if (score > best.score) best = { startMs: slice[0]!.startMs, score };
  }
  return { startMs: best.startMs, endMs: Math.min(best.startMs + windowMs, durationMs) };
}

export const analyzeSongSchema = analyzeSchema.omit({ directory: true });

// 找与音频同名的 .lrc；没有就退到项目里第一个 LRC。
async function findCompanionLrc(workspace: string, audioPath: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const sameName = `${audioPath.replace(/\.[^.]+$/, "")}.lrc`;
  const direct = await resolveWorkspacePath(workspace, sameName).catch(() => undefined);
  if (direct && (await stat(direct.path).catch(() => undefined))?.isFile()) return sameName;
  const audioDirectory = audioPath.includes("/") ? audioPath.slice(0, audioPath.lastIndexOf("/") + 1) : "";
  const directory = await resolveWorkspacePath(workspace, audioDirectory.replace(/\/$/, "") || ".").catch(() => undefined);
  if (!directory) return undefined;
  const entries = await readdir(directory.path, { withFileTypes: true }).catch(() => []);
  const lrc = entries.find(entry => entry.isFile() && entry.name.toLowerCase().endsWith(".lrc"));
  return lrc ? `${audioDirectory}${lrc.name}` : undefined;
}

// 在项目里递归找音频文件，供未显式指定路径时自动选用。
async function findProjectAudio(workspace: string, signal?: AbortSignal) {
  const found: { path: string; name: string }[] = [];
  async function walk(relative: string, depth: number) {
    if (depth > 3 || found.length >= 50) return;
    signal?.throwIfAborted();
    const directory = await resolveWorkspacePath(workspace, relative).catch(() => undefined);
    if (!directory) return;
    const entries = await readdir(directory.path, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await walk(child, depth + 1); continue; }
      if (audioExtensions.has(extname(entry.name).toLowerCase())) found.push({ path: child, name: entry.name });
    }
  }
  await walk("assets", 0);
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

export async function analyzeSong(workspace: string, input: z.infer<typeof analyzeSongSchema>, cancel?: AbortSignal) {
  cancel?.throwIfAborted();
  // 没给路径就自动在项目里找；多首时优先 assets/chat（用户刚上传的）最新那首。
  const autoAudio = input.audioPath ? undefined : await findProjectAudio(workspace, cancel);
  const audioPath = input.audioPath ?? autoAudio?.[0]?.path;
  if (!audioPath) throw Object.assign(new Error("项目里还没有音频，请先在歌词 MV 节点里上传歌曲，或把歌曲拖进对话框"), { status: 400 });
  const audio = await resolveWorkspacePath(workspace, audioPath);
  const info = await stat(audio.path);
  if (!audioExtensions.has(extname(audio.path).toLowerCase()) || !info.isFile() || !info.size) {
    throw Object.assign(new Error("请选择项目内有效的歌曲文件"), { status: 400 });
  }
  const deadline = AbortSignal.timeout(15_000);
  const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
  const { ffprobe, ffmpeg } = await prepareWorkspaceFfmpeg(signal);
  const probe = await execute(ffprobe, [
    "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0", "-show_entries", "stream=codec_type,duration:format=duration", "-of", "json", audio.path,
  ], { signal, windowsHide: true, maxBuffer: 64 * 1024 }).catch(cause => {
    throw Object.assign(new Error(signal.aborted ? "歌曲探测超时" : "无法读取歌曲音轨", { cause }), { status: signal.aborted ? 504 : 422 });
  });
  const media = JSON.parse(probe.stdout);
  const stream = media.streams?.[0];
  const durationMs = Math.floor(Number(stream?.duration && stream.duration !== "N/A" ? stream.duration : media.format?.duration) * 1000);
  if (stream?.codec_type !== "audio" || !Number.isSafeInteger(durationMs) || durationMs <= 0) {
    throw Object.assign(new Error("歌曲没有可用的音轨或时长"), { status: 422 });
  }
  let lyrics: ReturnType<typeof parseLyrics> | undefined;
  if (input.lrcPath && input.timedLyrics) {
    throw Object.assign(new Error("LRC 和手动歌词时间码请选择一种"), { status: 400 });
  }
  // 没给 lrcPath 时找同名 .lrc（歌曲同目录），再退到项目里任意 LRC，避免让用户指定路径。
  const autoLrcPath = input.lrcPath || input.timedLyrics ? undefined : await findCompanionLrc(workspace, audioPath, cancel);
  const effectiveLrcPath = input.lrcPath ?? autoLrcPath;
  if (input.timedLyrics) {
    const cues = [...input.timedLyrics].sort((a, b) => a.startMs - b.startMs);
    if (cues.some((cue, index) => cue.endMs <= cue.startMs || cue.endMs > durationMs
      || (index > 0 && cue.startMs < cues[index - 1].endMs))) {
      throw Object.assign(new Error("歌词时间码必须位于歌曲内且不能重叠"), { status: 400 });
    }
    lyrics = { offsetMs: 0, cues };
  } else if (effectiveLrcPath) {
    const lrc = await resolveWorkspacePath(workspace, effectiveLrcPath);
    const metadata = await stat(lrc.path);
    if (extname(lrc.path).toLowerCase() !== ".lrc" || !metadata.isFile() || metadata.size > 256 * 1024) {
      throw Object.assign(new Error("请选择不超过 256 KB 的项目内 LRC 文件"), { status: 400 });
    }
    lyrics = parseLyrics(await readFile(lrc.path, "utf8"), durationMs);
  }
  // 未指定选段时优先按音量找高潮段；失败才回退到「第一条歌词起」。
  const chorus = input.range ? undefined : await detectChorusRange(ffmpeg, audio.path, durationMs, 12_000, signal).catch(() => undefined);
  const startMs = chorus?.startMs ?? lyrics?.cues.find(cue => cue.startMs + 12_000 <= durationMs)?.startMs ?? 0;
  const range = input.range ?? { startMs, endMs: chorus?.endMs ?? Math.min(startMs + 12_000, durationMs) };
  if (range.startMs >= range.endMs || range.endMs > durationMs) {
    throw Object.assign(new Error("选段必须在歌曲时长内，结束时间须晚于开始时间"), { status: 400 });
  }
  return {
    audioPath, lrcPath: effectiveLrcPath, durationMs, range,
    rangeSource: input.range ? "custom" : "suggested",
    lyricsStatus: lyrics ? "timed" : "missing",
    offsetMs: lyrics?.offsetMs ?? 0, cues: lyrics?.cues ?? [],
  };
}

export async function analyze(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, ...input } = analyzeSchema.parse(req.body);
  const result = await analyzeSong(await resolveWorkspace(req, directory), input);
  res.set("Cache-Control", "no-store").json(success(result));
}

// 字幕画风从 StylePack 注册表派生，换包即换风格，渲染代码不再写死。
const styleIds = storyStyleIds as LyricStyle[];
const previewSchema = analyzeSchema.extend({
  range: analyzeSchema.shape.range.unwrap(),
  style: z.enum(styleIds),
  // 省略时由服务端按每句歌词规划表现方式，避免整片用同一种版式。
  treatment: z.number().int().min(0).max(3).optional(),
  storyPlan: lyricStoryPlanSchema.optional(),
  storyRange: timeRange.optional(),
});
export const previewFields = previewSchema.shape;
export const previewSongSchema = previewSchema.omit({ directory: true });
const proposeSchema = analyzeSchema.extend({
  range: analyzeSchema.shape.range.unwrap(),
  style: z.enum(styleIds).optional(),
  round: z.number().int().min(0).max(1_000_000).default(0),
  story: z.boolean().optional(),
  prior: z.array(lyricStoryPriorSchema).max(12).optional(),
});
export const proposeFields = proposeSchema.shape;

export const proposeSongSchema = proposeSchema.omit({ directory: true });

export async function proposeSong(workspace: string, input: z.infer<typeof proposeSongSchema>, signal?: AbortSignal, transport?: AgentTextTransport) {
  const analysis = await analyzeSong(workspace, input, signal);
  const { range } = analysis;
  if (input.story) {
    const cues = analysis.cues.filter(cue => cue.startMs < range.endMs && cue.endMs > range.startMs);
    if (!cues.length) throw Object.assign(new Error("当前选段没有歌词，请补充歌词或调整选段"), { status: 422 });
    const deadline = AbortSignal.timeout(150_000);
    // 每批取四种画风，按轮次轮换，换一批就会换画风。
    const offset = (input.round || Math.floor((input.prior?.length ?? 0) / 4)) % storyStyleIds.length;
    const styles = storyStyleIds.map((_, index) => storyStyleIds[(offset + index) % storyStyleIds.length]!).slice(0, 4);
    const stories = await directLyricStories(workspace, { cues, range, prior: input.prior ?? [] }, signal ? AbortSignal.any([signal, deadline]) : deadline, transport, styles);
    return { ...analysis, plans: stories.map(storyPlan => ({ id: crypto.randomUUID(), style: storyPlan.style,
      styleName: storyStyleLabel[storyPlan.style], name: storyPlan.name, description: storyPlan.description,
      storyPlan, storyRange: range })) };
  }
  const cue = analysis.cues.find(item => item.startMs < range.endMs && item.endMs > range.startMs);
  const example = cue ? { startMs: Math.max(cue.startMs, range.startMs), endMs: Math.min(cue.endMs, range.endMs), text: cue.text } : range;
  // 只出第一轮四个风格样品：表现方式由 render 按每句歌词轮换，不再有第二轮比选。
  // 传 style 时仍返回该风格的四档，供 Agent 或旧调用方兼容使用。
  const styles = captionStyles();
  const chosenStyle = input.style as string | undefined;
  const legacyStyles = Object.keys(styles);
  const chosen = chosenStyle ? styles[chosenStyle] : undefined;
  const plans = chosen
    ? chosen.treatments.map((description: string, treatment: number) => ({
        id: `${chosenStyle}-${treatment}`, style: chosenStyle, styleName: chosen.name,
        name: chosen.name, treatment, description, example,
      }))
    : legacyStyles.map(style => {
        const direction = styles[style];
        const treatment = input.round % direction.treatments.length;
        return { id: `${style}-${treatment}`, style, styleName: direction.name, name: direction.name, treatment,
          description: direction.treatments[treatment], example };
      });
  return { ...analysis, plans };
}

// 歌词搜索：按歌名/歌手查 lrclib 的公开接口，返回带时间码的候选。
// ACT: 只返回元数据与时间码，不写盘；用户选中的版本另走 uploadLrc 保存。
const lyricSearchSchema = z.strictObject({
  directory: z.string().min(1).max(4096),
  query: z.string().trim().min(1).max(200),
  durationMs: z.number().int().positive().optional(),
});
export const lyricSearchFields = lyricSearchSchema.shape;

type LrclibRow = { id: number; trackName?: string; artistName?: string; albumName?: string; duration?: number; instrumental?: boolean; syncedLyrics?: string | null; plainLyrics?: string | null };

export async function searchLyrics(req: Request, res: Response) {
  assertAppRequest(req);
  const { query, durationMs } = lyricSearchSchema.parse(req.body);
  const url = new URL("https://lrclib.net/api/search");
  url.searchParams.set("q", query);
  const response = await fetch(url, { headers: { "User-Agent": "Lumo/1.0 (lyric MV)" }, signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw Object.assign(new Error("歌词服务暂时不可用，请稍后重试"), { status: 502 });
  const rows = (await response.json()) as LrclibRow[];
  if (!Array.isArray(rows)) throw Object.assign(new Error("歌词服务返回了无效数据"), { status: 502 });
  // 有时长时优先接近的版本，避免时间轴和用户这首歌对不上。
  const candidates = rows
    .filter(row => typeof row.syncedLyrics === "string" && row.syncedLyrics.trim())
    .map(row => ({
      id: String(row.id), title: row.trackName ?? "", artist: row.artistName ?? "", album: row.albumName ?? "",
      durationMs: Math.round((row.duration ?? 0) * 1000), instrumental: row.instrumental === true,
      syncedLyrics: row.syncedLyrics!.trim(),
      durationDelta: durationMs && row.duration ? Math.abs(row.duration * 1000 - durationMs) : undefined,
    }))
    .sort((a, b) => (a.durationDelta ?? Number.MAX_SAFE_INTEGER) - (b.durationDelta ?? Number.MAX_SAFE_INTEGER))
    .slice(0, 8);
  res.set("Cache-Control", "no-store").json(success({ query, candidates }));
}

// 故事生成可能超过浏览器的 60 秒请求上限，改成先领任务再轮询结果。
type RenderJob = { status: "running" | "done" | "error"; expiringAt: number; result?: unknown; message?: string };
const proposeJobs = new Map<string, RenderJob>();
const previewJobs = new Map<string, RenderJob>();
const proposeJobTtl = 10 * 60_000;

function sweepProposeJobs() {
  const now = Date.now();
  for (const jobs of [proposeJobs, previewJobs]) for (const [id, job] of jobs) if (job.expiringAt <= now) jobs.delete(id);
}

function startRenderJob(jobs: Map<string, RenderJob>, run: (signal: AbortSignal) => Promise<unknown>, timeoutMs: number) {
  const jobId = crypto.randomUUID();
  const job: RenderJob = { status: "running", expiringAt: Date.now() + proposeJobTtl };
  jobs.set(jobId, job);
  void run(AbortSignal.timeout(timeoutMs)).then(result => {
    Object.assign(job, { status: "done", result });
  }).catch((cause: unknown) => {
    Object.assign(job, { status: "error", message: cause instanceof Error ? cause.message : "生成失败" });
  }).finally(() => { job.expiringAt = Date.now() + proposeJobTtl; });
  return jobId;
}

// 预览/样片渲染同样可能超过浏览器单请求上限，走「领任务→轮询」。
export const previewStartFields = { directory: directoryField, input: previewSongSchema };
const previewStartSchema = z.strictObject(previewStartFields);

export async function previewStart(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, input } = previewStartSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  sweepProposeJobs();
  const jobId = startRenderJob(previewJobs, signal => renderSongPreview(workspace, input, signal), 300_000);
  res.set("Cache-Control", "no-store").json(success({ jobId, status: "running" }));
}

const previewResultSchema = z.strictObject({ directory: directoryField, jobId: z.uuid() });
export const previewResultFields = previewResultSchema.shape;

export function previewResult(req: Request, res: Response) {
  assertAppRequest(req);
  const { jobId } = previewResultSchema.parse(req.body);
  sweepProposeJobs();
  const job = previewJobs.get(jobId);
  if (!job) throw Object.assign(new Error("渲染任务已过期，请重新生成"), { status: 404 });
  res.set("Cache-Control", "no-store").json(success({ status: job.status, result: job.result, message: job.message }));
}

export const proposeStartFields = {
  directory: directoryField,
  input: proposeSongSchema,
};
const proposeStartSchema = z.strictObject(proposeStartFields);

export async function proposeStart(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, input } = proposeStartSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  sweepProposeJobs();
  const jobId = crypto.randomUUID();
  const job: RenderJob = { status: "running", expiringAt: Date.now() + proposeJobTtl };
  proposeJobs.set(jobId, job);
  const transport = res.locals.agentTextTransport;
  // 独立 AbortController：请求返回后任务继续跑，直到完成或超时。
  const signal = AbortSignal.timeout(150_000);
  void proposeSong(workspace, input, signal, transport).then(result => {
    Object.assign(job, { status: "done", result });
  }).catch((cause: unknown) => {
    Object.assign(job, { status: "error", message: cause instanceof Error ? cause.message : "故事生成失败" });
  }).finally(() => { job.expiringAt = Date.now() + proposeJobTtl; });
  res.set("Cache-Control", "no-store").json(success({ jobId, status: job.status }));
}

const proposeResultSchema = z.strictObject({ directory: directoryField, jobId: z.uuid() });
export const proposeResultFields = proposeResultSchema.shape;

export function proposeResult(req: Request, res: Response) {
  assertAppRequest(req);
  const { jobId } = proposeResultSchema.parse(req.body);
  sweepProposeJobs();
  const job = proposeJobs.get(jobId);
  if (!job) throw Object.assign(new Error("生成任务已过期，请重新生成"), { status: 404 });
  res.set("Cache-Control", "no-store").json(success({ status: job.status, result: job.result, message: job.message }));
}
