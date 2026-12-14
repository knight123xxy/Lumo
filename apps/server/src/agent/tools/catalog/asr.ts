import { mkdir, readFile, realpath, writeAtomic } from "@lumo/file";
import { tmpdir } from "node:os";
import { basename, dirname, extname, resolve } from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { bundledWhisperCli } from "@/utils/asr/paths";
import { activeResource, listResourceStates } from "@/utils/resources/registry";
import { findResource } from "@/utils/resources/manifest";
import type { ToolModule } from "../types";

// ACT(task-90 D3)：真 ASR（whisper.cpp）。模型走外部资源按需下载，二进制随包内置；
// 产出逐字 JSON + SRT 到 assets/transcripts/，可直接喂剪辑台字幕轨。

type WhisperToken = { text: string; start: number; end: number; p: number };
type WhisperSegment = { start: number; end: number; text: string; tokens: WhisperToken[] };
type WhisperJson = { language: string; duration: number; segments: WhisperSegment[] };

const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;

function isCjk(value: string) {
  return CJK.test(value);
}

function buildWords(json: WhisperJson) {
  const words: { start: number; end: number; text: string; confidence: number }[] = [];
  for (const segment of json.segments) {
    let current: { start: number; end: number; text: string; confidence: number } | undefined;
    const flush = () => { if (current?.text.trim()) words.push(current); current = undefined; };
    for (const token of segment.tokens) {
      const raw = token.text;
      if (!raw.trim()) { flush(); continue; }
      const startsNewWord = !current || raw.startsWith(" ") || isCjk(raw[0] ?? "") || isCjk(current.text.slice(-1));
      if (startsNewWord) { flush(); current = { start: token.start, end: token.end, text: raw.trim(), confidence: token.p }; }
      else if (current) { current.text += raw; current.end = token.end; current.confidence = Math.min(current.confidence, token.p); }
    }
    flush();
  }
  return words;
}

function srtTime(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000); const m = Math.floor(ms % 3_600_000 / 60_000); const s = Math.floor(ms % 60_000 / 1000); const r = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(r).padStart(3, "0")}`;
}

function toSrt(segments: WhisperSegment[]) {
  return segments.map((segment, index) => `${index + 1}\n${srtTime(segment.start)} --> ${srtTime(segment.end)}\n${segment.text.trim()}\n`).join("\n");
}

async function convertToWav(input: string, output: string, signal?: AbortSignal) {
  const tools = await prepareWorkspaceFfmpeg(signal);
  const child = Bun.spawn([tools.ffmpeg, "-v", "error", "-y", "-i", input, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", output], {
    stdout: "ignore", stderr: "pipe", signal,
  });
  const code = await child.exited;
  if (code !== 0) {
    const stderr = await new Response(child.stderr).text().catch(() => "");
    throw new Error(`音频转码失败（ffmpeg 退出码 ${code}）${stderr ? `：${stderr.slice(0, 300)}` : ""}`);
  }
}

export const toolModule: ToolModule = {
  id: "asr",
  label: "语音转写（ASR）",
  create({ cwd }) {
    const input = z.strictObject({
      path: z.string().trim().min(1).max(1024).describe("项目内音频/视频相对路径（如 assets/voice.mp3）"),
      language: z.string().trim().max(16).optional().describe("语言 code（zh/en/ja…）；省略自动识别"),
      model: z.enum(["small", "tiny"]).optional().describe("转写质量档：small 默认（更准），tiny 更快"),
    });
    const tools: ToolDefinition[] = [{
      name: "transcribeAudioToWords", label: "语音转写（逐字时间轴）",
      description: "把项目内的音频/视频转成逐字时间轴：产出 assets/transcripts/<文件名>.json（每个词/字的 start/end）与同名 .srt，可直接用于剪辑台字幕轨。"
        + "需要先下载语音模型（外部资源，首次会提示）；视频会先抽音轨。中文按字给时间戳，英文按词。",
      parameters: z.toJSONSchema(input), executionMode: "sequential",
      async execute(_id, rawInput, signal) {
        const { path: relativePath, language, model = "small" } = input.parse(rawInput);
        // /tmp 在 macOS 是符号链接，先 realpath 再校验，否则「只能操作当前工作区内的文件」。
        const workspaceRoot = await realpath(cwd);
        const mediaPath = (await resolveWorkspacePath(workspaceRoot, relativePath)).path;
        const modelId = model === "tiny" ? "asr-whisper-model-tiny" : "asr-whisper-model-small-q5_1";
        const manifest = findResource(modelId);
        const installed = await activeResource(modelId);
        if (!installed || !manifest) {
          const state = (await listResourceStates()).find(item => item.id === modelId);
          const payload = {
            status: "resource_missing" as const,
            resources: [{
              id: modelId, name: state?.name ?? manifest?.name ?? modelId, size: state?.size ?? manifest?.size ?? 0,
              license: state?.license ?? manifest?.license ?? "", sourceHost: state?.sourceHost ?? "", optional: false,
            }],
            hint: "需要先下载语音模型：界面会弹确认框（显示大小/来源/许可），确认后自动下载并继续。模型只需下载一次。",
          };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        // 优先级：env → 随包内置 → 按需下载安装的 asr-whisper-cli 资源
        const cli = bundledWhisperCli() ?? (await activeResource("asr-whisper-cli"))?.payloadPath;
        if (!cli) {
          const cliManifest = findResource("asr-whisper-cli");
          if (cliManifest) {
            const payload = {
              status: "resource_missing" as const,
              resources: [{ id: cliManifest.id, name: cliManifest.name, size: cliManifest.size, license: cliManifest.license, sourceHost: "", optional: true }],
              hint: "当前平台没有随包的内置 whisper-cli，需要下载转写引擎后重试。",
            };
            return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
          }
          const payload = { status: "unsupported" as const, reason: "本机缺少 whisper-cli（当前平台尚未提供 ASR 二进制），请升级到包含该平台二进制的版本。" };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }

        const stamp = crypto.randomUUID();
        const wav = resolve(tmpdir(), `lumo-asr-${stamp}.wav`);
        const jsonPath = resolve(tmpdir(), `lumo-asr-${stamp}.json`);
        try {
          await convertToWav(mediaPath, wav, signal);
          const child = Bun.spawn([cli, installed.payloadPath, wav, jsonPath, language ?? "auto"], {
            stdout: "ignore", stderr: "pipe", signal,
          });
          const exitCode = await child.exited;
          if (exitCode !== 0) {
            const stderr = await new Response(child.stderr).text().catch(() => "");
            throw new Error(`whisper-cli 退出码 ${exitCode}${stderr ? `：${stderr.slice(0, 300)}` : ""}`);
          }
          const parsed = JSON.parse(await readFile(jsonPath, "utf8")) as WhisperJson;
          const words = buildWords(parsed);
          const stem = basename(relativePath, extname(relativePath));
          const transcript = `assets/transcripts/${stem}.json`;
          const subtitle = `assets/transcripts/${stem}.srt`;
          const payloadJson = {
            source: relativePath, model: modelId, language: parsed.language, duration: parsed.duration,
            createdAt: new Date().toISOString(), words, segments: parsed.segments.map(segment => ({ start: segment.start, end: segment.end, text: segment.text })),
            text: parsed.segments.map(segment => segment.text).join(""),
          };
          const target = await resolveWorkspacePath(workspaceRoot, transcript, true);
          await mkdir(dirname(target.path), { recursive: true, mode: 0o700 });
          await writeAtomic(target.path, JSON.stringify(payloadJson, null, 2));
          const srtTarget = await resolveWorkspacePath(workspaceRoot, subtitle, true);
          await writeAtomic(srtTarget.path, toSrt(parsed.segments));
          const payload = {
            status: "ok" as const, jsonPath: transcript, srtPath: subtitle, language: parsed.language,
            duration: parsed.duration, wordCount: words.length, text: payloadJson.text,
            hint: "逐字时间轴在 JSON 的 words[] 里；SRT 可直接导入剪辑台字幕。",
          };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        } finally {
          const { rm } = await import("@lumo/file");
          await rm(wav, { force: true }).catch(() => undefined);
          await rm(jsonPath, { force: true }).catch(() => undefined);
        }
      },
    }];
    return tools;
  },
};
