import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, rm, stat } from "@lumo/file";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { z } from "zod";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { withChrome, type ChromePage } from "@/utils/showcase/chrome";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { cueMs } from "./components";
import { frameAt, type RenderPlan } from "./renderPlan";
import { buildShotMarkup } from "./render";
import { shotRevision } from "./shotPlan";
import type { Shot, WorkflowDocument } from "./model";
import { reviewJudgement, type ReviewJudgementOptions } from "./reviewJudgement";

const execute = promisify(execFile);
export const reviewCodes = ["numberMismatch", "subtitleSafeArea", "unreadableText", "emptyFrame", "avDrift", "missingGlyph"] as const;
const checkCode = z.enum(reviewCodes);
const checkStatus = z.enum(["passed", "finding", "unverified", "error"]);
const frameNumber = z.int().nonnegative();
const reviewText = z.string().min(1).max(2000);
export const reviewFinding = z.strictObject({
  code: z.string().min(1).max(80),
  kind: z.enum(["auto", "judgement"]),
  frames: z.tuple([frameNumber, z.int().positive()]).refine(([from, to]) => to > from, "审片帧区间不能为空"),
  layerId: z.string().min(1).max(64).optional(),
  issue: reviewText,
  evidence: reviewText,
  suggestion: reviewText,
  owner: z.enum(["content", "visual", "user"]),
  invalidates: z.array(z.string().min(1).max(64)).max(40),
});
export type ReviewFinding = z.infer<typeof reviewFinding>;
const shotReview = z.strictObject({
  sceneId: z.string().min(1), fromFrame: frameNumber, toFrame: z.int().positive(),
  findings: z.array(reviewFinding),
  checks: z.array(z.strictObject({ code: checkCode, status: checkStatus, evidence: reviewText })).length(reviewCodes.length),
});
export type ShotReview = z.infer<typeof shotReview>;
export const stillnessReport = z.strictObject({
  status: z.enum(["通过", "未通过", "无法测量"]),
  ratio: z.number().finite(), longestSec: z.number().finite(),
  compHoldShare: z.number().finite(), compLongestSec: z.number().finite(),
  cuts: z.number().int().nonnegative(), registeredCuts: z.number().int().nonnegative(),
  readWindows: z.array(z.tuple([z.number().finite(), z.number().finite()])), reportPath: z.string().min(1).max(1024).optional(),
  reasons: z.array(z.string().min(1).max(500)).max(40),
});
export type StillnessReport = z.infer<typeof stillnessReport>;
// ACT: 312 的节奏与承接分先作为报告新增项（只读、不拦截出片），阈值按规格原样采纳。
// ACT: 325 §三 定级：cadence 为 advice（仅宣传片/MV），rest 与 continuity 为 diagnose。
// diagnose 项只报数不判通过/失败，status 一律 unverified，避免把诊断项当门禁。
export const rhythmReport = z.strictObject({
  cadence: z.strictObject({
    level: z.literal("advice"), status: z.enum(["passed", "finding", "unverified"]), cv: z.number().finite(), shotCount: z.int().nonnegative(),
    durationsSec: z.array(z.number().finite()).max(200), evidence: reviewText,
  }),
  rest: z.strictObject({
    level: z.literal("diagnose"), status: z.literal("unverified"), ratio: z.number().finite(), longestStillSec: z.number().finite(),
    sampleWidth: z.int().positive(), evidence: reviewText,
  }),
  boundaries: z.strictObject({
    level: z.literal("diagnose"), count: z.int().nonnegative(), shotCount: z.int().nonnegative(), needHumanReview: z.boolean(), evidence: reviewText,
  }),
});
export type RhythmReport = z.infer<typeof rhythmReport>;
// ACT: 322 §2.1 的 L0 可程序判项按同一份报告输出，作为报告新增项，旧归档仍可解析。
const l0Item = z.strictObject({ status: z.enum(["passed", "finding", "unverified"]), evidence: reviewText });
export const l0Report = z.strictObject({
  decode: l0Item, spec: l0Item, firstFrame: l0Item, loudness: l0Item, peak: l0Item, lightConsistency: l0Item,
});
export type L0Report = z.infer<typeof l0Report>;
// ACT: 题材档是额外一层，只描述本档专属检查的判定；L0 结论仍在 l0 字段，两不相混。
export const profileReport = z.strictObject({
  id: z.string().min(1).max(64), label: z.string().min(1).max(40), timelineBasis: z.enum(["narration", "beat", "speech", "visual"]),
  checks: z.array(z.strictObject({ id: z.string().min(1).max(64), label: z.string().min(1).max(120),
    kind: z.enum(["program", "human"]), status: z.enum(["passed", "finding", "unverified"]), evidence: reviewText })).max(10),
});
export type ProfileReport = z.infer<typeof profileReport>;
export const workflowReview = z.strictObject({
  versionId: z.string().min(1), output: z.string().min(1).max(1024),
  fps: z.int().positive(), durationFrames: z.int().positive(), checkedFrames: frameNumber,
  reviewedAt: z.string().datetime(), shots: z.array(shotReview),
  judgement: z.strictObject({
    status: z.enum(["notRequested", "completed", "unverified", "error"]), evidence: reviewText, modelId: z.string().min(1).max(128).optional(),
    raw: z.string().max(12_000).optional(),
  }),
  // ACT: 308 §11.2 构图门禁是整片指标，按可选字段加入，旧归档报告仍可解析。
  stillness: stillnessReport.optional(),
  rhythm: rhythmReport.optional(),
  l0: l0Report.optional(),
  profile: profileReport.optional(),
});
export type WorkflowReview = z.infer<typeof workflowReview>;

type ReviewDocument = Pick<WorkflowDocument, "plan" | "style" | "shots" | "script" | "facts">;
export type ReviewOptions = {
  document?: ReviewDocument;
  invalidates?: Readonly<Record<string, readonly string[]>>;
  judgement?: ReviewJudgementOptions;
  readWindows?: readonly (readonly [number, number])[];
  cuts?: readonly number[];
  profileId?: string;
};

type Check = ShotReview["checks"][number];
type CheckCode = Check["code"];
type FindingFields = Pick<ReviewFinding, "issue" | "evidence" | "suggestion"> & Partial<Pick<ReviewFinding, "frames" | "layerId" | "owner">>;
type Checks = { record: (code: CheckCode, status: Check["status"], evidence: string) => void; report: (code: CheckCode, fields: FindingFields) => void };
const unknown = (reason: string) => `未能验证：${reason}`;
const numberTokens = (text: string): string[] => text.normalize("NFKC").replaceAll("−", "-")
  .replace(/(?<=\d)[,，](?=\d{3}(?!\d))/g, "").match(/(?:(?<!\d)[+-])?\d+(?:\.\d+)?%?/g) ?? [];

function checkNumbers(shot: Shot, document: ReviewDocument, checks: Checks) {
  const lines = shot.lineIds.map(id => document.script.find(line => line.id === id));
  const ids = new Set(lines.flatMap(line => line?.factIds ?? []));
  const cards = document.facts.filter(card => ids.has(card.id));
  const layers = shot.sceneSpec
    ? shot.sceneSpec.layers.filter(layer => !layer.graphic && (layer.kind === "text" || layer.kind === "annotation")).map(layer => ({ text: layer.content, layerId: layer.id }))
    : [{ text: shot.text ?? shot.visual, layerId: undefined }, { text: shot.visual, layerId: undefined },
      ...(shot.recipe === "data-counter" ? [{ text: `${shot.data.value ?? ""} ${shot.data.label ?? ""}`, layerId: undefined }] : [])];
  const uses = [...new Map(layers.flatMap(({ text, layerId }) => numberTokens(text)
    .map(token => [JSON.stringify([token, layerId]), { token, layerId }] as const))).values()];
  if (!uses.length) return checks.record("numberMismatch", "unverified", unknown("当前镜头的可识别文字没有阿拉伯精确数字。"));
  const used = new Set<string>();
  for (const { token, layerId } of uses) {
    const candidates = cards.flatMap(card => card.numbers.filter(number => numberTokens(`${number.value}${number.unit === "%" ? "%" : ""}`).includes(token))
      .map(number => ({ id: card.id, status: number.status })));
    if (candidates.some(number => number.status === "verified" || number.status === "attributed" || number.status === "disputed")) {
      candidates.forEach(number => used.add(number.id));
      continue;
    }
    if (lines.some(line => !line) || cards.length !== ids.size) continue;
    checks.report("numberMismatch", { layerId, owner: "content", issue: "画面精确数字缺少可用资料卡依据",
      evidence: candidates.length ? `画面数字 ${token} 只匹配待核实资料卡 ${candidates.map(number => number.id).join("、")}。` : `画面数字 ${token} 未匹配本镜引用的资料卡数字。`,
      suggestion: "由内容导演核对资料卡和画面文字，或改用定性表述。" });
  }
  if (lines.some(line => !line) || cards.length !== ids.size) {
    checks.record("numberMismatch", "unverified", unknown("来源版本缺少所引用的台词或资料卡。"));
  } else {
    checks.record("numberMismatch", "passed", `版本的画面文字中 ${uses.length} 处阿拉伯数字与引用资料卡 ${[...used].join("、")} 对照一致。仅检查数值文本。`);
  }
}

// ACT: 与旧版一样在解码画面上检查。逐帧记录亮度及帧序，均匀淡色画面不凭此认定为空。
async function videoStats(ffmpeg: string, path: string, plan: RenderPlan, signal: AbortSignal) {
  const { stdout } = await execute(ffmpeg, ["-v", "error", "-nostdin", "-xerror", "-protocol_whitelist", "file", "-i", path,
    "-map", "0:v:0", "-an", "-vf", "scale=160:90,format=yuv420p,signalstats,metadata=print:file=-",
    "-frames:v", String(plan.durationFrames + 1), "-f", "null", "-"], { signal, windowsHide: true, maxBuffer: 12 * 1024 * 1024, timeout: 120_000 });
  const frames = [...stdout.matchAll(/frame:\s*(\d+).*?pts_time:\s*([\d.eE+-]+)\s*\n([^]*?)(?=\nframe:|$)/g)];
  if (!frames.length || frames.some((match, index) => Number(match[1]) !== index || Math.abs(Number(match[2]) * plan.fps - index) > 0.05)) {
    throw new Error("解码帧时间戳不符合计划帧率");
  }
  return frames.map(match => {
    const values = new Map([...match[3].matchAll(/^lavfi\.signalstats\.(YMAX|YDIF|UDIF|VDIF)=([\d.eE+-]+)\r?$/gm)].map(value => [value[1], Number(value[2])]));
    if (values.size !== 4) throw new Error("视频未返回逐帧亮度或变化量");
    return { lumaMax: values.get("YMAX")!, change: Math.max(values.get("YDIF")!, values.get("UDIF")!, values.get("VDIF")!) };
  });
}

async function audioLevels(ffmpeg: string, ffprobe: string, path: string, plan: RenderPlan, signal: AbortSignal) {
  const { stdout } = await execute(ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-select_streams", "a:0",
    "-show_entries", "stream=index", "-of", "csv=p=0", path], { signal, windowsHide: true, timeout: 15_000 });
  if (!stdout.trim()) return [];
  const decoded = await execute(ffmpeg, ["-v", "error", "-nostdin", "-xerror", "-protocol_whitelist", "file", "-i", path,
    "-map", "0:a:0", "-vn", "-af", `aresample=48000:first_pts=0,asetnsamples=n=${48000 / plan.fps}:p=1,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-`,
    "-frames:a", String(plan.durationFrames + 1), "-f", "null", "-"], { signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: 120_000 });
  const levels = [...decoded.stdout.matchAll(/lavfi\.astats\.Overall\.RMS_level=(-inf|[-\d.]+)/g)].map(match => match[1] === "-inf" ? -Infinity : Number(match[1]));
  if (!levels.length) throw new Error("音轨未返回逐帧音量");
  return levels;
}

type VideoStats = Awaited<ReturnType<typeof videoStats>>;

function checkEmpty(from: number, to: number, video: VideoStats | undefined, checks: Checks) {
  if (!video) return checks.record("emptyFrame", "error", unknown("FFmpeg 未能读取逐帧亮度或帧时钟。"));
  for (let frame = from; frame < Math.min(to, video.length);) {
    if (video[frame].lumaMax > 24) { frame++; continue; }
    const start = frame++;
    while (frame < Math.min(to, video.length) && video[frame].lumaMax <= 24) frame++;
    checks.report("emptyFrame", { frames: [start, frame], issue: "检出近黑空帧候选",
      evidence: `缩放解码画面第 ${start}–${frame - 1} 帧的最大亮度均 ≤ 24（8 位 Y）。`, suggestion: "核对是有意留黑，还是图层内容、入场或衔接缺失。" });
  }
  if (video.length < to) checks.report("emptyFrame", { frames: [Math.max(from, video.length), to], issue: "成片缺少计划画面帧",
    evidence: `解码得到 ${video.length} 帧，计划要求画面覆盖到第 ${to - 1} 帧。`, suggestion: "重新渲染缺失区间并核对成片长度。" });
  checks.record("emptyFrame", "passed", `逐帧检查 ${to - from} 帧，未检出该亮度阈值下的近黑帧或缺帧。`);
}

function checkAv(plan: RenderPlan, clip: RenderPlan["video"][number], shot: Shot | undefined, video: VideoStats | undefined,
  levels: number[] | undefined, checks: Checks) {
  // ACT: 只对单个、可区分的 hit 音效做逐帧 RMS 起点测量，混音不能给音效独立证据。
  if (!shot?.sceneSpec) return checks.record("avDrift", "unverified", unknown("缺少来源版本的镜头事件。"));
  const hits = shot.sceneSpec.cues.filter(cue => cue.type === "hit");
  const effects = plan.audio.filter(track => track.role === "effect" && track.sceneId === clip.sceneId);
  if (hits.length !== 1 || effects.length !== 1) return checks.record("avDrift", "unverified", unknown("需要唯一对应的画面 hit 和音效。"));
  const hit = hits[0];
  const effect = effects[0];
  const expected = clip.fromFrame + frameAt(cueMs(hit, shot.startMs, plan.tempoMap?.[0].bpm));
  if (expected < clip.fromFrame || expected >= clip.toFrame) return checks.record("avDrift", "unverified", unknown("画面 hit 未落在该镜的成片区间。"));
  if (!levels) return checks.record("avDrift", "error", unknown("FFmpeg 未能读取成片音轨。"));
  const from = Math.max(clip.fromFrame, Math.min(expected, effect.fromFrame) - 3);
  const to = Math.min(clip.toFrame, Math.max(expected + 2, effect.toFrame));
  if (plan.audio.some(other => other !== effect && other.fromFrame < to && other.toFrame > from)) {
    return checks.record("avDrift", "unverified", unknown("窗口内有重叠音轨，混音无法归因到指定音效。"));
  }
  const onset = levels.findIndex((level, index) => index >= from && index < to && level >= -45);
  if (onset < 0 || (onset === from && from > 0 && levels[from - 1] >= -45)) {
    return checks.record("avDrift", "unverified", unknown(levels.length ? "找不到可归因的 −45 dBFS 音效起点。" : "成片没有音轨。"));
  }
  if (!video) return checks.record("avDrift", "error", unknown("未能读取成片中的实际画面变化。"));
  // ACT: 单独定位 hit 周围唯一的突变帧。连续动画或多次突变无法仅靠帧差归因。
  const start = Math.max(clip.fromFrame + 1, expected - 3);
  const end = Math.min(clip.toFrame, expected + 4);
  const window = video.slice(start, end);
  const peaks = window.flatMap(({ change }, index) => {
    const previous = window[index - 1]?.change ?? 0;
    const next = window[index + 1]?.change ?? 0;
    return change >= 0.5 && change >= 1.75 * Math.max(previous, next) ? [start + index] : [];
  });
  if (window.length !== end - start || peaks.length !== 1) {
    return checks.record("avDrift", "unverified", unknown(`计划画面 hit 在第 ${expected} 帧，音效起点为第 ${onset} 帧，邻近画面无法定位唯一突变。`));
  }
  const visual = peaks[0];
  const delta = onset - visual;
  const evidence = `计划 hit 第 ${expected} 帧附近唯一可测画面突变位于第 ${visual} 帧，隔离音效 RMS 首次 ≥ −45 dBFS 位于第 ${onset} 帧，相差 ${delta} 帧。`;
  if (Math.abs(delta) > 1) checks.report("avDrift", { frames: [Math.min(visual, onset), Math.max(visual, onset) + 1],
    issue: "音效起点与画面变化相差超过 1 帧", evidence, suggestion: "核对 hit 的绘制时间、音效前导静音与混音落点。" });
  else checks.record("avDrift", "passed", evidence);
}

type RenderedText = { layerId?: string; text: string; unsafe: boolean; contrast: number | null; missing: string[]; glyphLimited: boolean };
const textChecks = ["subtitleSafeArea", "unreadableText", "missingGlyph"] as const;

// 仅 Chrome 远端执行这些浏览器 API，局部声明避免改变服务端的 Bun 类型。
type TextRect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
type TextElement = { textContent: string | null; parentElement: TextElement | null; dataset: { layer?: string };
  closest(selector: string): TextElement | null; getBoundingClientRect(): TextRect };
declare const document: {
  createElement(tag: "canvas"): { width: number; height: number; getContext(type: "2d", options: { willReadFrequently: boolean }): {
    font: string; clearRect(x: number, y: number, width: number, height: number): void; fillText(value: string, x: number, y: number): void;
    getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray };
  } | null };
  createRange(): { selectNodeContents(node: TextElement): void; getClientRects(): ArrayLike<TextRect>; getBoundingClientRect(): TextRect };
  querySelectorAll(selector: string): Iterable<TextElement>;
};
declare const innerWidth: number, innerHeight: number;
declare function getComputedStyle(node: TextElement): Record<"opacity" | "filter" | "mixBlendMode" | "backgroundColor" | "backgroundImage"
  | "visibility" | "color" | "fontStyle" | "fontWeight" | "fontFamily", string>;

// 在渲染浏览器读取真实字形矩形和计算样式。对复杂上层叠加、底图和渐变不臆测对比度。
function readRenderedText(): RenderedText[] {
  function rgba(color: string) {
    return color.match(/[\d.]+/g)?.map(Number) ?? [];
  }
  function luminance(rgb: number[]) {
    return rgb.slice(0, 3).reduce((sum, value, index) => {
      const srgb = value / 255;
      return sum + [0.2126, 0.7152, 0.0722][index] * (srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4);
    }, 0);
  }
  const canvas = document.createElement("canvas");
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const glyphs = new Map<string, boolean>();
  function missingGlyph(char: string, font: string) {
    if (!ctx || !/^[\p{L}\p{N}\p{P}\p{S}]$/u.test(char)) return false;
    if (glyphs.has(font + char)) return glyphs.get(font + char)!;
    ctx.font = font;
    const pixels = (value: string) => {
      ctx.clearRect(0, 0, 48, 48);
      ctx.fillText(value, 2, 38);
      return ctx.getImageData(0, 0, 48, 48).data;
    };
    const actual = pixels(char);
    const sentinel = pixels("\u0378");
    const missing = char === "�" || !actual.some((value, index) => value !== sentinel[index]);
    glyphs.set(font + char, missing);
    return missing;
  }
  return Array.from(document.querySelectorAll(".layerText,.headline,.body,.kicker,.eyebrow,.big,.sub,.desc,.cap")).flatMap(node => {
    const style = getComputedStyle(node);
    const text = node.textContent?.trim() ?? "";
    if (!text || style.visibility !== "visible") return [];
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
    if (!rects.length) return [];
    const box = range.getBoundingClientRect();
    const layer = node.closest("[data-layer]");
    const layerBox = layer?.getBoundingClientRect();
    let opacity = 1;
    let background: number[] | undefined;
    let complex = false;
    for (let ancestor: TextElement | null = node; ancestor; ancestor = ancestor.parentElement) {
      const painted = getComputedStyle(ancestor);
      opacity *= Number(painted.opacity);
      if (painted.filter !== "none" || painted.mixBlendMode !== "normal") complex = true;
      if (background) continue;
      const color = rgba(painted.backgroundColor);
      if (painted.backgroundImage !== "none" || (color[3] ?? 1) > 0 && (color[3] ?? 1) < 1) complex = true;
      if (color.length >= 3 && (color[3] ?? 1) === 1) background = color;
    }
    if (opacity <= 0.05) return [];
    const overlaps = (rect: TextRect) => rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
    for (const other of document.querySelectorAll(".layer,.grain,.diagram,.trackLine,.playhead,.dot")) {
      if (other !== layer && getComputedStyle(other).visibility === "visible" && Number(getComputedStyle(other).opacity) > 0.05 && overlaps(other.getBoundingClientRect())) complex = true;
    }
    const foreground = rgba(style.color);
    let contrast: number | null = null;
    if (!complex && background && foreground.length >= 3) {
      const alpha = opacity * (foreground[3] ?? 1);
      const seen = luminance(foreground.slice(0, 3).map((value, index) => value * alpha + background[index] * (1 - alpha)));
      const behind = luminance(background);
      contrast = (Math.max(seen, behind) + 0.05) / (Math.min(seen, behind) + 0.05);
    }
    const unsafe = rects.some(rect => rect.left < innerWidth * 0.05 || rect.right > innerWidth * 0.95
      || rect.top < innerHeight * 0.05 || rect.bottom > innerHeight * 0.95
      || !!layerBox && (rect.left < layerBox.left - 1 || rect.right > layerBox.right + 1 || rect.top < layerBox.top - 1 || rect.bottom > layerBox.bottom + 1));
    const font = `${style.fontStyle} ${style.fontWeight} 32px ${style.fontFamily}`;
    const chars = [...new Set(Array.from(text.replace(/\s/gu, "")))];
    const missing = chars.slice(0, 256).filter(char => missingGlyph(char, font));
    return [{ layerId: layer?.dataset.layer, text: text.slice(0, 500), unsafe, contrast, missing,
      glyphLimited: !ctx || chars.length > 256 || /[\p{M}\p{Cf}\p{So}]/u.test(text) }];
  });
}

async function checkText(page: ChromePage, plan: RenderPlan, clip: RenderPlan["video"][number], shot: Shot, document: ReviewDocument, checks: Checks, signal: AbortSignal) {
  const markup = buildShotMarkup(document.style!, shot, document.plan!.ratio, plan.tempoMap?.[0].bpm);
  await raceWithAbortSignal(page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`), signal);
  await raceWithAbortSignal(page.evaluate("document.fonts.ready.then(() => true)"), signal);
  // ACT: 起中末及关键事件抽样。未覆盖全镜，不把抽样结果展示成逐帧通过。
  const length = clip.toFrame - clip.fromFrame;
  const sample = new Set(length <= 12 ? Array.from({ length }, (_, index) => index)
    : [0, Math.floor(length / 4), Math.floor(length / 2), length - 1]);
  if (shot.sceneSpec) {
    const times = [...shot.sceneSpec.tracks.flatMap(track => track.keyframes.map(keyframe => keyframe.atMs)),
      ...shot.sceneSpec.cues.map(cue => cueMs(cue, shot.startMs, plan.tempoMap?.[0].bpm))];
    for (const ms of times) sample.add(Math.min(length - 1, Math.max(0, frameAt(ms))));
  }
  const frames = [...sample].sort((a, b) => a - b);
  const bounded = frames.length <= 12 ? frames : Array.from({ length: 12 }, (_, index) => frames[Math.round(index * (frames.length - 1) / 11)]);
  let seen = 0;
  let unknownContrast = false;
  let unknownGlyphs = false;
  let seenSubtitle = false;
  const reported = new Set<string>();
  function report(code: typeof textChecks[number], frame: number, item: RenderedText, issue: string, evidence: string, suggestion: string) {
    const key = JSON.stringify([code, item.layerId, item.text]);
    if (reported.has(key)) return;
    reported.add(key);
    checks.report(code, { frames: [clip.fromFrame + frame, clip.fromFrame + frame + 1], layerId: item.layerId, issue, evidence, suggestion });
  }
  const subtitles = plan.subtitles.filter(item => item.sceneId === clip.sceneId);
  for (const frame of bounded) {
    const time = shot.sceneSpec ? frame * 1000 / plan.fps : Math.min(1, frame / Math.max(1, length * 0.28));
    const items = await raceWithAbortSignal(page.evaluate<RenderedText[]>(`window.renderAt(${time}); (${readRenderedText.toString()})()`), signal);
    seen += items.length;
    for (const item of items) {
      const subtitle = subtitles.some(caption => caption.presentation === "burnedIn" && caption.text.trim() === item.text &&
        caption.fromFrame <= clip.fromFrame + frame && caption.toFrame > clip.fromFrame + frame);
      seenSubtitle ||= subtitle;
      if (subtitle && item.unsafe) report("subtitleSafeArea", frame, item, "字幕越过安全区或被图层裁剪",
        `浏览器重放第 ${clip.fromFrame + frame} 帧，字幕字形框越过画面 5% 内边距或图层裁剪边界。`, "将字幕移到安全区，并给多行文本留足高度。");
      if (item.contrast === null) unknownContrast = true;
      else if (item.contrast < 4.5) report("unreadableText", frame, item, "文字与纯色背景对比度不足",
        `浏览器重放第 ${clip.fromFrame + frame} 帧，计算样式的相对亮度对比约 ${item.contrast.toFixed(2)}:1，低于 4.5:1。`, "提高文字与底色对比，或使用稳定的底板。");
      if (item.glyphLimited) unknownGlyphs = true;
      if (item.missing.length) report("missingGlyph", frame, item, "检测到缺字候选",
        `浏览器使用渲染字体时，以下字符为替换字符或与缺字哨兵位图一致：${item.missing.slice(0, 20).join("、")}。`, "核对包含对应字形的字体或修复源文字。");
    }
  }
  const coverage = `按来源版本重放 ${bounded.length}/${length} 帧`;
  const partial = bounded.length < length;
  checks.record("subtitleSafeArea", seenSubtitle && !partial && !subtitles.some(item => item.presentation === "separate") ? "passed" : "unverified",
    seenSubtitle && !partial ? `${coverage}，可见烧录字幕框在画面 5% 安全区及图层边界内。` : unknown(`${coverage}，${seenSubtitle ? "样本内未发现烧录字幕越界，未覆盖全镜" : "未定位到对应字幕"}。`));
  checks.record("unreadableText", seen && !unknownContrast && !partial ? "passed" : "unverified", seen && !unknownContrast && !partial
    ? `${coverage}，可测文字对比度均不低于 4.5:1。` : unknown(`${coverage}，${!seen ? "无可测文字" : unknownContrast ? "部分文字背景存在叠层、渐变或非纯色" : "样本未发现低对比，未覆盖全镜"}。`));
  checks.record("missingGlyph", seen && !unknownGlyphs && !partial ? "passed" : "unverified", seen && !unknownGlyphs && !partial
    ? `${coverage}，可测字符未命中浏览器缺字位图。` : unknown(`${coverage}，${!seen ? "无可测文字" : unknownGlyphs ? "部分字符需要组合字形、彩字或扩大检查范围" : "样本未命中缺字位图，未覆盖全镜"}。`));
}


// ACT: 构图门禁复用 stillness.mjs（MIT），与 308 §11.2 同一口径；不另写一套算法避免两套读数。
function stillnessScript() {
  const candidates = [join(import.meta.dir, "stillness.mjs"), join(import.meta.dir, "filmWorkflow", "stillness.mjs")];
  const found = candidates.find(path => existsSync(path));
  if (!found) throw Object.assign(new Error("构图门禁脚本缺失，请重新安装 Lumo"), { status: 503 });
  return found;
}

type StillnessRaw = {
  status: string; reasons?: string[]; review?: string[];
  measured: { ratio: number; longestSec: number; composition: { holdShare: number; longestHoldSec: number };
    cuts: number[]; registeredCuts?: number[] };
};

/** 整片跑一次构图门禁，报告落到 workspace 的 review 目录。读字窗口与章界须显式登记。 */
async function measureStillness(workspace: string, videoPath: string, versionId: string, ffmpeg: string | undefined,
  signal: AbortSignal, readWindows: readonly (readonly [number, number])[] = [], cuts: readonly number[] = []): Promise<StillnessReport> {
  const folder = `review/stillness-${versionId}`;
  const out = await resolveWorkspacePath(workspace, folder, true);
  // ACT: 脚本拒绝写非空目录；这里是本模块自己的成片度量产物，重跑前清掉，避免读到上一次读数。
  if (await stat(out.path).catch(() => null)) await rm(out.path, { recursive: true, force: true });
  const args = [stillnessScript(), "--video", videoPath, "--out", out.path];
  if (ffmpeg) args.push("--ffmpeg", ffmpeg);
  if (readWindows.length) args.push("--reading", readWindows.map(([from, to]) => `${from}:${to}`).join(","));
  if (cuts.length) args.push("--cut", cuts.join(","));
  const result = await execute(process.execPath, args, { signal, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 300_000 }).catch((error: { code?: number; stdout?: string }) => error);
  const empty: StillnessReport = { status: "无法测量", ratio: 0, longestSec: 0, compHoldShare: 0, compLongestSec: 0, cuts: 0, registeredCuts: 0,
    readWindows: readWindows.map(([from, to]) => [from, to]), reasons: ["构图门禁未能测量，见服务端日志"] };
  const raw = await readFile(join(out.path, "stillness.json"), "utf8").catch(() => null);
  if (!raw) return empty;
  const parsed = JSON.parse(raw) as StillnessRaw;
  const reportPath = `${folder}/stillness.json`;
  const reasons = [...(parsed.reasons ?? []), ...(parsed.review ?? [])].slice(0, 40).map(reason => reason.slice(0, 500));
  return {
    status: parsed.status === "通过" ? "通过" : parsed.status === "未通过" ? "未通过" : "无法测量",
    ratio: parsed.measured.ratio, longestSec: parsed.measured.longestSec,
    compHoldShare: parsed.measured.composition.holdShare, compLongestSec: parsed.measured.composition.longestHoldSec,
    cuts: parsed.measured.cuts.length, registeredCuts: parsed.measured.registeredCuts?.length ?? 0,
    readWindows: readWindows.map(([from, to]) => [from, to]), reportPath, reasons,
  };
}


const stillDiffMax = 0.5;
const cadenceMinCv = 0.25;
const restMinRatio = 0.25;
const restMinQuietSec = 1.0;

/** 320×180 灰度逐帧平均绝对差，按 312 §二 rest 腿的口径量。 */
async function stillDiffSeries(ffmpeg: string, path: string, plan: RenderPlan, signal: AbortSignal) {
  const { stdout } = await execute(ffmpeg, ["-v", "error", "-nostdin", "-xerror", "-protocol_whitelist", "file", "-i", path,
    "-map", "0:v:0", "-an", "-vf", "scale=320:180,format=gray,signalstats,metadata=print:file=-",
    "-frames:v", String(plan.durationFrames + 1), "-f", "null", "-"], { signal, windowsHide: true, maxBuffer: 12 * 1024 * 1024, timeout: 120_000 });
  const values = [...stdout.matchAll(/^lavfi\.signalstats\.YDIF=([\d.eE+-]+)\r?$/gm)].map(match => Number(match[1]));
  if (!values.length) throw new Error("未返回逐帧灰度差");
  return values;
}

function cadenceOf(plan: RenderPlan) {
  const durations = plan.video.map(clip => (clip.toFrame - clip.fromFrame) / plan.fps);
  const count = durations.length;
  if (count < 3) return { level: "advice" as const, status: "unverified" as const, cv: 0, durations, count,
    evidence: `只有 ${count} 个镜头，时长变异系数不足以判定，需人审。` };
  const mean = durations.reduce((sum, value) => sum + value, 0) / count;
  const variance = durations.reduce((sum, value) => sum + (value - mean) ** 2, 0) / count;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
  return { level: "advice" as const, status: cv >= cadenceMinCv ? "passed" as const : "finding" as const, cv, durations, count,
    evidence: `镜头时长变异系数 ${cv.toFixed(3)}（阈值 ≥ ${cadenceMinCv}），最短 ${Math.min(...durations).toFixed(2)} 秒、最长 ${Math.max(...durations).toFixed(2)} 秒。` };
}

function restOf(values: number[], fps: number) {
  const still = values.map(value => value < stillDiffMax);
  const ratio = still.length ? still.filter(Boolean).length / still.length : 0;
  let longest = 0, run = 0;
  for (const flag of still) { run = flag ? run + 1 : 0; longest = Math.max(longest, run); }
  const longestStillSec = longest / fps;
  // 325：rest 是诊断项，只报数，不给通过/失败。
  return { level: "diagnose" as const, status: "unverified" as const, ratio, longestStillSec,
    evidence: `完全静止帧占 ${(ratio * 100).toFixed(1)}%，最长连续静止 ${longestStillSec.toFixed(2)} 秒；诊断参考值 ≥ ${restMinRatio * 100}% 且 ≥ ${restMinQuietSec} 秒，不作门禁。` };
}

function boundariesOf(plan: RenderPlan, values: number[]) {
  // ACT: 承接收分（carry）需要屏上元素身份，302 的帧差只能给出边界的下限估计，因此改判人工复核。
  const cuts = plan.video.slice(1).map((clip, index) => (clip.fromFrame - plan.video[index]!.toFrame) === 0 && clip.fromFrame > 0 ? clip.fromFrame : null).filter((frame): frame is number => frame !== null);
  const sceneChanges = values.map((value, index) => value >= 8 ? index : null).filter((frame): frame is number => frame !== null);
  const count = Math.max(cuts.length, sceneChanges.length);
  const shotCount = plan.video.length;
  return { level: "diagnose" as const, count, shotCount, needHumanReview: count < shotCount || shotCount < 3,
    evidence: `可识别边界 ${count} 处，分镜 ${shotCount} 拍。承接收分需屏上元素身份（312 §二 continuity），本轮未实现；${count < shotCount || shotCount < 3 ? "边界数不足以给出证据，需人审。" : "边界数足够，但承接分仍需元素级取证。"}` };
}


const l0ItemOf = (passed: boolean, evidence: string, unknown = false): L0Report["decode"] =>
  ({ status: unknown ? "unverified" : passed ? "passed" : "finding", evidence });

/** 322 §2.1 的 L0 可程序判项：一次 ffprobe + 一次全片解码 + 一次响度分析 + 每镜亮度均值。 */
async function measureL0(ffmpeg: string, ffprobe: string, path: string, plan: RenderPlan, video: VideoStats | undefined, signal: AbortSignal): Promise<L0Report> {
  const probe = await execute(ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-show_entries",
    "stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate:format=duration", "-of", "json", path],
  { signal, windowsHide: true, timeout: 30_000 }).then(({ stdout }) => JSON.parse(stdout) as {
    streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; r_frame_rate?: string; sample_rate?: string }[];
    format?: { duration?: string };
  }).catch(() => undefined);
  const streams = probe?.streams ?? [];
  const videoStream = streams.find(item => item.codec_type === "video");
  const audioStream = streams.find(item => item.codec_type === "audio");
  // tech.spec：画幅、帧率、时长与计划一致
  const durationSec = Number(probe?.format?.duration);
  const [rateNum, rateDen] = (videoStream?.r_frame_rate ?? "0/1").split("/").map(Number);
  const streamFps = Number(rateNum) / Math.max(1, Number(rateDen));
  const specOk = Boolean(videoStream) && videoStream!.width === plan.width && videoStream!.height === plan.height
    && Math.abs(streamFps - plan.fps) < 0.05
    && Number.isFinite(durationSec) && Math.abs(durationSec - plan.durationFrames / plan.fps) <= 0.2;
  const spec = l0ItemOf(specOk, specOk
    ? `${videoStream!.width}×${videoStream!.height}、${plan.fps}fps、时长 ${durationSec.toFixed(2)} 秒与计划一致。`
    : `成片规格与计划不符：${videoStream ? `${videoStream.width}×${videoStream.height}、${videoStream.r_frame_rate}` : "缺少视频流"}、时长 ${Number.isFinite(durationSec) ? durationSec.toFixed(2) : "未知"} 秒。`, !probe);
  // tech.decode：整片解码无错
  const decodeError = await execute(ffmpeg, ["-v", "error", "-nostdin", "-xerror", "-protocol_whitelist", "file", "-i", path,
    "-f", "null", "-"], { signal, windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 180_000 })
    .then(() => "").catch((error: { stderr?: string; message?: string }) => (error.stderr ?? error.message ?? "").trim());
  const decode = l0ItemOf(!decodeError, decodeError ? `整片解码报错：${decodeError.split("\n").slice(-2).join(" ").slice(0, 300)}` : "整片解码无错。", !toolsAvailable(ffmpeg));
  // frame.first-not-black：首帧平均亮度 > 20
  const firstYavg = video?.[0]?.lumaMax;
  const firstFrame = video && video.length
    ? l0ItemOf(video[0].lumaMax > 20, `首帧最大亮度 ${video[0].lumaMax.toFixed(1)}（阈值 > 20）。`)
    : l0ItemOf(false, "未能读取首帧亮度。", true);
  // audio.peak / audio.loudness
  const loud = await execute(ffmpeg, ["-v", "info", "-nostdin", "-protocol_whitelist", "file", "-i", path, "-map", "0:a:0",
    "-af", "loudnorm=print_format=json", "-f", "null", "-"], { signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: 180_000 })
    .then(({ stderr }) => stderr).catch(() => "");
  const lufs = Number(/input_i"\s*:\s*"?(-?[\d.]+)/.exec(loud)?.[1]);
  const truePeak = Number(/input_tp"\s*:\s*"?(-?[\d.]+)/.exec(loud)?.[1]);
  const loudness = Number.isFinite(lufs)
    ? l0ItemOf(lufs >= -16 && lufs <= -14, `整片响度 ${lufs.toFixed(1)} LUFS（区间 −16 ~ −14）。`)
    : l0ItemOf(false, audioStream ? "未能读取整片响度。" : "成片没有音轨。", true);
  const peak = Number.isFinite(truePeak)
    ? l0ItemOf(truePeak <= -1.5, `真峰值 ${truePeak.toFixed(1)} dBFS（阈值 ≤ −1.5）。`)
    : l0ItemOf(false, audioStream ? "未能读取真峰值。" : "成片没有音轨。", true);
  // light.consistency：相邻镜亮度均值差 ≤ 20%
  const avgs = plan.video.map(clip => {
    const slice = (video ?? []).slice(clip.fromFrame, clip.toFrame);
    return slice.length ? slice.reduce((sum, item) => sum + item.lumaMax, 0) / slice.length : undefined;
  });
  const worst = avgs.slice(1).reduce<number>((max, avg, index) => {
    const previous = avgs[index];
    if (avg === undefined || previous === undefined || Math.max(avg, previous) === 0) return max;
    return Math.max(max, Math.abs(avg - previous) / Math.max(avg, previous));
  }, 0);
  const lightConsistency = avgs.every(avg => avg !== undefined) && plan.video.length > 1
    ? l0ItemOf(worst <= 0.2, `相邻镜亮度均值最大差 ${(worst * 100).toFixed(1)}%（阈值 ≤ 20%）。`)
    : l0ItemOf(false, plan.video.length > 1 ? "未能读取各镜亮度均值。" : "单镜成片，无相邻镜可比。", true);
  signal.throwIfAborted();
  return { decode, spec, firstFrame, loudness, peak, lightConsistency };
}

const toolsAvailable = (ffmpeg: string) => Boolean(ffmpeg);

/** 对指定成片及其冻结版本取证。帧区间采用 [from, to)。审片只返回结果。 */
export async function reviewRenderPlan(workspace: string, plan: RenderPlan, output: string, signal: AbortSignal, options: ReviewOptions = {}): Promise<WorkflowReview> {
  const app = await resolveWorkspacePath(workspace, output, true);
  const file = await stat(app.path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
  if (!file?.isFile()) throw Object.assign(new Error("找不到要审片的成片"), { status: 404 });
  signal.throwIfAborted();
  const tools = await prepareWorkspaceFfmpeg(signal).catch(() => { signal.throwIfAborted(); return undefined; });
  const [video, levels] = tools ? await Promise.all([
    videoStats(tools.ffmpeg, app.path, plan, signal).catch(() => undefined),
    audioLevels(tools.ffmpeg, tools.ffprobe, app.path, plan, signal).catch(() => undefined),
  ]) : [];
  signal.throwIfAborted();
  const { document } = options;
  const entries = plan.video.map(clip => {
    const selected = document?.shots.find(item => item.id === clip.sceneId);
    const shot = selected && document && shotRevision(document as WorkflowDocument, selected) === clip.sceneRevision ? selected : undefined;
    const frameRange: ReviewFinding["frames"] = [clip.fromFrame, clip.toFrame];
    const findings: ReviewFinding[] = [];
    const statuses = new Map<CheckCode, Check>();
    const invalidates = [...(options.invalidates?.[clip.sceneId] ?? [])];
    const checks: Checks = {
      record(code, status, evidence) {
        if (statuses.get(code)?.status !== "finding") statuses.set(code, { code, status, evidence });
      },
      report(code, { frames = frameRange, owner = "visual", ...fields }) {
        findings.push({ code, kind: "auto", frames, owner, invalidates, ...fields });
        if (statuses.get(code)?.status !== "finding") statuses.set(code, { code, status: "finding", evidence: fields.evidence });
      },
    };
    checkEmpty(clip.fromFrame, clip.toFrame, video, checks);
    checkAv(plan, clip, shot, video, levels, checks);
    if (shot && document) checkNumbers(shot, document, checks);
    else checks.record("numberMismatch", "unverified", unknown("缺少与成片镜头指纹一致的冻结资料。"));
    return { clip, shot, statuses, checks, findings, invalidates };
  });
  if (document?.plan && document.style && entries.some(({ shot }) => shot)) {
    try {
      await withChrome({ width: plan.width, height: plan.height }, async page => {
        for (const { clip, shot, checks } of entries) {
          if (!shot) continue;
          try { await checkText(page, plan, clip, shot, document, checks, signal); }
          catch { signal.throwIfAborted(); for (const code of textChecks) checks.record(code, "error", unknown("Chrome 无法测量该镜头的文字。")); }
        }
      });
    } catch {
      signal.throwIfAborted();
      for (const { shot, checks } of entries) if (shot) {
        for (const code of textChecks) checks.record(code, "error", unknown("Chrome 无法启动或重新打开渲染页面。"));
      }
    }
  }
  const shots = entries.map(({ clip, statuses, findings }): ShotReview => ({
    sceneId: clip.sceneId, fromFrame: clip.fromFrame, toFrame: clip.toFrame, findings,
    checks: reviewCodes.map(code => statuses.get(code) ?? { code, status: "unverified", evidence: unknown("缺少与成片镜头指纹一致的渲染资料。") }),
  }));
  const media = tools && video ? { ffmpeg: tools.ffmpeg, path: app.path, fps: plan.fps, checkedFrames: video.length } : undefined;
  const advice = options.judgement ? await reviewJudgement(workspace, media, shots, options.judgement, signal) : undefined;
  for (const { sceneId, finding } of advice?.findings ?? []) {
    const entry = entries.find(({ clip }) => clip.sceneId === sceneId && finding.frames[0] >= clip.fromFrame && finding.frames[1] <= clip.toFrame);
    entry?.findings.push({ ...finding, invalidates: entry.invalidates });
  }
  signal.throwIfAborted();
  const stillValues = tools ? await stillDiffSeries(tools.ffmpeg, app.path, plan, signal).catch(() => undefined) : undefined;
  const cadenceForProfile = cadenceOf(plan);
  const profileBase = options.profileId ? (await import("./profiles")).getProduceProfile(options.profileId) : undefined;
  const l0 = tools ? await measureL0(tools.ffmpeg, tools.ffprobe, app.path, plan, video, signal).catch(() => undefined) : undefined;
  const cadence = cadenceOf(plan);
  const rest = stillValues && stillValues.length
    ? { ...restOf(stillValues.slice(1), plan.fps), sampleWidth: 320 }
    : { status: "unverified" as const, ratio: 0, longestStillSec: 0, sampleWidth: 320, evidence: "未能读取逐帧灰度差，静止腿未判定。" };
  const boundaries = boundariesOf(plan, stillValues ?? []);
  const rhythm = { cadence: { level: cadence.level, status: cadence.status, cv: cadence.cv, shotCount: cadence.count, durationsSec: cadence.durations.map(value => Number(value.toFixed(3))), evidence: cadence.evidence },
    rest, boundaries } as const;
  const stillness = await measureStillness(workspace, app.path, plan.versionId, tools?.ffmpeg, signal, options.readWindows, options.cuts)
    .catch((error: Error) => { signal.throwIfAborted(); return { status: "无法测量" as const, ratio: 0, longestSec: 0, compHoldShare: 0,
      compLongestSec: 0, cuts: 0, registeredCuts: 0, readWindows: [], reasons: [error.message.slice(0, 500)] }; });
  signal.throwIfAborted();
  return workflowReview.parse({ versionId: plan.versionId, output, fps: plan.fps, durationFrames: plan.durationFrames,
    checkedFrames: video?.length ?? 0, reviewedAt: new Date().toISOString(), shots,
    judgement: advice?.result ?? { status: "notRequested", evidence: "未请求 AI 审片建议。" }, stillness, rhythm, l0,
    profile: profileBase ? { id: profileBase.id, label: profileBase.label, timelineBasis: profileBase.timelineBasis,
      checks: profileBase.checks.map(check => {
        // ACT: 只有能对上已有测量结果的项才给判定，其余明确标未验证，不借 L0 结论冒充档内结论。
        if (check.id === "rhythm.cv") return { ...check, status: cadenceForProfile.status === "unverified" ? "unverified" as const : cadenceForProfile.status === "passed" ? "passed" as const : "finding" as const, evidence: cadenceForProfile.evidence };
        if (check.id === "still.registered") return { ...check, status: "unverified" as const, evidence: "静默与读字登记由构图门禁的登记表核对，本轮未并入档内判定。" };
        return { ...check, status: "unverified" as const, evidence: check.kind === "human" ? "需人判，程序不代判。" : "本档专属程序判定尚未实现。" };
      }) } : undefined });
}
