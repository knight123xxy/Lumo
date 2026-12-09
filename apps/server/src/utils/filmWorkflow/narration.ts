import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile, rename, stat, writeAtomic } from "@lumo/file";
import { z } from "zod";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { generateMedia } from "@/utils/media/generation";
import { resolveWorkspacePath } from "@/utils/workspace/files";

const execute = promisify(execFile);
const narrationFolder = "filmWorkflow/narration";
const lineTimeoutMs = 30_000;
const extraAttempts = 2;

export const voiceScriptLine = z.strictObject({
  id: z.string().min(1).max(64), text: z.string().trim().min(1).max(2000),
  // ACT: 单句可覆盖音色与语速，并可声明所属角色；调用方按「单句 > 角色 > 项目 > 全局」解析后填入。
  voice: z.string().trim().min(1).max(256).optional(), speed: z.number().finite().min(0.4).max(2.5).optional(),
  roleId: z.string().trim().min(1).max(64).optional(),
});
export const voiceScriptInput = z.strictObject({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  voice: z.string().trim().min(1).max(256).optional(),
  speed: z.number().finite().min(0.4).max(2.5).optional(),
  lines: z.array(voiceScriptLine).min(1).max(200),
});
export type VoiceScriptInput = z.infer<typeof voiceScriptInput>;
export type VoiceScriptLineResult = {
  lineId: string; path?: string; durationMs?: number; cached: boolean; attempts: number; error?: string;
};

// ACT: 上游超时要给用户可读原因，不直接透出 AbortSignal 的英文原文。
function lineFailure(cause: unknown) {
  const message = cause instanceof Error ? cause.message : String(cause);
  const name = cause instanceof Error ? cause.name : "";
  if (name === "TimeoutError" || /timed out|aborted/i.test(message)) return `单句合成超过 ${lineTimeoutMs / 1000} 秒上限`;
  return message;
}

async function probeAudioMs(ffprobe: string, path: string, signal: AbortSignal) {
  const { stdout } = await execute(ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0",
    "-show_entries", "stream=duration:format=duration", "-of", "json", path], { signal, windowsHide: true, timeout: 15_000 });
  const parsed = JSON.parse(stdout) as { streams?: { duration?: string }[]; format?: { duration?: string } };
  const stream = parsed.streams?.[0];
  const seconds = Number(!stream?.duration || stream.duration === "N/A" ? parsed.format?.duration : stream.duration);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("无法读取配音时长");
  return Math.round(seconds * 1000);
}

// ACT: 缓存键覆盖文本、音色、语速、模型与供应商；命中即返回，不重复请求也不重复计费。
function lineVoice(input: VoiceScriptInput, line: { voice?: string }) {
  return line.voice ?? input.voice ?? "male-qn-jingying";
}

function lineSpeed(input: VoiceScriptInput, line: { speed?: number }) {
  return line.speed ?? input.speed ?? 1;
}

function cacheKey(input: VoiceScriptInput, line: { text: string; voice?: string; speed?: number }) {
  return createHash("sha256").update(JSON.stringify([input.providerId, input.modelId, lineVoice(input, line), lineSpeed(input, line), line.text])).digest("hex");
}

/**
 * 把一段配音裁到目标时长（用于「配音超镜头时长」）。
 * ACT: 只裁不拉伸——拉长会改变语速和语气；末尾做 0.15 秒淡出，避免硬切爆音。
 */
export async function trimNarrationTo(workspace: string, relativePath: string, targetMs: number, signal: AbortSignal) {
  const { ffmpeg, ffprobe } = await prepareWorkspaceFfmpeg(signal);
  const source = await resolveWorkspacePath(workspace, relativePath);
  const measured = await probeAudioMs(ffprobe, source.path, signal);
  if (measured <= targetMs + 30) return { path: relativePath, durationMs: measured, trimmed: false as const, sourceMs: measured };
  const seconds = Math.max(0.2, targetMs / 1000);
  const fadeStart = Math.max(0, seconds - 0.15);
  const output = await resolveWorkspacePath(workspace, relativePath.replace(/\.mp3$/i, "-fit.mp3"), true);
  await execute(ffmpeg, ["-y", "-v", "error", "-i", source.path, "-t", seconds.toFixed(3),
    "-af", "afade=t=out:st=" + fadeStart.toFixed(3) + ":d=0.15",
    "-c:a", "libmp3lame", "-b:a", "128k", output.path], { signal, windowsHide: true, timeout: 120_000 });
  const durationMs = await probeAudioMs(ffprobe, output.path, signal);
  return { path: relativePath.replace(/\.mp3$/i, "-fit.mp3"), durationMs, trimmed: true as const, sourceMs: measured };
}

/** 按句合成配音：改一句只重合成该句，单句 30 秒超时，失败重试 2 次且只标记该句。 */
export async function synthesizeVoiceScript(workspace: string, raw: unknown, signal: AbortSignal): Promise<VoiceScriptLineResult[]> {
  const input = voiceScriptInput.parse(raw);
  const { ffprobe } = await prepareWorkspaceFfmpeg(signal);
  const folder = await resolveWorkspacePath(workspace, narrationFolder, true);
  await mkdir(folder.path, { recursive: true });
  const results: VoiceScriptLineResult[] = [];
  for (const line of input.lines) {
    signal.throwIfAborted();
    const key = cacheKey(input, line);
    const voice = lineVoice(input, line), speed = lineSpeed(input, line);
    const audioPath = `${narrationFolder}/voice-${key}.mp3`;
    const metaPath = `${narrationFolder}/voice-${key}.json`;
    const audio = await resolveWorkspacePath(workspace, audioPath);
    const info = await stat(audio.path).catch(() => null);
    if (info?.isFile() && info.size > 0) {
      const durationMs = await readFile((await resolveWorkspacePath(workspace, metaPath)).path, "utf8")
        .then(text => (JSON.parse(text) as { durationMs?: number }).durationMs)
        .catch(() => undefined);
      // 缓存音频存在即复用；缺元数据时现场探测一次，损坏则走重合成。
      const measured = durationMs ?? await probeAudioMs(ffprobe, audio.path, signal).catch(() => undefined);
      if (measured) {
        results.push({ lineId: line.id, path: audioPath, durationMs: measured, cached: true, attempts: 0 });
        continue;
      }
    }
    let failure: string | undefined;
    let done: { durationMs: number } | undefined;
    let attempts = 0;
    for (; attempts <= extraAttempts; attempts++) {
      signal.throwIfAborted();
      try {
        // ACT: 单句 30 秒上限按 310 规格；与外部取消合并，任一触发即中止本次尝试。
        const lineSignal = AbortSignal.any([signal, AbortSignal.timeout(lineTimeoutMs)]);
        const [media] = await generateMedia(workspace, "audio", {
          providerId: input.providerId, modelId: input.modelId, prompt: line.text, voice, speed,
          outputDirectory: narrationFolder,
        }, lineSignal);
        if (!media?.path) throw new Error("配音没有返回音频文件");
        // 生成接口每次写新文件，这里换成按句固定的缓存名，命中后不再重复合成。
        await rename((await resolveWorkspacePath(workspace, media.path)).path, audio.path);
        done = { durationMs: await probeAudioMs(ffprobe, audio.path, signal) };
        await writeAtomic((await resolveWorkspacePath(workspace, metaPath)).path,
          JSON.stringify({ durationMs: done.durationMs, voice, speed, modelId: input.modelId }));
        break;
      } catch (cause) {
        signal.throwIfAborted();
        failure = lineFailure(cause);
      }
    }
    results.push(done
      ? { lineId: line.id, path: audioPath, durationMs: done.durationMs, cached: false, attempts: attempts + 1 }
      : { lineId: line.id, cached: false, attempts, error: (failure ?? "配音未完成").slice(0, 300) });
  }
  return results;
}
// ACT: 试听样本用固定短句，确保各音色可比；与正式配音分开缓存，避免互相污染。
const previewText = "你好，这是这个音色的试听。";
const previewFolder = "filmWorkflow/voicePreview";

export type VoicePreviewResult = { voice: string; path?: string; durationMs?: number; cached: boolean; error?: string };

/** 为多个音色生成固定试听样本并缓存；单个音色失败只标记该音色，界面仍可选择。 */
export async function previewVoices(workspace: string, raw: unknown, signal: AbortSignal): Promise<VoicePreviewResult[]> {
  const input = z.strictObject({
    providerId: z.string().trim().min(1).max(120),
    modelId: z.string().trim().min(1).max(200),
    speed: z.number().finite().min(0.4).max(2.5).optional(),
    voices: z.array(z.string().trim().min(1).max(256)).min(1).max(32),
  }).parse(raw);
  const { ffprobe } = await prepareWorkspaceFfmpeg(signal);
  const folder = await resolveWorkspacePath(workspace, previewFolder, true);
  await mkdir(folder.path, { recursive: true });
  const results: VoicePreviewResult[] = [];
  for (const voice of input.voices) {
    signal.throwIfAborted();
    const key = createHash("sha256").update(JSON.stringify([input.providerId, input.modelId, voice, input.speed ?? 1, previewText])).digest("hex");
    const audioPath = `${previewFolder}/preview-${key}.mp3`;
    const audio = await resolveWorkspacePath(workspace, audioPath);
    const info = await stat(audio.path).catch(() => null);
    if (info?.isFile() && info.size > 0) {
      const durationMs = await probeAudioMs(ffprobe, audio.path, signal).catch(() => undefined);
      if (durationMs) { results.push({ voice, path: audioPath, durationMs, cached: true }); continue; }
    }
    try {
      const [media] = await generateMedia(workspace, "audio", {
        providerId: input.providerId, modelId: input.modelId, prompt: previewText, voice,
        ...(input.speed === undefined ? {} : { speed: input.speed }), outputDirectory: previewFolder,
      }, AbortSignal.any([signal, AbortSignal.timeout(lineTimeoutMs)]));
      if (!media?.path) throw new Error("试听没有返回音频文件");
      await rename((await resolveWorkspacePath(workspace, media.path)).path, audio.path);
      results.push({ voice, path: audioPath, durationMs: await probeAudioMs(ffprobe, audio.path, signal), cached: false });
    } catch (cause) {
      signal.throwIfAborted();
      results.push({ voice, cached: false, error: (cause instanceof Error ? cause.message : String(cause)).slice(0, 300) });
    }
  }
  return results;
}

/** 提交前的用量报价：命中缓存的句子不重复计费，按需支付字符数返回。 */
export async function quoteVoiceScript(workspace: string, raw: unknown): Promise<{
  lines: { lineId: string; cached: boolean; billable: boolean; chars: number }[];
  totalLines: number; cachedLines: number; billableLines: number; billableChars: number;
}> {
  const input = voiceScriptInput.parse(raw);
  const lines: { lineId: string; cached: boolean; billable: boolean; chars: number }[] = [];
  // ACT: 首次报价时缓存目录尚不存在，按未命中处理而不是报错。
  const folder = await resolveWorkspacePath(workspace, narrationFolder, true);
  const hasCache = Boolean((await stat(folder.path).catch(() => null))?.isDirectory());
  for (const line of input.lines) {
    const key = cacheKey(input, line);
    const info = hasCache ? await stat((await resolveWorkspacePath(workspace, `${narrationFolder}/voice-${key}.mp3`)).path).catch(() => null) : null;
    const cached = Boolean(info?.isFile() && info.size > 0);
    lines.push({ lineId: line.id, cached, billable: !cached, chars: line.text.length });
  }
  const billable = lines.filter(line => line.billable);
  return { lines, totalLines: lines.length, cachedLines: lines.length - billable.length,
    billableLines: billable.length, billableChars: billable.reduce((sum, line) => sum + line.chars, 0) };
}
