import { executeSceneRender } from "@/utils/filmWorkflow/renderExecution";
import type { RenderPlan } from "@/utils/filmWorkflow/renderPlan";
import { storyMarkup, storyMedia, type LyricStoryScene, type StoryStyle } from "./storyScene";

// 每种风格有自己的版式与入场动效，不再只是换配色和字体。
const looks = {
  pixel: { background: "#15102f", foreground: "#ccff68", font: "monospace" },
  paper: { background: "#e8d2ae", foreground: "#3a2119", font: "serif" },
  editorial: { background: "#f8f5ef", foreground: "#101010", font: "serif" },
  neon: { background: "#080c22", foreground: "#85faff", font: "sans-serif" },
};
// 画风来自风格库；旧四类保留原版式，其余画风只在故事渲染里使用。
export type LyricStyle = StoryStyle;
const legacyShells: Record<string, string> = { pixel: "pixel", paper: "paper", editorial: "editorial", neon: "neon" };

// 逐帧入口：renderAt(progress) 的 progress 是该句内部 0–1 的进度。
// 所有动效只依赖 CSS 变量 --p，保证同一句歌词逐帧变化而不是一张静态图。
const runtime = `
<script>
let current = "";
function setText(text) {
  if (text === current) return;
  current = text;
  const line = document.getElementById("line");
  line.textContent = text;
  line.setAttribute("data-text", text);
}
function renderAt(progress) {
  document.documentElement.style.setProperty("--p", String(progress));
  document.documentElement.style.setProperty("--pct", (progress * 100).toFixed(3) + "%");
}
// 逐句切换版式：覆盖同一份 style 标签，避免每句重建 DOM。
function applyLayout(css) {
  let tag = document.getElementById("layoutStyle");
  if (!tag) { tag = document.createElement("style"); tag.id = "layoutStyle"; document.head.appendChild(tag); }
  tag.textContent = css;
}
window.setText = setText;
window.renderAt = renderAt;
window.applyLayout = applyLayout;
</script>`;

// 像素街机：点阵底纹 + 扫描线，方块裁切从左向右推进，余光随进度增强。
const pixelShell = `
<body>
  <div class="scan"></div><div class="grid"></div>
  <main><div id="line" class="line"></div></main>
  <style>
    .scan { position: fixed; inset: 0; pointer-events: none;
      background: repeating-linear-gradient(0deg, rgba(255,255,255,.06) 0 2px, transparent 2px 6px); }
    .grid { position: fixed; inset: 0; pointer-events: none;
      background-image: radial-gradient(circle, rgba(204,255,104,.16) 1px, transparent 1px); background-size: 16px 16px; }
    main { position: relative; display: flex; flex-direction: column; align-items: center; height: 100%; padding: 8%; box-sizing: border-box; }
    .line { color: #ccff68; font-weight: 700; letter-spacing: .04em;
      /* 方块推进：文字按列裁切显形，同时整块向上滚动，余光随进度增强。 */
      clip-path: inset(0 calc((1 - var(--p)) * 100%) 0 0);
      transform: translateY(calc((.5 - var(--p)) * 60px)) scale(calc(.92 + var(--p) * .1));
      text-shadow: calc(var(--p) * 6px) 0 0 rgba(204,255,104,.35); }
  </style>
</body>`;

// 纸偶剧场：纸张颗粒 + 两片幕布从两侧合拢，幕布退开后文字上浮出现。
const paperShell = `
<body>
  <div class="grain"></div>
  <div class="curtain left"></div><div class="curtain right"></div>
  <main><div id="line" class="line"></div></main>
  <style>
    .grain { position: fixed; inset: 0; opacity: .35; pointer-events: none;
      background-image: radial-gradient(rgba(58,33,25,.22) 1px, transparent 1px); background-size: 5px 5px; }
    .curtain { position: fixed; top: 0; bottom: 0; width: 56%;
      background: linear-gradient(180deg, #d9bf98, #c9a878); box-shadow: inset 0 0 60px rgba(58,33,25,.35); }
    .curtain.left { left: 0; transform: translateX(calc(var(--p) * -100%)); }
    .curtain.right { right: 0; transform: translateX(calc(var(--p) * 100%)); }
    main { position: relative; display: flex; flex-direction: column; align-items: center; height: 100%; padding: 9%; box-sizing: border-box; }
    .line { color: #3a2119; font-weight: 600;
      opacity: clamp(0, calc((var(--p) - .45) * 3), 1);
      transform: translateY(calc((1 - var(--p)) * 24px)); }
  </style>
</body>`;

// 杂志排印：上下粗分割线先展开，正文以遮罩逐字显形。
const editorialShell = `
<body>
  <div class="wash"></div>
  <main>
    <div class="rule top"></div>
    <div id="line" class="line"></div>
    <div class="rule bottom"></div>
    <div class="folio">LUMO</div>
  </main>
  <style>
    main { position: relative; display: flex; flex-direction: column; justify-content: center; gap: 2.4%;
      height: 100%; padding: 9% 10%; box-sizing: border-box; }
    .rule { height: 8px; background: #101010; transform-origin: left; }
    /* 分割线全程反向伸缩，从两端同时推进。 */
    .rule.top { transform: scaleX(calc(.15 + var(--p) * .85)); }
    .rule.bottom { transform: scaleX(calc(1 - var(--p) * .85)); transform-origin: right; }
    /* 版心整体随进度上移，文字同时放大并逐字显形。 */
    .line { color: #101010; font-weight: 800; font-size: 104px; line-height: 1.18;
      transform: translateY(calc((.5 - var(--p)) * 160px)) scale(calc(.88 + var(--p) * .16));
      -webkit-mask-image: linear-gradient(90deg, #000 calc(var(--p) * 260% - 150%), transparent calc(var(--p) * 260% - 120%));
      mask-image: linear-gradient(90deg, #000 calc(var(--p) * 260% - 150%), transparent calc(var(--p) * 260% - 120%)); }
    /* 页眉字随进度滑入，增加整屏可见变化。 */
    .folio { position: absolute; top: 6%; right: 10%; color: #101010; font-weight: 700; font-size: 26px; letter-spacing: .4em;
      opacity: calc(var(--p) * 1.2); transform: translateX(calc((1 - var(--p)) * 40px)); }
    /* 纸面底色随进度由米白转暖，整屏亮度变化。 */
    .wash { position: fixed; inset: 0; background: color-mix(in srgb, #f8f5ef calc(100% - var(--p) * 14%), #efe6d6); pointer-events: none; }
    /* 侧栏色块随进度横扫，给整屏提供足够大的运动面积。 */
    .wash::after { content: ""; position: absolute; top: 0; bottom: 0; width: 34%;
      left: calc(var(--p) * 66% - 34%);
      background: color-mix(in srgb, #101010 calc(6% + var(--p) * 10%), transparent); }
  </style>
</body>`;

// 霓虹光轨：纵向光轨 + 横扫光束，发光字从模糊放大到清晰。
const neonShell = `
<body>
  <div class="rail"></div><div class="beam"></div>
  <main><div id="line" class="line"></div></main>
  <style>
    .rail { position: fixed; left: 50%; top: 0; bottom: 0; width: 2px; transform: translateX(-50%); opacity: .5;
      background: linear-gradient(180deg, transparent, #85faff, transparent); }
    .beam { position: fixed; top: 0; bottom: 0; width: 26%; left: calc(var(--p) * 82% - 13%); pointer-events: none;
      background: linear-gradient(90deg, transparent, rgba(133,250,255,.35), transparent); filter: blur(14px); }
    main { position: relative; display: flex; flex-direction: column; align-items: center; height: 100%; padding: 8%; box-sizing: border-box; }
    .line { color: #85faff; font-weight: 700; letter-spacing: .02em;
      opacity: clamp(0, calc(var(--p) * 2.4), 1);
      text-shadow: 0 0 calc(12px + var(--p) * 30px) #85faff, 0 0 calc(3px + var(--p) * 8px) #ffffff;
      transform: scale(calc(.86 + var(--p) * .14)); }
  </style>
</body>`;

const shells: Record<LyricStyle, string> = {
  pixel: pixelShell, paper: paperShell, editorial: editorialShell, neon: neonShell,
  ...Object.fromEntries(Object.keys(storyMedia).filter(key => !(key in legacyShells))
    .map(key => [key, paperShell])),
} as Record<LyricStyle, string>;

// 每句歌词换一种版式与配色取向：同一支 MV 内出现多种构图，而不是一张背景切字幕。
// 传 treatment 时锁定单一取向（兼容旧版本）；省略时按句序轮换。
const layouts = [
  { align: "center", lineHeight: 1.3, maxWidth: "84%", justify: "center", size: 96, hue: 0, shift: "0" },
  { align: "left", lineHeight: 1.35, maxWidth: "72%", justify: "flex-start", size: 104, hue: 18, shift: "6%" },
  { align: "right", lineHeight: 1.4, maxWidth: "72%", justify: "flex-end", size: 88, hue: -14, shift: "12%" },
  { align: "center", lineHeight: 1.75, maxWidth: "66%", justify: "center", size: 76, hue: 30, shift: "0" },
];
export type LyricLayout = (typeof layouts)[number];

export function layoutFor(index: number, treatment?: number) {
  return treatment === undefined ? layouts[index % layouts.length] : layouts[Math.min(3, Math.max(0, treatment))];
}

export function layoutCss(layout: LyricLayout) {
  // main 是纵向 flex：align-items 控横向、justify-content 控纵向，两者不能混用。
  // 纵向用 padding 让位而不靠 justify-content，内容超高时不会被推到画面外。
  return `main { align-items: ${layout.align === "center" ? "center" : layout.align === "left" ? "flex-start" : "flex-end"};
      justify-content: center; padding-block: 12%; overflow: hidden; }
    #line { text-align: ${layout.align}; line-height: ${layout.lineHeight}; max-width: ${layout.maxWidth};
      max-height: 76vh; overflow: hidden;
      width: 100%; flex: none; margin-inline-start: ${layout.shift}; font-size: ${layout.size}px;
      white-space: pre-wrap; overflow-wrap: anywhere; filter: hue-rotate(${layout.hue}deg); }`;
}

export async function renderLyricPreview(options: {
  executable: string; audio: string; output: string; durationMs: number; plan: RenderPlan;
  style: LyricStyle; treatment?: number; signal: AbortSignal;
  story?: Readonly<Record<string, LyricStoryScene>>;
  sceneImage: (key: string, capture: () => Promise<Uint8Array>) => Promise<Uint8Array>;
}) {
  const { executable, audio, output, durationMs, plan, style, treatment, signal, story } = options;
  const { width, height, subtitles } = plan;
  const composition = { plan, resolveAsset: async (path: string) => {
    if (path !== plan.audio[0]?.path) throw new Error("歌词 MV 音轨素材不匹配");
    return audio;
  }, musicDurationMs: durationMs };
  if (story) {
    const shots = plan.video.flatMap(clip => Object.hasOwn(story, clip.sceneId)
      ? [{ ...clip, scene: story[clip.sceneId]! }] : []);
    if (!shots.length) throw Object.assign(new Error("歌词 MV 缺少有效的故事镜头"), { status: 422 });
    const captions = subtitles.filter(cue => cue.presentation === "burnedIn");
    const markup = storyMarkup(width, height, style);
    await executeSceneRender({
      executable, markup, output, signal, composition,
      frameKey(frame) {
        // 间奏冻结最近故事镜头的末帧，前奏使用首镜头起帧。
        const shot = shots.findLast(clip => clip.fromFrame <= frame) ?? shots[0]!;
        const length = shot.toFrame - shot.fromFrame;
        const localFrame = Math.max(0, Math.min(length - 1, frame - shot.fromFrame));
        const progress = length === 1 ? 0 : localFrame / (length - 1);
        const text = captions.find(cue => frame >= cue.fromFrame && frame < cue.toFrame)?.text ?? "";
        // 仅将有界数据作为函数参数交给 Chromium，字幕通过 textContent 写入。
        return JSON.stringify([shot.scene, progress, localFrame / plan.fps, text]);
      },
      draw: (page, key) => page.evaluate(`window.renderStory(...${key}); true`),
      cache: (key, capture) => options.sceneImage(JSON.stringify([markup, key]), capture),
    });
    return;
  }
  const { background, font } = looks[style as keyof typeof looks];
  // 先渲染默认版式，逐句再按 draw 切换该句的版式，避免整片共用一种构图。
  const shell = shells[style].replace("</style>", `${layoutCss(layoutFor(0, treatment))}</style>`);
  const base = `html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden;
    background: ${background}; font-family: ${font}; }`;
  const markup = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>${base}</style></head>${shell}${runtime}</html>`;
  // cueIndex 同时作为版式序号：每句换一种构图与配色取向。
  function cueAt(frame: number) {
    let index = 0;
    while (subtitles[index] && subtitles[index].toFrame <= frame) index++;
    const cue = subtitles[index];
    return cue && cue.fromFrame <= frame ? { cue, index } : undefined;
  }
  await executeSceneRender({
    executable, markup, output, signal,
    frameKey(frame) {
      const hit = cueAt(frame);
      if (!hit) return "";
      // ACT: 进度量化到 1/120 帧，兼顾动效平滑与截图缓存命中率。
      const span = Math.max(1, hit.cue.toFrame - hit.cue.fromFrame);
      const progress = Math.round(Math.min(1, Math.max(0, (frame - hit.cue.fromFrame) / span)) * 120) / 120;
      return [hit.cue.text, progress, hit.index].join("\u0000");
    },
    draw: (page, key) => {
      const parts = String(key).split("\u0000");
      const [text, progress, index] = parts;
      const layout = layoutFor(Number(index ?? 0), treatment);
      const css = layoutCss(layout).replace(/\\/g, "\\\\").replace(/`/g, "\\`");
      return page.evaluate(`window.setText(${JSON.stringify(text ?? "")}); window.renderAt(${Number(progress ?? 0)}); window.applyLayout(${JSON.stringify(css)}); true`);
    },
    cache: (key, capture) => options.sceneImage(JSON.stringify([markup, key]), capture),
    composition,
  });
}