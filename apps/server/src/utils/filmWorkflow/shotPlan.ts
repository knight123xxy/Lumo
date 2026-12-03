import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import type { Shot, ShotRender, WorkflowDocument } from "./model";
import { frameAt, renderFrameRate, renderPlanSchema, type RenderPlan } from "./renderPlan";

const execute = promisify(execFile);

export async function probeAudioFrames(ffprobe: string, path: string, signal: AbortSignal) {
  try {
    const { stdout } = await execute(ffprobe, [
      "-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0",
      "-show_entries", "stream=duration:format=duration", "-of", "json", path,
    ], { signal, windowsHide: true, timeout: 15_000 });
    const result = JSON.parse(stdout) as { streams?: { duration?: string }[]; format?: { duration?: string } };
    const stream = result.streams?.[0];
    const seconds = Number(stream?.duration === "N/A" || !stream?.duration ? result.format?.duration : stream.duration);
    if (stream && Number.isFinite(seconds) && seconds > 0) {
      // ACT: 亚帧音频仍保留一帧用于入轨，合成时按实际音频长度播放。
      return Math.max(1, Math.floor(seconds * renderFrameRate + 1e-9));
    }
  } catch (error) {
    signal.throwIfAborted();
    throw Object.assign(new Error("无法读取音频素材时长", { cause: error }), { status: 422 });
  }
  throw Object.assign(new Error("无法读取音频素材时长"), { status: 422 });
}

export function shotDependencies(document: WorkflowDocument, shot: Shot) {
  const lines = shot.lineIds.map(id => document.script.find(line => line.id === id));
  const factIds = new Set(lines.flatMap(line => line?.factIds ?? []));
  const facts = document.facts.filter(fact => factIds.has(fact.id)).sort((a, b) => a.id.localeCompare(b.id));
  return { lines, facts };
}

export function shotRevision(document: WorkflowDocument, shot: Shot) {
  return createHash("sha256").update(JSON.stringify([
    document.plan?.ratio, document.style, shot, shotDependencies(document, shot),
    ...(shot.sceneSpec?.cues.some(cue => cue.snapTo) && document.plan?.bpm !== undefined ? [document.plan.bpm] : []),
  ])).digest("hex");
}

export function buildShotPlan(document: WorkflowDocument, versionId: string, entries: {
  shot: Shot; render?: ShotRender; narrationPath?: string;
}[], packed = false): RenderPlan | undefined {
  if (!document.plan || !entries.length) return;
  const video: RenderPlan["video"] = [];
  const subtitles: RenderPlan["subtitles"] = [];
  const audio: RenderPlan["audio"] = [];
  let cursor = 0;
  for (const { shot, render, narrationPath } of entries) {
    const start = packed ? cursor : shot.startMs;
    const end = start + shot.endMs - shot.startMs;
    cursor = end;
    const fromFrame = frameAt(start);
    const toFrame = frameAt(end);
    if (fromFrame >= toFrame) continue;
    const sceneId = shot.id;
    const sceneRevision = shotRevision(document, shot);
    video.push({ sceneId, sceneRevision, fromFrame, toFrame, status: render?.status ?? "pending",
      asset: render?.status === "ready" && render.output ? { path: render.output, sourceInFrame: 0 } : undefined });
    if (shot.text) subtitles.push({ sceneId, fromFrame, toFrame, text: shot.text, presentation: "burnedIn" });
    if (narrationPath) audio.push({ sceneId, fromFrame, toFrame, path: narrationPath, role: "narration", sourceInMs: 0 });
    const effectFrame = frameAt(start + (shot.sound?.atMs ?? 0));
    if (shot.sound?.path && effectFrame < toFrame) {
      audio.push({ sceneId, fromFrame: effectFrame, toFrame, path: shot.sound.path, role: "effect", sourceInMs: 0 });
    }
  }
  const portrait = document.plan.ratio === "9:16";
  return renderPlanSchema.parse({ schemaVersion: 1, versionId, source: "filmWorkflow", fps: renderFrameRate,
    width: portrait ? 1080 : 1920, height: portrait ? 1920 : 1080,
    tempoMap: document.plan.bpm === undefined ? undefined : [{ fromMs: 0, bpm: document.plan.bpm }],
    durationFrames: frameAt(packed ? cursor : Math.max(document.plan.durationMs, ...entries.map(({ shot }) => shot.endMs))),
    video, subtitles, audio, output: { container: "mp4", videoCodec: "h264", audioCodec: "aac" } });
}
