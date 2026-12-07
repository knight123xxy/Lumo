import { spawn } from "node:child_process";
import { once } from "node:events";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { executeSceneRender } from "../renderExecution";
import { withChrome } from "@/utils/showcase/chrome";
import type { ChromePage } from "@/utils/showcase/chrome";
import type { RenderPlan } from "../renderPlan";
import { gsapScript } from "./gsap";
import { blockPages } from "./pages";
import { archiveBlockLibs, archiveBlockMeta, archiveBlockPages } from "./archive.generated";

// 渲染约定：块页面把 GSAP 时间轴注册到 window.__timelines，宿主按帧 seek 后截图。

/** 已归档转场块及其标称时长（秒）。showcase 类是多段合辑，时长以归档元数据为准。 */
const blockSeconds = {
  "beat-freeze-cut": 6,
  "chromatic-radial-split": 4,
  "cinematic-zoom": 4,
  "code-slice-hero": 8,
  "cross-warp-morph": 4,
  "domain-warp-dissolve": 4,
  "editorial-flash-overlay": 4,
  "flash-through-white": 4,
  glitch: 4,
  "gravitational-lens": 4,
  "hw-scribble-transition": 2.2,
  "light-leak": 4,
  "mk-clone-wall-transition": 2.4,
  "organic-light-leak-overlay": 4,
  "ridged-burn": 4,
  "ripple-waves": 4,
  "sdf-iris": 4,
  "swirl-vortex": 4,
  "thermal-distortion": 4,
  "transitions-3d": 11,
  "transitions-blur": 20,
  "transitions-cover": 21,
  "transitions-destruction": 14,
  "transitions-dissolve": 24,
  "transitions-distortion": 21,
  "transitions-grid": 11,
  "transitions-light": 21,
  "transitions-mechanical": 15,
  "transitions-other": 20,
  "transitions-push": 24,
  "transitions-radial": 20,
  "transitions-scale": 15,
  "whip-pan": 4,
} as const;
// 归档批次的标称时长来自 registry-item.json；未登记的兜底 4 秒。
const archiveSeconds = Object.fromEntries(Object.entries(archiveBlockMeta).map(([id, meta]) => [id, meta.duration])) as Record<string, number>;
const allBlockSeconds: Record<string, number> = { ...blockSeconds, ...archiveSeconds };

export type TransitionBlockId = string;
export const transitionBlockIds = Object.keys(allBlockSeconds);

export function isTransitionBlock(id: string): id is TransitionBlockId {
  return Object.hasOwn(allBlockSeconds, id);
}

export function transitionBlockSeconds(id: TransitionBlockId) {
  return allBlockSeconds[id] ?? 4;
}

/** 已接块清单：33 个手工登记 + 归档批量接入的块，供工作台按类别展示。 */
export const transitionBlockCatalog = [
  ...Object.entries(blockSeconds).map(([id, duration]) => ({ id, duration, title: id, tags: [] as string[], seek: "timeline" as const, source: "curated" as const })),
  ...Object.entries(archiveBlockMeta).map(([id, meta]) => ({ id, duration: meta.duration, title: meta.title, tags: meta.tags, seek: meta.seek, source: "archive" as const })),
];

/** 场景规格里用 `transition:<块名>` 引用已归档转场块，与通用组件区分开。 */
export const transitionPrefix = "transition:";

export function transitionBlockOf(componentId: string) {
  if (!componentId.startsWith(transitionPrefix)) return undefined;
  const id = componentId.slice(transitionPrefix.length);
  return isTransitionBlock(id) ? id : undefined;
}

/**
 * 归档块是为联网演示写的：GSAP 走 CDN、字体走 Google Fonts。
 * 渲染时把 GSAP 换成归档副本并去掉外部字体，页面才能在离线环境确定性地跑。
 */
// ACT: 部分块要等 document.fonts.load 落地才建时间轴；离线时没有该字体会 reject，补一层兜底让它照常建轴。
const fontFallback = `<script>(() => { const load = document.fonts.load.bind(document.fonts);
  document.fonts.load = (...args) => load(...args).catch(() => []); })();</script>`;

// 归档块按 1920×1080 设计；投到其它画幅时等比缩放并居中，保持完整画面。
function fitStyle(width: number, height: number) {
  if (width === 1920 && height === 1080) return "";
  const scale = Math.min(width / 1920, height / 1080);
  const offset = Math.max(0, (height / scale - 1080) / 2);
  return `<style>html{zoom:${scale.toFixed(6)}!important}body{margin:${offset.toFixed(3)}px 0 0 0!important;background:#000!important}</style>`;
}

/** 归档块把本地依赖改写成 lumo-lib:<key>，渲染前替换成内联脚本，离线也能跑。 */
function inlineArchiveLibs(markup: string) {
  return markup.replace(/<script([^>]*?)src="lumo-lib:([^"]+)"([^>]*)><\/script>/g, (_match, before: string, key: string, after: string) => {
    const content = archiveBlockLibs[key];
    if (content === undefined) return "";
    return `<script${before}${after}>${content.replace(/<\/script>/gi, "<\\/script>")}</script>`;
  });
}

export function buildTransitionBlockMarkup(id: TransitionBlockId, size?: { width: number; height: number }, copy?: Record<string, string>) {
  const page = blockPages[id] ?? archiveBlockPages[id];
  if (!page) throw Object.assign(new Error(`转场块 ${id} 未归档`), { status: 404 });
  const withCopy = copy ? injectTransitionBlockCopy(page, copy).markup : page;
  const inline = withCopy
    .replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@[^"]*"><\/script>/, `<script>${gsapScript}</script>`)
    .replace(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>/g, "")
    .replace("</head>", `${size ? fitStyle(size.width, size.height) : ""}</head>`);
  return inline.includes("<head>") ? inline.replace("<head>", `<head>${fontFallback}`) : fontFallback + inline;
}

/**
 * 把归档块推进到指定秒数并等合成完成。
 * ACT: 三种块各用不同驱动 —— 时间轴 onUpdate、内部 hf-seek 状态、异步就绪后建轴，这里统一覆盖。
 */
export async function drawTransitionFrame(page: ChromePage, id: TransitionBlockId, seconds: number) {
  await page.evaluate(`new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const timelines = window.__timelines || {};
      const key = timelines[${JSON.stringify(id)}] ? ${JSON.stringify(id)} : Object.keys(timelines)[0];
      const timeline = timelines[key];
      if (timeline) {
        timeline.pause();
        timeline.seek(${seconds.toFixed(4)});
        const update = timeline.eventCallback && timeline.eventCallback("onUpdate");
        if (update) update();
        window.dispatchEvent(new CustomEvent("hf-seek", { detail: { time: ${seconds.toFixed(4)} } }));
        resolve(true);
        return;
      }
      if (Date.now() - started > 5000) { reject(new Error("转场块没有注册时间轴")); return; }
      setTimeout(tick, 50);
    };
    tick();
  })`);
  // 等两帧，让 WebGL 软件渲染完成合成后再截图。
  await page.evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
}

/** 渲染一个转场块为无声 MP4；帧数按 30fps 与标称时长取整。 */
export async function renderTransitionBlock(options: {
  id: TransitionBlockId; executable: string; output: string; signal: AbortSignal;
  size?: { width: number; height: number }; copy?: Record<string, string>; seconds?: number;
  onFrame?: (frame: number, total: number) => void;
}) {
  const { id, executable, output, signal } = options;
  const width = options.size?.width ?? 1920;
  const height = options.size?.height ?? 1080;
  const markup = buildTransitionBlockMarkup(id, { width, height }, options.copy);
  const plan: RenderPlan = {
    schemaVersion: 1, versionId: `block-${id}`, source: "filmWorkflow", fps: 30,
    width, height, durationFrames: Math.round(Math.min(options.seconds ?? transitionBlockSeconds(id), transitionBlockSeconds(id)) * 30),
    video: [], subtitles: [], audio: [],
    output: { container: "mp4", videoCodec: "h264", audioCodec: "aac" },
  };
  await executeSceneRender({
    executable, markup, output, signal,
    frameKey: frame => frame,
    draw: (page, frame) => drawTransitionFrame(page, id, frame / 30),
    composition: { plan, resolveAsset: async () => { throw new Error("转场块不引用外部素材"); } },
    webgl: true,
    onFrame: options.onFrame,
  });
}

/** 叠加类块（光斑、闪白等）需要透明通道，渲染成 ProRes 4444 素材供合成。 */
export async function renderOverlayBlock(options: {
  id: TransitionBlockId; executable: string; output: string; signal: AbortSignal;
  width?: number; height?: number;
}) {
  const { id, executable, output, signal } = options;
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const frames = Math.round(transitionBlockSeconds(id) * 30);
  const markup = buildTransitionBlockMarkup(id, { width, height });
  await withChrome({ width, height, webgl: true, transparent: true }, async page => {
    await raceWithAbortSignal(page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`), signal);
    await raceWithAbortSignal(page.evaluate("document.fonts.ready.then(() => true)"), signal);
    const child = spawn(executable, [
      "-v", "error", "-nostdin", "-n", "-f", "image2pipe", "-framerate", "30", "-c:v", "png", "-i", "pipe:0",
      "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-t", String(frames / 30), output,
    ], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr!.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-800); });
    const finished = once(child, "close").then(([code]) => {
      if (code !== 0) throw Object.assign(new Error(stderr.trim() || "透明素材编码失败"), { status: 422 });
    });
    try {
      for (let frame = 0; frame < frames; frame++) {
        signal.throwIfAborted();
        await drawTransitionFrame(page, id, frame / 30);
        child.stdin!.write(await page.screenshot("png"));
      }
      child.stdin!.end();
      await raceWithAbortSignal(finished, signal);
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  });
}

/** 扫描块里所有可见文案。块文案写死在页面里，先扫出来才能让用户替换。 */
export async function scanTransitionBlockCopy(id: TransitionBlockId) {
  const markup = buildTransitionBlockMarkup(id);
  return withChrome({ width: 1920, height: 1080, webgl: true }, async page => {
    await page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`);
    await page.evaluate("document.fonts.ready.then(() => true)");
    // 先驱动到末尾，让只在后半段出现的文字也进入 DOM。
    await drawTransitionFrame(page, id, transitionBlockSeconds(id));
    return page.evaluate<string[]>(`(() => {
      const out = [];
      const walk = node => {
        if (node.nodeType === 3) {
          const text = node.textContent.trim();
          if (text) out.push(text);
        } else if (node.nodeType === 1 && node.tagName !== "SCRIPT" && node.tagName !== "STYLE") {
          for (const child of node.childNodes) walk(child);
        }
      };
      walk(document.body);
      return [...new Set(out)];
    })()`);
  });
}

/**
 * 源码级替换文案，并回报每条的替换次数（0 次说明这段文案不在这个块里）。
 * ACT: 只做字符串替换，不解析 DOM——移植自产品入库的 hf_block.py patch，行为和它保持一致。
 */
export function injectTransitionBlockCopy(markup: string, copy: Record<string, string>) {
  const report: { text: string; replaced: number }[] = [];
  let output = markup;
  for (const [from, to] of Object.entries(copy)) {
    const count = output.split(from).length - 1;
    if (count > 0) output = output.split(from).join(to);
    report.push({ text: from, replaced: count });
  }
  return { markup: output, report };
}
