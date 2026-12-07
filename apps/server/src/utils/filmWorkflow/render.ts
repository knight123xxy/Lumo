import { executeSceneRender } from "./renderExecution";
import { buildComponentMarkup } from "./components";
import { buildTransitionBlockMarkup, drawTransitionFrame, transitionBlockOf } from "./blocks";
import { drawEvaFrame, evaCopyFromScene, evaPage, evaTemplateOf } from "./evaStyle";
import type { RenderPlan } from "./renderPlan";
import type { FilmPlan, Shot, StyleSheet } from "./model";

// 镜头配方：每种风格对应一套可运行的代码渲染，画面由数据驱动，不使用视频生成模型。
const dimensions = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
} satisfies Record<FilmPlan["ratio"], { width: number; height: number }>;

const fontStack = "\"Hiragino Sans GB\", \"PingFang SC\", \"Noto Sans CJK SC\", sans-serif";
const serifStack = "\"Songti SC\", \"Noto Serif CJK SC\", \"Hiragino Mincho ProN\", serif";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** 按角色优先级取色；都不命中才用兜底色。不能逐层回退到 colors[0]，否则底色和文字会撞成同一种颜色。 */
function colorOf(style: StyleSheet, roles: string[], fallback: string) {
  for (const role of roles) {
    const value = style.colors.find(item => item.role === role)?.value;
    if (value) return value;
  }
  return fallback;
}

/** 相对亮度，用于在撞色时挑对比色。 */
function brightness(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  return ((value >> 16) * 299 + ((value >> 8) & 255) * 587 + (value & 255) * 114) / 255000;
}

/** 生成单个镜头的页面。时间轴用 CSS 动画驱动，按帧 seek 时暂停在指定时刻。 */
function buildMarkup(style: StyleSheet, shot: Shot, durationMs: number, ratio: FilmPlan["ratio"]) {
  const { width, height } = dimensions[ratio];
  const inset = ratio === "9:16" ? 64 : 120;
  const paper = colorOf(style, ["纸底", "底色", "图纸", "纸面"], style.colors[0]?.value ?? "#101014");
  // 前景撞到同色时按亮度反向取，避免整屏看不见字（305 报告的黑屏）。
  const ink = colorOf(style, ["纸墨", "文字", "线稿", "正文"], brightness(paper) > 0.5 ? "#111111" : "#f5f5f5");
  const accentFallback = brightness(paper) > 0.5 ? "#b9584d" : "#ffc857";
  const accent = colorOf(style, ["闪电", "数据", "标注", "强调"], accentFallback);
  // 显式配了同色时仍要让文字可读；这是兜底，不改变用户选定的配色角色。
  const inkSafe = Math.abs(brightness(paper) - brightness(ink)) < 0.25 ? (brightness(paper) > 0.5 ? "#111111" : "#f5f5f5") : ink;
  const accentSafe = Math.abs(brightness(paper) - brightness(accent)) < 0.15 ? accentFallback : accent;
  const title = escapeHtml(shot.text ?? "");
  const visual = escapeHtml(shot.visual);
  const font = style.id === "editorial" || style.id === "dark-gold" ? serifStack : fontStack;
  // ACT: 首版只用单页排版与入场动效，复杂配方后续按需扩展；上限是每镜一个主视觉区。
  const recipe = shot.recipe;
  const body = recipe === "data-counter"
    ? `<div class="stage"><div class="big" data-value="${escapeHtml(String(shot.data.value ?? ""))}">${escapeHtml(String(shot.data.value ?? ""))}</div><div class="sub">${escapeHtml(String(shot.data.label ?? title))}</div><div class="desc">${visual}</div></div>`
    : recipe === "diagram-trace"
      ? `<div class="stage"><svg viewBox="0 0 1200 600" class="diagram"><path d="M60 480 L400 480 L400 200 L900 200" fill="none" stroke="${inkSafe}" stroke-width="6" pathLength="1" class="trace"/><circle cx="400" cy="480" r="14" fill="${accentSafe}"/><circle cx="900" cy="200" r="14" fill="${accentSafe}"/></svg><div class="cap">${title || visual}</div></div>`
      : recipe === "editorial-lines"
        ? `<div class="stage"><div class="eyebrow">${escapeHtml(style.name)}</div><div class="headline">${title || visual}</div><div class="body">${visual}</div></div>`
        : `<div class="stage"><div class="card"><div class="kicker">${escapeHtml(style.name)}</div><div class="headline">${title || visual}</div><div class="body">${visual}</div></div><div class="grain"></div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:${paper};color:${inkSafe};font-family:${font}}
    .stage{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 ${inset}px;box-sizing:border-box}
    .headline{font-size:96px;line-height:1.16;font-weight:700;overflow-wrap:anywhere}
    .body{font-size:40px;line-height:1.5;margin-top:28px;opacity:.86;overflow-wrap:anywhere}
    .kicker,.eyebrow{font-size:28px;letter-spacing:.16em;text-transform:uppercase;color:${accentSafe};margin-bottom:26px}
    .card{padding:72px;border:6px solid ${inkSafe};border-radius:20px;background:${paper};box-shadow:0 26px 0 ${inkSafe}}
    .grain{position:absolute;inset:0;pointer-events:none;opacity:.16;background-image:radial-gradient(${inkSafe} 1px, transparent 1px);background-size:7px 7px}
    .big{font-size:${ratio === "9:16" ? 144 : 260}px;font-weight:800;letter-spacing:-.04em;color:${accentSafe};font-variant-numeric:tabular-nums}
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
  plan: RenderPlan;
  ratio: FilmPlan["ratio"];
  output: string;
  signal: AbortSignal;
};

/** 整页动效固定按 1920×1080 设计；投到其它画幅时等比缩放并居中。 */
function fitToCanvas(markup: string, width: number, height: number) {
  if (width === 1920 && height === 1080) return markup;
  const scale = Math.min(width / 1920, height / 1080);
  const style = `<style>html{zoom:${scale.toFixed(6)}!important}body{margin:${Math.max(0, (height / scale - 1080) / 2).toFixed(3)}px 0 0 0!important;background:#000!important}</style>`;
  return markup.includes("<head>") ? markup.replace("<head>", `<head>${style}`) : style + markup;
}

export function buildShotMarkup(style: StyleSheet, shot: Shot, ratio: FilmPlan["ratio"], bpm?: number) {
  const durationMs = shot.endMs - shot.startMs;
  if (durationMs <= 0) throw new Error("镜头时长无效");
  // 有场景规格时走组件渲染，旧工程继续用 recipe 排版。
  const { width, height } = dimensions[ratio];
  const block = shot.sceneSpec && transitionBlockOf(shot.sceneSpec.componentId);
  // 转场块是自带时间轴的整页动效，按目标画幅等比适配后整页渲染。
  if (block) return buildTransitionBlockMarkup(block, { width, height }, shot.sceneSpec?.copy);
  // eva 模板同样是整页动效，页面自带 1920×1080 舞台，按画幅等比缩到目标尺寸。
  const eva = shot.sceneSpec && evaTemplateOf(shot.sceneSpec.componentId);
  if (eva) return fitToCanvas(evaPage(eva, evaCopyFromScene(shot.sceneSpec!, shot.visual)), width, height);
  return shot.sceneSpec
    ? buildComponentMarkup(shot.sceneSpec, {
      width, height, bpm,
      paper: colorOf(style, ["纸底", "底色", "图纸", "纸面"], style.colors[0]?.value ?? "#101014"),
      ink: colorOf(style, ["纸墨", "文字", "线稿"], brightness(style.colors[0]?.value ?? "#101014") > 0.5 ? "#111111" : "#f5f5f5"),
      accent: colorOf(style, ["闪电", "数据", "标注", "强调"], brightness(style.colors[0]?.value ?? "#101014") > 0.5 ? "#b9584d" : "#ffc857"),
      font: style.id === "editorial" || style.id === "dark-gold" ? serifStack : fontStack,
    })
    : buildMarkup(style, shot, durationMs, ratio);
}

/** 渲染单个镜头为无声视频，时长由镜头区间决定。 */
export async function renderShot({ executable, style, shot, plan, ratio, output, signal }: RenderShotOptions) {
  const markup = buildShotMarkup(style, shot, ratio, plan.tempoMap?.[0].bpm);
  const eva = shot.sceneSpec && evaTemplateOf(shot.sceneSpec.componentId);
  if (eva) {
    await executeSceneRender({
      executable, markup, output, signal,
      frameKey: frame => Math.min(plan.durationFrames - 1, frame) / plan.fps,
      draw: (page, seconds) => drawEvaFrame(page, seconds),
      composition: { plan, resolveAsset: async () => { throw new Error("eva 模板不引用外部素材"); } },
    });
    return;
  }
  const block = shot.sceneSpec && transitionBlockOf(shot.sceneSpec.componentId);
  if (block) {
    await executeSceneRender({
      executable, markup, output, signal,
      frameKey: frame => Math.min(plan.durationFrames - 1, frame) / plan.fps,
      draw: (page, seconds) => drawTransitionFrame(page, block, seconds),
      composition: { plan, resolveAsset: async () => { throw new Error("转场块不引用外部素材"); } },
      webgl: true,
    });
    return;
  }
  await executeSceneRender({
    executable, markup, output, signal,
    frameKey: frame => shot.sceneSpec
      ? { ms: Math.min(plan.durationFrames - 1, frame) * 1000 / plan.fps }
      : { progress: Math.min(1, frame / Math.max(1, plan.durationFrames * 0.28)) },
    draw: (page, key) => page.evaluate(key.ms !== undefined
      ? `window.renderAt(${key.ms})`
      : `window.renderAt(${key.progress})`),
    composition: { plan, resolveAsset: async () => { throw new Error("单镜渲染计划不应包含外部素材"); } },
  });
}
