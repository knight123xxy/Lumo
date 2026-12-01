import { spawn } from "node:child_process";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { withChrome } from "@/utils/showcase/chrome";
import { renderFrameRate } from "./renderPlan";
import type { FilmPlan, Shot, StyleSheet } from "./model";

// 镜头配方：每种风格对应一套可运行的代码渲染，画面由数据驱动，不使用视频生成模型。
const dimensions = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
} satisfies Record<FilmPlan["ratio"], { width: number; height: number }>;
const fps = 30;

const fontStack = "\"Hiragino Sans GB\", \"PingFang SC\", \"Noto Sans CJK SC\", sans-serif";
const serifStack = "\"Songti SC\", \"Noto Serif CJK SC\", \"Hiragino Mincho ProN\", serif";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function colorOf(style: StyleSheet, role: string, fallback: string) {
  return style.colors.find(item => item.role === role)?.value ?? style.colors[0]?.value ?? fallback;
}

/** 生成单个镜头的页面。时间轴用 CSS 动画驱动，按帧 seek 时暂停在指定时刻。 */
function buildMarkup(style: StyleSheet, shot: Shot, durationMs: number, ratio: FilmPlan["ratio"]) {
  const { width, height } = dimensions[ratio];
  const inset = ratio === "9:16" ? 64 : 120;
  const paper = colorOf(style, "纸底", colorOf(style, "底色", colorOf(style, "图纸", colorOf(style, "纸面", "#101014"))));
  const ink = colorOf(style, "纸墨", colorOf(style, "文字", colorOf(style, "线稿", "#f5f5f5")));
  const accent = colorOf(style, "闪电", colorOf(style, "数据", colorOf(style, "标注", colorOf(style, "强调", "#ffc857"))));
  const title = escapeHtml(shot.text ?? "");
  const visual = escapeHtml(shot.visual);
  const font = style.id === "editorial" || style.id === "dark-gold" ? serifStack : fontStack;
  // ACT: 首版只用单页排版与入场动效，复杂配方后续按需扩展；上限是每镜一个主视觉区。
  const recipe = shot.recipe;
  const body = recipe === "data-counter"
    ? `<div class="stage"><div class="big" data-value="${escapeHtml(String(shot.data.value ?? ""))}">${escapeHtml(String(shot.data.value ?? ""))}</div><div class="sub">${escapeHtml(String(shot.data.label ?? title))}</div><div class="desc">${visual}</div></div>`
    : recipe === "diagram-trace"
      ? `<div class="stage"><svg viewBox="0 0 1200 600" class="diagram"><path d="M60 480 L400 480 L400 200 L900 200" fill="none" stroke="${ink}" stroke-width="6" pathLength="1" class="trace"/><circle cx="400" cy="480" r="14" fill="${accent}"/><circle cx="900" cy="200" r="14" fill="${accent}"/></svg><div class="cap">${title || visual}</div></div>`
      : recipe === "editorial-lines"
        ? `<div class="stage"><div class="eyebrow">${escapeHtml(style.name)}</div><div class="headline">${title || visual}</div><div class="body">${visual}</div></div>`
        : `<div class="stage"><div class="card"><div class="kicker">${escapeHtml(style.name)}</div><div class="headline">${title || visual}</div><div class="body">${visual}</div></div><div class="grain"></div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:${paper};color:${ink};font-family:${font}}
    .stage{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 ${inset}px;box-sizing:border-box}
    .headline{font-size:96px;line-height:1.16;font-weight:700;overflow-wrap:anywhere}
    .body{font-size:40px;line-height:1.5;margin-top:28px;opacity:.86;overflow-wrap:anywhere}
    .kicker,.eyebrow{font-size:28px;letter-spacing:.16em;text-transform:uppercase;color:${accent};margin-bottom:26px}
    .card{padding:72px;border:6px solid ${ink};border-radius:20px;background:${paper};box-shadow:0 26px 0 ${ink}}
    .grain{position:absolute;inset:0;pointer-events:none;opacity:.16;background-image:radial-gradient(${ink} 1px, transparent 1px);background-size:7px 7px}
    .big{font-size:${ratio === "9:16" ? 144 : 260}px;font-weight:800;letter-spacing:-.04em;color:${accent};font-variant-numeric:tabular-nums}
    .big,.sub,.desc,.cap{overflow-wrap:anywhere}
    .sub{font-size:52px;margin-top:8px}
    .desc{font-size:34px;margin-top:26px;opacity:.78}
    .diagram{position:absolute;left:${inset}px;width:calc(100% - ${inset * 2}px);top:${ratio === "9:16" ? 500 : 220}px;height:520px}
    .trace{stroke-dasharray:1;stroke-dashoffset:1}
    .cap{position:absolute;left:${inset}px;right:${inset}px;bottom:140px;font-size:56px;font-weight:700}
    .reveal{animation:reveal ${Math.min(900, durationMs)}ms cubic-bezier(.22,1,.36,1) both}
    @keyframes reveal{from{opacity:0;transform:translateY(38px)}to{opacity:1;transform:none}}
  </style></head><body>
    <div class="stagewrap">${body}</div>
    <script>
      // 由宿主按时间点 seek：直接设置动画进度，保证逐帧导出可复现。
      window.renderAt = ratio => {
        for (const node of document.querySelectorAll('.headline,.body,.kicker,.eyebrow,.big,.sub,.desc,.card,.cap')) {
          const progress = Math.min(1, Math.max(0, (ratio - 0.05) / 0.22));
          node.style.opacity = String(progress);
          node.style.transform = 'translateY(' + ((1 - progress) * 38) + 'px)';
        }
        const trace = document.querySelector('.trace');
        if (trace) { const p = Math.min(1, ratio / 0.7); trace.style.strokeDashoffset = String(1 - p); }
      };
      window.renderAt(0);
    </script>
  </body></html>`;
}

export type RenderShotOptions = {
  executable: string;
  style: StyleSheet;
  shot: Shot;
  ratio: FilmPlan["ratio"];
  output: string;
  signal: AbortSignal;
};

/** 渲染单个镜头为无声视频，时长由镜头区间决定。 */
export async function renderShot({ executable, style, shot, ratio, output, signal }: RenderShotOptions) {
  const { width, height } = dimensions[ratio];
  const durationMs = shot.endMs - shot.startMs;
  if (durationMs <= 0) throw new Error("镜头时长无效");
  const markup = buildMarkup(style, shot, durationMs, ratio);
  const frames = Math.max(1, Math.round(durationMs / 1000 * fps));
  await withChrome({ width, height }, async page => {
    await raceWithAbortSignal(page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`), signal);
    await raceWithAbortSignal(page.evaluate("document.fonts.ready.then(() => true)"), signal);
    const child = spawn(executable, [
      "-v", "error", "-nostdin", "-n", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "pipe:0",
      "-an", "-c:v", "libx264", "-preset", "veryfast", "-threads", "3", "-crf", "20",
      "-vf", "setsar=1", "-pix_fmt", "yuv420p", "-t", String(durationMs / 1000), "-movflags", "+faststart", output,
    ], { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-800); });
    const finished = once(child, "close");
    const stream = async function* () {
      let previous = -1;
      let image: Uint8Array | undefined;
      for (let index = 0; index < frames; index++) {
        signal.throwIfAborted();
        // 动效只在开头一小段变化，其余帧复用上一张图，避免重复截图。
        const ratio = Math.min(1, index / Math.max(1, frames * 0.28));
        if (!image || ratio !== previous) {
          await raceWithAbortSignal(page.evaluate(`window.renderAt(${ratio})`), signal);
          image = await raceWithAbortSignal(page.screenshot("png"), signal);
          previous = ratio;
        }
        yield image;
      }
    };
    try {
      await Promise.all([pipeline(stream(), child.stdin, { signal }), finished.then(([code]) => {
        if (code !== 0) throw Object.assign(new Error(stderr.trim() || "镜头渲染失败"), { status: 422 });
      })]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await finished.catch(() => {});
    }
  });
}
/** 把多个已渲染镜头按时间顺序拼接为一条样片，镜头缺少配音时只保留画面。 */
export async function composeSample(options: {
  executable: string;
  clips: { output: string; narration?: string; effect?: string; effectAtMs: number; frameCount: number }[];
  workDirectory: string;
  signal: AbortSignal;
  output: string;
}) {
  const { executable, clips, workDirectory, signal, output } = options;
  if (!clips.length) throw new Error("没有已渲染的镜头");
  const inputs: string[] = [];
  for (const clip of clips) inputs.push("-protocol_whitelist", "file", "-i", clip.output);
  let audioIndex = clips.length;
  function audioInput(path: string) {
    inputs.push("-protocol_whitelist", "file", "-i", path);
    return `[${audioIndex++}:a:0]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS`;
  }
  const filters = clips.map((clip, index) => {
    const seconds = clip.frameCount / renderFrameRate;
    const video = `[${index}:v]fps=${renderFrameRate},setsar=1,tpad=stop_mode=clone:stop=1,trim=end_frame=${clip.frameCount},setpts=PTS-STARTPTS[v${index}]`;
    const base = clip.narration
      ? `${audioInput(clip.narration)},apad,atrim=duration=${seconds}`
      : `anullsrc=r=48000:cl=stereo:d=${seconds}`;
    if (!clip.effect) return `${video};${base}[a${index}]`;
    const effect = `${audioInput(clip.effect)},adelay=${clip.effectAtMs}:all=1,atrim=duration=${seconds}`;
    return `${video};${base}[base${index}];${effect}[effect${index}];[base${index}][effect${index}]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:level=false:latency=true[a${index}]`;
  });
  const concatInputs = clips.map((_, index) => `[v${index}][a${index}]`).join("");
  const filter = `${filters.join(";")};${concatInputs}concat=n=${clips.length}:v=1:a=1[vout][aout]`;
  const child = spawn(executable, [
    "-v", "error", "-nostdin", "-n", ...inputs,
    "-filter_complex", filter, "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "veryfast", "-threads", "3", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-t", String(clips.reduce((sum, clip) => sum + clip.frameCount, 0) / renderFrameRate), "-movflags", "+faststart", output,
  ], { cwd: workDirectory, signal, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-1000); });
  const [code] = await once(child, "close");
  if (code !== 0) throw Object.assign(new Error(stderr.trim() || "样片合成失败"), { status: 422 });
  return output;
}
