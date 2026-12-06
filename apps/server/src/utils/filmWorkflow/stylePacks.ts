import { executeSceneRender } from "./renderExecution";
import { evaPage } from "./evaStyle";

// 80 张风格卡的「可渲染实现」层：每张卡落成一个 StylePack，跑在同一套逐帧执行器上。
// 首轮按 tech 字段只收 Canvas 2D / DOM 的卡；Canvas+WebGL 的卡后置。
// 约定：markup 里的 window.renderAt(seconds) 必须是纯函数——同一秒永远画同一帧。

export type StylePackCopy = { title: string; subtitle: string; metric: string; note: string };
export type StylePackTech = "canvas2d" | "dom";

export type StylePack = {
  id: string;
  name: string;
  tech: StylePackTech;
  /** 这张卡的辨识信号，交付时给产品看「守了哪几条」。 */
  signals: string[];
  render(copy: StylePackCopy): string;
  /** 需要先等页面就绪的渲染器（如 eva 引擎）自己提供逐帧入口；默认调用 window.renderAt(t)。 */
  draw?(page: { evaluate(expression: string): Promise<unknown> }, seconds: number): Promise<unknown>;
};

const shell = (tech: StylePackTech, width: number, height: number, body: string, css = "", script = "") => `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><style>
  /* 设计尺寸固定为 ${width}×${height}，但页面铺满实际视口，画布按比例缩放，任何输出尺寸都能看到完整画面。 */
  html, body { margin: 0; width: 100vw; height: 100vh; overflow: hidden; }
  * { box-sizing: border-box; }
  ${css}
</style></head><body>${body}<script>${script}</script></body></html>`;

const canvasPaint = (width: number, height: number, paint: string) => shell("canvas2d", width, height,
  `<canvas id="stage" width="${width}" height="${height}"></canvas>`,
  `#stage { display: block; width: 100%; height: 100%; }`,
  `const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
const W = ${width}, H = ${height}, TAU = Math.PI * 2;
${paint}`);

/** 蓝图：网格纸、白色细线、尺寸标注、剖面线逐段描出。 */
const blueprint: StylePack = {
  id: "blueprint",
  name: "蓝图",
  tech: "canvas2d",
  signals: ["可见模块网格", "白色细线工程图", "尺寸标注与引线", "单一信号色"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#e8f1ff", paper = "#0b2545", accent = "#7fd0e0";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(232,241,255,.10)"; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.strokeStyle = "rgba(232,241,255,.28)"; ctx.lineWidth = 2;
  ctx.strokeRect(72, 84, W - 144, H - 190);
  // 剖面：一条折线随进度描出，末端带十字准星
  const pts = [[200, 520], [420, 400], [640, 470], [880, 330], [1080, 380]];
  ctx.strokeStyle = accent; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  const total = pts.length - 1, done = p * total;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.min(1, Math.max(0, done - (i - 1)));
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    ctx.lineTo(x0 + (x1 - x0) * seg, y0 + (y1 - y0) * seg);
  }
  ctx.stroke();
  const head = pts[Math.min(pts.length - 1, Math.floor(done) + 1)] || pts[1];
  ctx.strokeStyle = ink; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(head[0] - 14, head[1]); ctx.lineTo(head[0] + 14, head[1]);
  ctx.moveTo(head[0], head[1] - 14); ctx.lineTo(head[0], head[1] + 14); ctx.stroke();
  // 尺寸线
  const seeX = 200 + (1080 - 200) * p;
  ctx.strokeStyle = "rgba(232,241,255,.5)";
  ctx.beginPath(); ctx.moveTo(200, 610); ctx.lineTo(1080, 610); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(seeX, 600); ctx.lineTo(seeX, 620); ctx.stroke();
  ctx.fillStyle = ink; ctx.font = "600 22px ui-monospace, monospace";
  ctx.fillText("A", 190, 640); ctx.fillText("B", 1075, 640);
  ctx.fillStyle = ink; ctx.font = "700 54px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(title)}, 72, 60);
  ctx.fillStyle = accent; ctx.font = "600 24px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(subtitle)}, 74, 156);
  ctx.fillStyle = ink; ctx.font = "800 96px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 950, 620);
  ctx.fillStyle = "rgba(232,241,255,.72)"; ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 76, H - 40);
};`),
};

/** 漫画分格：粗墨线、网点、速度线、拟声字块。 */
const comicPop: StylePack = {
  id: "comic-pop",
  name: "漫画分格",
  tech: "canvas2d",
  signals: ["三格分镜", "粗墨线边框", "网点平铺", "速度线与拟声字"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#12100f", paper = "#fff7e6", pop = "#f2421b", yellow = "#ffd23f";
const halftone = (() => {
  const c = document.createElement("canvas"); c.width = 10; c.height = 10;
  const x = c.getContext("2d"); x.fillStyle = "rgba(18,16,15,.30)";
  x.beginPath(); x.arc(5, 5, 2.1, 0, Math.PI * 2); x.fill();
  return ctx.createPattern(c, "repeat");
})();
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  const panels = [[40, 40, 720, 300], [40, 366, 340, 314], [404, 366, 356, 314], [792, 40, 448, 640]];
  ctx.lineWidth = 10; ctx.strokeStyle = ink;
  panels.forEach(([x, y, w, h], i) => {
    ctx.fillStyle = i === 3 ? yellow : paper;
    ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
  });
  // 第一格：速度线 + 主体三角随进度右移
  ctx.save(); ctx.beginPath(); ctx.rect(40, 40, 720, 300); ctx.clip();
  ctx.strokeStyle = "rgba(18,16,15,.35)"; ctx.lineWidth = 3;
  for (let i = 0; i < 26; i++) {
    const y = 60 + i * 11;
    ctx.beginPath(); ctx.moveTo(40 + (i % 4) * 12, y); ctx.lineTo(760, y - 18); ctx.stroke();
  }
  const cx = 160 + p * 380;
  ctx.fillStyle = pop; ctx.beginPath();
  ctx.moveTo(cx, 220); ctx.lineTo(cx + 120, 130); ctx.lineTo(cx + 120, 260); ctx.closePath(); ctx.fill();
  ctx.restore();
  // 第二格：网点（进度推进半径）
  ctx.save(); ctx.beginPath(); ctx.rect(40, 366, 340, 314); ctx.clip();
  ctx.fillStyle = halftone; ctx.fillRect(40, 366, 340 * p, 314);
  ctx.strokeStyle = pop; ctx.lineWidth = 12;
  ctx.beginPath(); ctx.arc(210, 523, 40 + p * 90, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  // 第三格：大数字
  ctx.fillStyle = ink; ctx.font = "900 150px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(metric)}, 428, 560);
  ctx.font = "700 28px system-ui, sans-serif"; ctx.fillStyle = pop;
  ctx.fillText(${JSON.stringify(note)}, 428, 610);
  // 第四格：拟声字块 + 标题
  ctx.save(); ctx.translate(1016, 250); ctx.rotate(-0.08); ctx.fillStyle = pop;
  ctx.fillRect(-150, -70, 300, 140);
  ctx.fillStyle = paper; ctx.font = "900 74px system-ui, sans-serif"; ctx.textAlign = "center";
  ctx.fillText("咚!", 0, 26); ctx.restore();
  ctx.textAlign = "left"; ctx.fillStyle = ink; ctx.font = "900 56px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 812, 500);
  ctx.font = "700 28px system-ui, sans-serif"; ctx.fillText(${JSON.stringify(subtitle)}, 812, 548);
};`),
};

/** 数据动效：比例尺、条形增长、大数字计数。 */
const dataMotion: StylePack = {
  id: "data-motion",
  name: "数据动效",
  tech: "canvas2d",
  signals: ["自写比例尺", "条形按进度增长", "大数字计数", "基线网格与标注"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const bg = "#0e1420", ink = "#f2f6ff", accent = "#3ddc97", dim = "rgba(242,246,255,.42)";
const data = [["脚本", 0.78], ["分镜", 1.0], ["成片", 0.55]];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(242,246,255,.12)"; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const y = 520 - i * 90; ctx.beginPath(); ctx.moveTo(120, y); ctx.lineTo(1160, y); ctx.stroke(); }
  ctx.fillStyle = ink; ctx.font = "800 48px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 120, 110);
  ctx.fillStyle = dim; ctx.font = "600 22px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 122, 150);
  data.forEach(([label, value], i) => {
    const shown = value * Math.min(1, p * 1.6 - i * 0.12);
    const w = Math.max(0, shown * 880);
    const y = 250 + i * 78;
    ctx.fillStyle = i === 2 ? accent : "rgba(61,220,151,.55)";
    ctx.fillRect(300, y, w, 44);
    ctx.fillStyle = ink; ctx.font = "700 28px system-ui, sans-serif";
    ctx.fillText(label, 140, y + 32);
    ctx.fillStyle = accent; ctx.font = "700 26px ui-monospace, monospace";
    ctx.fillText(Math.round(shown * 100) + "%", 316 + w, y + 32);
  });
  const target = Number(String(${JSON.stringify(metric)}).replace(/[^0-9.]/g, "")) || 10;
  const counted = Math.round(target * p);
  ctx.fillStyle = ink; ctx.font = "900 120px ui-monospace, monospace";
  ctx.fillText(String(counted), 120, 660);
  ctx.fillStyle = dim; ctx.font = "600 24px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 122, 690);
};`),
};

/** 杂志拼贴：撕边色纸、胶带、衬线大标题。 */
const editorialCollage: StylePack = {
  id: "editorial-collage",
  name: "杂志拼贴",
  tech: "canvas2d",
  signals: ["撕边色纸", "胶带条", "衬线大标题压图", "纸面颗粒"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const paper = "#efe6d6", ink = "#2b2723", accents = ["#c46a4a", "#e6c98a", "#8d9b7c"];
const torn = (x, y, w, h, seed) => {
  const rnd = (i) => Math.abs(Math.sin((i + seed) * 12.9898) * 43758.5453) % 1;
  ctx.beginPath(); ctx.moveTo(x + rnd(1) * 12, y + rnd(2) * 10);
  for (let i = 0; i <= 8; i++) ctx.lineTo(x + (w * i) / 8, y + rnd(10 + i) * 12);
  for (let i = 0; i <= 6; i++) ctx.lineTo(x + w - rnd(20 + i) * 12, y + (h * i) / 6);
  for (let i = 0; i <= 8; i++) ctx.lineTo(x + w - (w * i) / 8, y + h - rnd(30 + i) * 12);
  for (let i = 0; i <= 6; i++) ctx.lineTo(x + rnd(40 + i) * 12, y + h - (h * i) / 6);
  ctx.closePath();
};
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 1600; i++) {
    const x = (i * 97) % W, y = (i * 53) % H;
    ctx.fillStyle = "rgba(43,39,35,.045)"; ctx.fillRect(x, y, 2, 2);
  }
  ctx.fillStyle = accents[0]; torn(90 + p * 40, 150, 420, 380, 3); ctx.fill();
  ctx.fillStyle = accents[1]; torn(360, 300 - p * 30, 380, 300, 11); ctx.fill();
  ctx.fillStyle = accents[2]; torn(700, 120, 320, 420, 21); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.save(); ctx.translate(220, 132); ctx.rotate(-0.12); ctx.fillRect(0, 0, 200, 34); ctx.restore();
  ctx.save(); ctx.translate(760, 470); ctx.rotate(0.08); ctx.fillRect(0, 0, 190, 30); ctx.restore();
  ctx.fillStyle = ink; ctx.font = "800 92px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 96, 620);
  ctx.font = "italic 600 34px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 100, 672);
  ctx.font = "700 64px Georgia, serif";
  ctx.fillText(${JSON.stringify(metric)}, 900, 330);
  ctx.font = "600 20px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 904, 372);
};`),
};

/** 扁平矢量：世界坐标系 + 视口相机（缩放用对数插值）。 */
const flatVector: StylePack = {
  id: "flat-vector",
  name: "扁平矢量",
  tech: "canvas2d",
  signals: ["世界坐标 + 视口相机", "对数插值缩放", "纯平涂无渐变", "几何角色"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const sky = "#cfe6f2", ground = "#8fbf9f", sun = "#f4b860", ink = "#20323a";
const lerp = (a, b, t) => a + (b - a) * t;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  const zoom = Math.exp(lerp(Math.log(1), Math.log(1.9), p));
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2, H / 2); ctx.scale(zoom, zoom); ctx.translate(-W / 2, -H / 2);
  ctx.fillStyle = ground; ctx.beginPath();
  ctx.moveTo(-200, 520); ctx.quadraticCurveTo(W / 2, 400 - p * 40, W + 200, 520); ctx.lineTo(W + 200, H + 200);
  ctx.lineTo(-200, H + 200); ctx.closePath(); ctx.fill();
  ctx.fillStyle = sun; ctx.beginPath(); ctx.arc(980 - p * 60, 190 + p * 30, 70, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 7; i++) {
    const x = 90 + i * 170, h = 150 + (i % 3) * 90;
    ctx.fillStyle = i % 2 ? "#5f9e86" : "#6fae74";
    ctx.fillRect(x, 520 - h, 96, h);
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.fillRect(x + 18, 520 - h + 26, 26, 26);
  }
  ctx.fillStyle = ink;
  const bx = lerp(240, 880, p);
  ctx.beginPath(); ctx.arc(bx, 470, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(bx - 28, 502, 56, 86);
  ctx.restore();
  ctx.fillStyle = ink; ctx.font = "900 64px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 70, 110);
  ctx.font = "600 26px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 72, 152);
  ctx.font = "800 44px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(metric)}, 1040, 110);
  ctx.font = "500 20px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 1042, 142);
};`),
};

/** 国潮：云纹回纹平铺、朱红描金、竖排标题、印章。 */
const guochao: StylePack = {
  id: "guochao",
  name: "国潮",
  tech: "canvas2d",
  signals: ["云纹与回纹单元平铺", "朱红描金", "竖排标题", "方形印章"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const red = "#b3261e", gold = "#d8a13a", rice = "#f6efe0", ink = "#2a1d1a";
const cloud = (x, y, s) => {
  ctx.beginPath();
  for (let i = 0; i < 3; i++) ctx.arc(x + i * s * 0.55, y, s * 0.5 - i * s * 0.08, Math.PI, TAU);
  ctx.lineTo(x + s * 1.5, y + s * 0.34); ctx.lineTo(x, y + s * 0.34); ctx.closePath();
};
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = red; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(216,161,58,.45)"; ctx.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    const y = 80 + i * 110;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 40) { const yy = y + ((x / 40) % 2 ? 0 : 14); x === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy); }
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(216,161,58,.85)";
  for (let i = 0; i < 9; i++) { const c = cloud(120 + i * 140 - p * 60, 150 + (i % 3) * 200, 54); ctx.fill(c); }
  ctx.fillStyle = rice; ctx.fillRect(120, 150, 300, 420);
  ctx.strokeStyle = ink; ctx.lineWidth = 6; ctx.strokeRect(120, 150, 300, 420);
  ctx.fillStyle = ink; ctx.font = "700 62px Songti SC, serif"; ctx.textAlign = "center";
  const chars = ${JSON.stringify(title)}.split("");
  chars.forEach((ch, i) => ctx.fillText(ch, 270, 230 + i * 74));
  ctx.textAlign = "left";
  ctx.fillStyle = rice; ctx.font = "600 30px Songti SC, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 470, 300);
  ctx.font = "800 84px Songti SC, serif"; ctx.fillStyle = gold;
  ctx.fillText(${JSON.stringify(metric)}, 470, 400);
  ctx.font = "500 22px system-ui, sans-serif"; ctx.fillStyle = "rgba(246,239,224,.8)";
  ctx.fillText(${JSON.stringify(note)}, 472, 448);
  const stamp = 120 * Math.min(1, p * 2);
  ctx.save(); ctx.translate(1000, 500); ctx.rotate(-0.05);
  ctx.strokeStyle = gold; ctx.lineWidth = 8; ctx.strokeRect(-stamp / 2, -stamp / 2, stamp, stamp);
  ctx.fillStyle = gold; ctx.font = "800 44px Songti SC, serif"; ctx.textAlign = "center";
  if (stamp > 60) ctx.fillText("印", 0, 16);
  ctx.restore(); ctx.textAlign = "left";
};`),
};

/** 粗野动效：巨字、酸性底色、硬切位移、错位色块。 */
const kineticBrutalist: StylePack = {
  id: "kinetic-brutalist",
  name: "粗野动效",
  tech: "canvas2d",
  signals: ["巨字撑满画面", "酸性底色硬切", "错位色块", "无缓动位移"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const acid = "#d8ff00", black = "#0a0a0a", white = "#f5f5f0";
window.renderAt = (t) => {
  const step = Math.floor(t * 6);           // 硬切：每秒 6 拍
  const beat = (t * 6) % 1;
  const palette = [acid, black, white];
  ctx.fillStyle = palette[step % 3]; ctx.fillRect(0, 0, W, H);
  const fg = palette[(step + 1) % 3];
  const shift = Math.round((beat < 0.5 ? 0 : 1)) * 28;
  ctx.fillStyle = fg;
  ctx.font = "900 250px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}.slice(0, 2), -10 + shift, 300);
  ctx.fillText(${JSON.stringify(title)}.slice(2, 4), 620 - shift, 520);
  ctx.fillStyle = palette[step % 3];
  ctx.fillRect(0, 600, W, 120);
  ctx.fillStyle = fg; ctx.font = "800 76px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)} + "  " + ${JSON.stringify(subtitle)}, 24, 686);
  ctx.font = "600 22px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 24, 40);
};`),
};

/** 极简界面：浅底、单一信号色、DOM 排版与弹簧手感。 */
const minimalUi: StylePack = {
  id: "minimal-ui",
  name: "极简界面",
  tech: "dom",
  signals: ["浅色界面留白", "一个信号色", "DOM 排版质量", "弹簧进场"],
  render: ({ title, subtitle, metric, note }) => {
    const spring = "cubic-bezier(.2,1.3,.3,1)";
    return shell("dom", 1280, 720, `
  <div class="card">
    <div class="eyebrow">SAMPLE</div>
    <h1>${title}</h1>
    <p class="sub">${subtitle}</p>
    <div class="row"><span class="metric">${metric}</span><span class="note">${note}</span></div>
    <div class="pill">Canvas + DOM</div>
  </div>`,
  `html, body { background: #f6f7f9; font-family: -apple-system, "PingFang SC", system-ui, sans-serif; }
   .card { position: absolute; left: 96px; top: 120px; width: 800px; padding: 56px 64px; background: #fff;
     border-radius: 28px; box-shadow: 0 24px 80px rgba(16,24,40,.10); }
   .eyebrow { font-size: 13px; letter-spacing: .28em; color: #8b95a1; }
   h1 { margin: 18px 0 10px; font-size: 72px; letter-spacing: -.02em; color: #101828; }
   .sub { margin: 0 0 34px; font-size: 24px; color: #5b6673; }
   .row { display: flex; align-items: baseline; gap: 20px; }
   .metric { font-size: 64px; font-weight: 700; color: #1b6ef3; }
   .note { font-size: 20px; color: #8b95a1; }
   .pill { position: absolute; right: 64px; top: 56px; font-size: 14px; color: #5b6673;
     border: 1px solid #e4e7ec; border-radius: 999px; padding: 8px 16px; }`,
  `window.renderAt = (seconds) => {
     const p = Math.min(1, Math.max(0, seconds / 1.2));
     const card = document.querySelector(".card");
     card.style.transform = "translateY(" + (1 - p) * 26 + "px)";
     card.style.opacity = String(Math.min(1, p * 1.4));
     document.querySelector(".pill").style.opacity = String(Math.max(0, p * 1.6 - .6));
   };
   document.querySelector(".card").style.transition = "transform .5s ${spring}, opacity .4s ease";`);
  },
};

/** 纸艺剪纸：分层 Path2D、层间投影、视差平移。 */
const paperCut: StylePack = {
  id: "paper-cut",
  name: "剪纸",
  tech: "canvas2d",
  signals: ["分层 Path2D", "层间柔投影", "视差平移", "纸质纹理"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const layers = [
  { sky: "#f2e6d0", shapes: [[0, 380, 1280, 340]], shift: 6 },
  { sky: "#e3c9a6", shapes: [[0, 440, 1280, 280]], shift: 14 },
  { sky: "#c99a6a", shapes: [[0, 520, 1280, 200]], shift: 26 },
];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#faf4e8"; ctx.fillRect(0, 0, W, H);
  layers.forEach((layer, li) => {
    const dx = -p * layer.shift;
    ctx.save();
    ctx.shadowColor = "rgba(80,52,30,.35)"; ctx.shadowBlur = 16 + li * 8; ctx.shadowOffsetY = 8 + li * 4;
    ctx.fillStyle = layer.sky;
    ctx.beginPath();
    ctx.moveTo(dx - 60, layer.shapes[0][1]);
    for (let x = -60; x <= W + 60; x += 80) {
      const y = layer.shapes[0][1] + Math.sin((x + li * 90) / 150) * (18 + li * 10);
      ctx.lineTo(x + dx, y);
    }
    ctx.lineTo(W + 60, H + 80); ctx.lineTo(dx - 60, H + 80); ctx.closePath(); ctx.fill();
    ctx.restore();
  });
  // 前景主体：剪影树与圆月
  ctx.save();
  ctx.translate(-p * 40, 0);
  ctx.shadowColor = "rgba(60,40,24,.4)"; ctx.shadowBlur = 22; ctx.shadowOffsetY = 10;
  ctx.fillStyle = "#8a5a34";
  ctx.beginPath(); ctx.moveTo(300, 700); ctx.lineTo(322, 470); ctx.lineTo(344, 700); ctx.closePath(); ctx.fill();
  ctx.beginPath();
  for (let i = 0; i < 5; i++) ctx.arc(322, 430 - i * 26, 70 - i * 9, Math.PI, TAU);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "rgba(216,161,58,.85)";
  ctx.beginPath(); ctx.arc(940 - p * 24, 200, 84, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#4a3524"; ctx.font = "800 76px Songti SC, serif";
  ctx.fillText(${JSON.stringify(title)}, 90, 160);
  ctx.font = "600 28px Songti SC, serif"; ctx.fillStyle = "#7a5a3a";
  ctx.fillText(${JSON.stringify(subtitle)}, 92, 206);
  ctx.font = "800 60px system-ui, sans-serif"; ctx.fillStyle = "#8a5a34";
  ctx.fillText(${JSON.stringify(metric)}, 96, 640);
  ctx.font = "500 22px system-ui, sans-serif"; ctx.fillStyle = "#7a5a3a";
  ctx.fillText(${JSON.stringify(note)}, 98, 676);
};`),
};

/** 一笔线描：单色细线、连续路径、留白。 */
const oneLine: StylePack = {
  id: "one-line",
  name: "一笔线描",
  tech: "canvas2d",
  signals: ["单色细线", "一条连续路径", "大留白", "笔画按进度延长"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#1d2a33";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round";
  const pts = [];
  for (let i = 0; i <= 120; i++) {
    const u = i / 120;
    const x = 140 + u * 1000;
    const y = 430 + Math.sin(u * Math.PI * 2.4) * 110 * (1 - u * 0.35) - u * 40;
    pts.push([x, y]);
  }
  const shown = Math.max(2, Math.floor(pts.length * p));
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < shown; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  const head = pts[shown - 1];
  ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(head[0], head[1], 7, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = ink; ctx.font = "300 82px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 140, 210);
  ctx.font = "300 26px Georgia, serif"; ctx.fillStyle = "rgba(29,42,51,.7)";
  ctx.fillText(${JSON.stringify(subtitle)}, 142, 254);
  ctx.font = "600 22px ui-monospace, monospace"; ctx.fillStyle = ink;
  ctx.fillText(${JSON.stringify(metric)} + " / " + ${JSON.stringify(note)}, 142, 640);
};`),
};


/** 装饰艺术：扇形放射、阶梯几何、金黑对称。 */
const artDeco: StylePack = {
  id: "art-deco", name: "装饰艺术", tech: "canvas2d",
  signals: ["扇形放射线", "阶梯式边框", "金黑对称", "细双线"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const black = "#111014", gold = "#d9b26a", cream = "#f3e6c8";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = black; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(W / 2, 300);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI - Math.PI / 2 + 0.0001;
    ctx.strokeStyle = i % 2 ? "rgba(217,178,106,.68)" : "rgba(217,178,106,.28)";
    ctx.lineWidth = i % 2 ? 3 : 1.2;
    ctx.beginPath(); ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * (220 + p * 160), Math.sin(a) * (220 + p * 160)); ctx.stroke();
  }
  ctx.restore();
  for (let i = 0; i < 4; i++) {
    ctx.strokeStyle = i % 2 ? gold : "rgba(217,178,106,.5)";
    ctx.lineWidth = i % 2 ? 3 : 1;
    ctx.strokeRect(40 + i * 12, 40 + i * 12, W - 80 - i * 24, H - 80 - i * 24);
  }
  ctx.fillStyle = gold; ctx.font = "700 84px Didot, Georgia, serif"; ctx.textAlign = "center";
  ctx.fillText(${JSON.stringify(title)}, W / 2, 520);
  ctx.font = "500 26px Georgia, serif"; ctx.fillStyle = cream;
  ctx.fillText(${JSON.stringify(subtitle)}, W / 2, 566);
  ctx.font = "600 30px Georgia, serif"; ctx.fillStyle = gold;
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, W / 2, 618);
  ctx.textAlign = "left";
};`),
};

/** 数学形变：几何对象连续变形，配坐标轴与公式。 */
const conceptMorph: StylePack = {
  id: "concept-morph", name: "数学形变", tech: "canvas2d",
  signals: ["几何对象连续变形", "可见坐标轴", "公式注释", "等宽数字"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#10202b", accent = "#2f6df6";
const shape = (u, sides) => {
  const n = sides;
  const pts = [];
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2;
    const r = 150;
    const k = Math.cos(Math.PI / n);
    const cx = Math.cos(((a * n) / (Math.PI * 2)) % 1 * Math.PI * 2 - Math.PI / 2);
    const cy = Math.sin(((a * n) / (Math.PI * 2)) % 1 * Math.PI * 2 - Math.PI / 2);
    pts.push([cx * r / Math.max(0.2, k) * (1 - u) + Math.cos(a) * r * u, cy * r / Math.max(0.2, k) * (1 - u) + Math.sin(a) * r * u]);
  }
  return pts;
};
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#f7f9fc"; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(16,32,43,.12)"; ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.strokeStyle = ink; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(60, 560); ctx.lineTo(1220, 560); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(640, 120); ctx.lineTo(640, 660); ctx.stroke();
  const sides = p < 0.5 ? 4 : 3;
  const u = p < 0.5 ? p * 2 : (1 - p) * 2;
  const pts = shape(Math.min(1, u), sides);
  ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.beginPath();
  pts.forEach(([x, y], i) => i ? ctx.lineTo(x + 640, y + 380) : ctx.moveTo(x + 640, y + 380));
  ctx.closePath(); ctx.stroke();
  ctx.fillStyle = "rgba(47,109,246,.10)"; ctx.fill();
  ctx.fillStyle = ink; ctx.font = "700 54px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(title)}, 60, 100);
  ctx.font = "600 24px ui-monospace, monospace"; ctx.fillStyle = accent;
  ctx.fillText("n = " + sides + "   t = " + p.toFixed(2), 62, 138);
  ctx.fillStyle = ink; ctx.font = "800 64px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 1010, 640);
  ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 1012, 674);
};`),
};

/** 线刻版画：按区域安排排线方向与线距，铜版墨色。 */
const copperplate: StylePack = {
  id: "copperplate-engraving", name: "线刻版画", tech: "canvas2d",
  signals: ["区域化排线", "线距随明暗变化", "铜版墨色", "双层边框"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const paper = "#f4ead6", ink = "#241a12";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = ink; ctx.lineWidth = 6; ctx.strokeRect(48, 48, W - 96, H - 96);
  ctx.lineWidth = 1.4; ctx.strokeRect(62, 62, W - 124, H - 124);
  // 拱形主体的排线：线距按半径明暗变化
  for (let i = 0; i < 90; i++) {
    const y = 180 + i * 5;
    const inset = i * 0.7;
    ctx.strokeStyle = "rgba(36,26,18," + (0.20 + (i % 7) * 0.02) + ")";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(240 + inset, y); ctx.lineTo(240 + inset + 420 * Math.min(1, p * 1.4), y); ctx.stroke();
  }
  // 交叉排线阴影
  for (let i = 0; i < 60; i++) {
    const x = 250 + i * 7;
    ctx.strokeStyle = "rgba(36,26,18,.16)"; ctx.beginPath(); ctx.moveTo(x, 620); ctx.lineTo(x + 90, 470); ctx.stroke();
  }
  ctx.strokeStyle = ink; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(640, 380, 190, Math.PI, 0); ctx.stroke();
  ctx.fillStyle = ink; ctx.font = "700 66px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 96, 640);
  ctx.font = "500 24px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 98, 676);
  ctx.textAlign = "right"; ctx.font = "800 74px Georgia, serif";
  ctx.fillText(${JSON.stringify(metric)}, W - 96, 300);
  ctx.font = "500 20px Georgia, serif";
  ctx.fillText(${JSON.stringify(note)}, W - 96, 334);
  ctx.textAlign = "left";
};`),
};

/** 泥金抄本：羊皮纸、金箔、首字母装饰、藤蔓。 */
const illuminated: StylePack = {
  id: "illuminated-manuscript", name: "泥金抄本", tech: "canvas2d",
  signals: ["羊皮纸底", "金箔方框", "首字母装饰", "藤蔓卷草"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const vellum = "#efe0c2", ink = "#3b2a1c", gold = "#c9a227", blue = "#3a5a8c", red = "#9d3b2f";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = vellum; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2200; i++) { ctx.fillStyle = "rgba(120,90,50,.05)"; ctx.fillRect((i * 61) % W, (i * 37) % H, 2, 2); }
  ctx.strokeStyle = blue; ctx.lineWidth = 6; ctx.strokeRect(56, 56, W - 112, H - 112);
  ctx.strokeStyle = gold; ctx.lineWidth = 2; ctx.strokeRect(72, 72, W - 144, H - 144);
  ctx.fillStyle = gold; ctx.globalAlpha = Math.min(1, p * 2);
  ctx.fillRect(110, 190, 210, 300); ctx.globalAlpha = 1;
  ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.strokeRect(110, 190, 210, 300);
  ctx.fillStyle = ink; ctx.font = "700 150px Georgia, serif"; ctx.textAlign = "center";
  ctx.fillText(${JSON.stringify(title)}.slice(0, 1), 215, 400);
  ctx.textAlign = "left";
  // 藤蔓
  ctx.strokeStyle = blue; ctx.lineWidth = 3;
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const u = i / 40, x = 380 + u * 700, y = 250 + k * 110 + Math.sin(u * Math.PI * 2 * (1 + p)) * 26;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  ctx.fillStyle = red; ctx.beginPath(); ctx.arc(1080, 180, 26 * Math.min(1, p * 2), 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = ink; ctx.font = "700 72px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 380, 620);
  ctx.font = "600 30px Georgia, serif"; ctx.fillStyle = red;
  ctx.fillText(${JSON.stringify(metric)} + " — " + ${JSON.stringify(note)}, 382, 664);
};`),
};

/** 绘画：先铺底稿再用笔触整幅重画（固定种子）。 */
const painterly: StylePack = {
  id: "painterly", name: "绘画", tech: "canvas2d",
  signals: ["平涂底稿 + 笔触重画", "固定种子笔触", "可见笔触方向", "色温分层"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
const palette = ["#2f4858", "#7d9d9c", "#c9a66b", "#e0cba8", "#8f5b4f"];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  // 底稿：分层色块
  ctx.fillStyle = "#20323d"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#33525c"; ctx.fillRect(0, 300, W, 220);
  ctx.fillStyle = "#c9a66b"; ctx.fillRect(0, 520, W, 200);
  // 笔触：位置固定，可见度随进度
  const strokes = 2600;
  for (let i = 0; i < strokes; i++) {
    const x = rnd(i + 1) * W, y = rnd(i + 900) * H;
    const len = 6 + rnd(i + 77) * 20;
    const ang = rnd(i + 33) * 0.9 - 0.45;
    const shown = i / strokes <= p ? 1 : 0;
    if (!shown) continue;
    const c = palette[Math.floor(rnd(i + 5) * palette.length)];
    ctx.strokeStyle = c; ctx.globalAlpha = 0.25 + rnd(i + 12) * 0.4;
    ctx.lineWidth = 1.5 + rnd(i + 21) * 2.5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(243,236,222,.94)"; ctx.font = "700 84px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 90, 150);
  ctx.font = "italic 500 30px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 92, 196);
  ctx.font = "800 62px Georgia, serif"; ctx.fillStyle = "#f6f1e4";
  ctx.fillText(${JSON.stringify(metric)}, 92, 660);
  ctx.font = "500 20px Georgia, serif";
  ctx.fillText(${JSON.stringify(note)}, 96, 692);
};`),
};

/** 粒子场：≤5000 粒子 fillRect，位置用固定种子，聚成形状。 */
const particleField: StylePack = {
  id: "particle-field", name: "粒子场", tech: "canvas2d",
  signals: ["数千粒子 fillRect", "固定种子分布", "粒子向目标收拢", "低亮背景"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#05070d"; ctx.fillRect(0, 0, W, H);
  const count = 3600;
  for (let i = 0; i < count; i++) {
    const a0 = rnd(i) * Math.PI * 2, r0 = 240 + rnd(i + 7) * 340;
    const tx = W / 2 + Math.cos(a0) * 250, ty = 380 + Math.sin(a0) * 150;
    const x = W / 2 + Math.cos(a0) * r0 * (1 - p) + (tx - W / 2) * p;
    const y = 380 + Math.sin(a0) * r0 * (1 - p) + (ty - 380) * p;
    const hue = 190 + rnd(i + 3) * 80;
    ctx.fillStyle = "hsla(" + hue + ",85%," + (58 + rnd(i + 9) * 26) + "%," + (0.35 + rnd(i + 11) * 0.5) + ")";
    const s = 1 + rnd(i + 13) * 2.2;
    ctx.fillRect(x, y, s, s);
  }
  ctx.fillStyle = "#eaf2ff"; ctx.font = "700 70px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(title)}, 80, 110);
  ctx.fillStyle = "rgba(234,242,255,.72)"; ctx.font = "500 24px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(subtitle)}, 82, 148);
  ctx.fillStyle = "#7fd0e0"; ctx.font = "800 54px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 80, 660);
  ctx.fillStyle = "rgba(234,242,255,.6)"; ctx.font = "500 18px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 82, 690);
};`),
};

/** 像素游戏：离屏逻辑分辨率 + 整数倍放大，HUD 与角色。 */
const pixelGame: StylePack = {
  id: "pixel-game", name: "像素游戏", tech: "canvas2d",
  signals: ["离屏逻辑分辨率", "整数倍放大", "限定调色板", "HUD 条"],
  render: ({ title, subtitle, metric, note }) => shell("canvas2d", 1280, 720,
    `<canvas id="stage" width="1280" height="720"></canvas>`,
    `#stage { display: block; width: 100%; height: 100%; image-rendering: pixelated; }`,
    `const canvas = document.getElementById("stage"); const ctx = canvas.getContext("2d");
const LW = 256, LH = 144, SCALE = 5;
const low = document.createElement("canvas"); low.width = LW; low.height = LH;
const g = low.getContext("2d");
const pal = ["#0f1b2d", "#1f3a5f", "#3a7ca5", "#7fd0e0", "#f2d399", "#c96f4a", "#f6f2e7"];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  g.fillStyle = pal[0]; g.fillRect(0, 0, LW, LH);
  for (let x = 0; x < LW; x += 16) { g.fillStyle = pal[1]; g.fillRect(x, 96, 16, 48); }
  for (let i = 0; i < 26; i++) { g.fillStyle = i % 3 ? pal[2] : pal[3]; g.fillRect((i * 17) % LW, 30 + (i % 5) * 9, 6, 4); }
  g.fillStyle = pal[4]; g.fillRect(0, 96, LW, 48);
  g.fillStyle = pal[5]; g.fillRect(0, 120, LW, 24);
  // 角色：4×6 像素小人，随进度跳跃
  const px = 30 + p * 120, jump = Math.sin(p * Math.PI) * 26;
  const body = [[2,0],[2,1],[1,2],[2,2],[3,2],[2,3],[1,4],[3,4]];
  body.forEach(([dx, dy]) => { g.fillStyle = pal[6]; g.fillRect(px + dx * 2, 92 - jump + dy * 2, 2, 2); });
  g.fillStyle = pal[3]; g.fillRect(px + 2, 86 - jump, 4, 4);
  // HUD
  g.fillStyle = pal[6]; g.fillRect(6, 6, 70, 10);
  g.fillStyle = pal[0]; g.fillRect(8, 8, 66 * p, 6);
  g.fillStyle = pal[6]; g.fillRect(6, 20, 40, 6);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 1280, 720);
  ctx.drawImage(low, 0, 0, LW, LH, 0, 0, LW * SCALE, LH * SCALE);
  ctx.fillStyle = pal[6]; ctx.font = "700 46px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(title)}, 40, 660);
  ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)} + "  " + ${JSON.stringify(note)}, 44, 692);
};`),
};

/** 橡胶管动画：连续曲线、圆形手套、弹性挤压、放射背景。 */
const rubberHose: StylePack = {
  id: "rubber-hose", name: "橡胶管动画", tech: "canvas2d",
  signals: ["粗细统一描边", "圆形手套", "挤压拉伸", "放射背景"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#17130f", cream = "#f7edd6", red = "#c8402f";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = cream; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(W / 2, 300);
  for (let i = 0; i < 16; i++) {
    ctx.rotate(TAU / 16); ctx.strokeStyle = "rgba(23,19,15,.12)"; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(150, 0); ctx.lineTo(140 + p * 120, 0); ctx.stroke();
  }
  ctx.restore();
  const bounce = Math.abs(Math.sin(p * Math.PI * 2)) * 40;
  const squash = 1 + Math.sin(p * Math.PI * 4) * 0.12;
  ctx.save(); ctx.translate(W / 2, 430 - bounce);
  ctx.strokeStyle = ink; ctx.lineWidth = 8; ctx.lineCap = "round";
  ctx.beginPath(); ctx.ellipse(0, 0, 80 / squash, 90 * squash, 0, 0, TAU); ctx.stroke();
  ctx.fillStyle = red; ctx.beginPath(); ctx.ellipse(0, 0, 74 / squash, 84 * squash, 0, 0, TAU); ctx.fill();
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(side * 60, -10);
    ctx.quadraticCurveTo(side * 130, -60 + bounce * 0.4, side * 170, -20); ctx.lineWidth = 10; ctx.stroke();
    ctx.fillStyle = cream; ctx.beginPath(); ctx.arc(side * 176, -20, 22, 0, TAU); ctx.fill(); ctx.stroke();
  }
  ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(-24, -14, 8, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(24, -14, 8, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.fillStyle = ink; ctx.font = "800 76px system-ui, sans-serif"; ctx.textAlign = "center";
  ctx.fillText(${JSON.stringify(title)}, W / 2, 150);
  ctx.font = "600 28px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(subtitle)}, W / 2, 192);
  ctx.font = "800 50px system-ui, sans-serif"; ctx.fillStyle = red;
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, W / 2, 660);
  ctx.textAlign = "left";
};`),
};

/** 彩绘玻璃：扇形分片、粗铅条、透光。 */
const stainedGlass: StylePack = {
  id: "stained-glass", name: "彩绘玻璃", tech: "canvas2d",
  signals: ["扇形玻璃分片", "粗铅条接缝", "透光渐变", "共享边界"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const lead = "#1c1a1e";
const hues = ["#2f5d8c", "#c8433a", "#d8a13a", "#3f7d5a", "#7a4b8f", "#c96a2f"];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#0d0c10"; ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = 380;
  const rings = [130, 250, 380];
  rings.forEach((r, ri) => {
    const wedges = 10 + ri * 4;
    for (let i = 0; i < wedges; i++) {
      const a0 = (i / wedges) * TAU + ri * 0.15, a1 = ((i + 1) / wedges) * TAU + ri * 0.15;
      const inner = ri === 0 ? 0 : rings[ri - 1];
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a0) * inner, cy + Math.sin(a0) * inner);
      ctx.arc(cx, cy, r, a0, a1); ctx.arc(cx, cy, inner, a1, a0, true); ctx.closePath();
      const grad = ctx.createRadialGradient(cx, cy, inner, cx, cy, r);
      const base = hues[(i + ri * 2) % hues.length];
      grad.addColorStop(0, base + "cc"); grad.addColorStop(1, base + "55");
      ctx.fillStyle = grad; ctx.fill();
      ctx.strokeStyle = lead; ctx.lineWidth = 6; ctx.stroke();
    }
  });
  ctx.globalAlpha = 0.18 + p * 0.5;
  const glow = ctx.createRadialGradient(cx, cy, 20, cx, cy, 520);
  glow.addColorStop(0, "rgba(255,240,200,.9)"); glow.addColorStop(1, "rgba(255,240,200,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
  ctx.fillStyle = "#f6ecd9"; ctx.font = "700 64px Georgia, serif"; ctx.textAlign = "center";
  ctx.fillText(${JSON.stringify(title)}, cx, 120);
  ctx.font = "500 24px Georgia, serif"; ctx.fillStyle = "#e5d6bd";
  ctx.fillText(${JSON.stringify(subtitle)}, cx, 158);
  ctx.font = "700 34px Georgia, serif"; ctx.fillStyle = "#f2c76a";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, cx, 690);
  ctx.textAlign = "left";
};`),
};

/** 终端 ASCII：固定字符网格，用字符密度表现图形。 */
const terminalAscii: StylePack = {
  id: "terminal-ascii", name: "终端 ASCII", tech: "canvas2d",
  signals: ["固定字符网格", "字符密度映射", "等宽对齐", "光标闪烁"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const fg = "#7bf1a8", dim = "rgba(123,241,168,.55)";
const cols = 96, rows = 40, cw = W / cols, ch = H / rows;
const ramp = " .:-=+*#%@";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#06090a"; ctx.fillRect(0, 0, W, H);
  ctx.font = "600 " + Math.floor(ch) + "px ui-monospace, monospace";
  ctx.textBaseline = "top";
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c - cols / 2) / (cols / 2), y = (r - rows / 2) / (rows / 2);
      const dist = Math.sqrt(x * x + y * y);
      const wave = Math.sin(dist * 9 - p * 6) * 0.5 + 0.5;
      const level = Math.max(0, wave - dist * 0.55);
      const glyph = ramp[Math.min(ramp.length - 1, Math.floor(level * ramp.length))];
      if (glyph === " ") continue;
      ctx.fillStyle = level > 0.6 ? fg : dim;
      ctx.fillText(glyph, c * cw, r * ch);
    }
  }
  ctx.fillStyle = fg; ctx.font = "700 40px ui-monospace, monospace";
  ctx.fillText("> " + ${JSON.stringify(title)}, 28, 26);
  ctx.fillStyle = dim; ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(subtitle)}, 30, 78);
  ctx.fillText(${JSON.stringify(metric)} + " // " + ${JSON.stringify(note)}, 30, H - 60);
  if (Math.floor(t * 2) % 2 === 0) ctx.fillStyle = fg, ctx.fillRect(30 + 12 * (${JSON.stringify(note)}.length + 6), H - 62, 12, 22);
};`),
};


/** 80 年代赛璐璐：手绘背景 + 硬边色块角色 + 摄影台横移。 */
const celAnime: StylePack = {
  id: "cel-anime-80s", name: "80 年代赛璐璐", tech: "canvas2d",
  signals: ["手绘背景层", "角色硬边色块", "关键姿态", "摄影台横移"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const skyTop = "#1b2a6b", skyLow = "#e0663f", hill = "#2f4d3f", cel = "#f2c7a0", hair = "#2b2140";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  const camX = -40 + p * 80;                      // 摄影台横移
  ctx.save(); ctx.translate(-camX, 0);
  const sky = ctx.createLinearGradient(0, 0, 0, 480);
  sky.addColorStop(0, skyTop); sky.addColorStop(1, skyLow);
  ctx.fillStyle = sky; ctx.fillRect(-80, 0, W + 160, H);
  ctx.fillStyle = "rgba(255,214,170,.55)";
  ctx.beginPath(); ctx.arc(880, 300, 70, 0, TAU); ctx.fill();
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = ["#22375a", "#2b4560", "#31513f"][i];
    ctx.beginPath(); ctx.moveTo(-80, 520 - i * 30);
    for (let x = -80; x <= W + 80; x += 60) ctx.lineTo(x, 470 - i * 40 + Math.sin(x / 180 + i) * 40);
    ctx.lineTo(W + 80, H + 80); ctx.lineTo(-80, H + 80); ctx.closePath(); ctx.fill();
  }
  // 角色：硬边色块 + 一条阴影边
  const bob = Math.sin(p * Math.PI) * 10;
  ctx.translate(560, 520 - bob);
  ctx.fillStyle = cel; ctx.beginPath(); ctx.ellipse(0, -150, 46, 54, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = hair; ctx.beginPath(); ctx.arc(0, -176, 50, Math.PI, TAU); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-50, -176); ctx.quadraticCurveTo(-64, -120, -40, -110);
  ctx.quadraticCurveTo(-54, -160, -30, -176); ctx.fill();
  ctx.fillStyle = "#3f6fa8"; ctx.beginPath(); ctx.moveTo(-40, -96); ctx.lineTo(40, -96);
  ctx.lineTo(54, 60); ctx.lineTo(-54, 60); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(20,24,40,.28)"; ctx.beginPath(); ctx.moveTo(40, -96); ctx.lineTo(54, 60);
  ctx.lineTo(20, 60); ctx.lineTo(22, -96); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#2b2140"; ctx.fillRect(-30, 60, 20, 70); ctx.fillRect(10, 60, 20, 70);
  ctx.restore();
  ctx.fillStyle = "#fff4e2"; ctx.font = "700 58px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 60, 96);
  ctx.font = "500 24px system-ui, sans-serif"; ctx.fillStyle = "rgba(255,244,226,.82)";
  ctx.fillText(${JSON.stringify(subtitle)}, 62, 132);
  ctx.font = "800 46px system-ui, sans-serif"; ctx.fillStyle = "#ffd6aa";
  ctx.fillText(${JSON.stringify(metric)}, 1120, 96);
  ctx.font = "500 18px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 1122, 124);
};`),
};

/** 蜡笔绘本：12fps 步进 + boiling 线条 + 蜡笔笔触。 */
const crayonStorybook: StylePack = {
  id: "crayon-storybook", name: "蜡笔绘本", tech: "canvas2d",
  signals: ["12fps 步进", "boiling 抖动线", "蜡笔笔触", "纸纹"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
const paper = "#f8f2e2";
window.renderAt = (seconds) => {
  const stepped = Math.floor(seconds * 12) / 12;   // 12fps 步进
  const boil = Math.floor(seconds * 12);           // 每步抖动一次
  const p = Math.min(1, Math.max(0, stepped / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 1400; i++) { ctx.fillStyle = "rgba(150,120,80,.05)"; ctx.fillRect((i * 71) % W, (i * 43) % H, 3, 2); }
  const wobble = (i) => (rnd(i + boil * 7) - 0.5) * 5;
  // 太阳：蜡笔圆环反复描
  for (let r = 0; r < 5; r++) {
    ctx.strokeStyle = "rgba(230,150,60," + (0.25 + r * 0.12) + ")"; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(980, 200, 86 + r * 2, 0, TAU); ctx.stroke();
  }
  // 草地：蜡笔短笔触
  for (let i = 0; i < 420; i++) {
    const x = rnd(i + 3) * W, y = 460 + rnd(i + 9) * 260;
    ctx.strokeStyle = "rgba(90,140,80,.55)"; ctx.lineWidth = 3 + rnd(i + 5) * 2;
    ctx.beginPath(); ctx.moveTo(x + wobble(i), y); ctx.lineTo(x + wobble(i + 1) + 6, y - 10 - rnd(i) * 12); ctx.stroke();
  }
  // 主角：歪扭轮廓的小人
  ctx.strokeStyle = "#5a4030"; ctx.lineWidth = 7; ctx.lineCap = "round";
  const bx = 360 + p * 60;
  ctx.beginPath(); ctx.arc(bx, 330, 46 + wobble(2) * 0.4, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(bx, 376); ctx.lineTo(bx + wobble(3), 470); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(bx - 40, 410); ctx.lineTo(bx + 40, 404); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(bx, 470); ctx.lineTo(bx - 26, 520); ctx.moveTo(bx, 470); ctx.lineTo(bx + 28, 520); ctx.stroke();
  ctx.fillStyle = "#5a4030"; ctx.font = "700 66px Kaiti SC, Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 80, 120);
  ctx.font = "500 26px Kaiti SC, Georgia, serif"; ctx.fillStyle = "rgba(90,64,48,.8)";
  ctx.fillText(${JSON.stringify(subtitle)}, 82, 158);
  ctx.font = "800 54px Kaiti SC, Georgia, serif"; ctx.fillStyle = "#c96a3a";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 82, 690);
};`),
};

/** 透光皮影：染色皮革、镂空纹样、背光幕布、关节动作。 */
const shadowPuppet: StylePack = {
  id: "shadow-puppet", name: "透光皮影", tech: "canvas2d",
  signals: ["背光幕布", "染色半透皮革", "镂空纹样", "关节铰接"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  const glow = ctx.createRadialGradient(W / 2, 360, 60, W / 2, 360, 620);
  glow.addColorStop(0, "#f6e2b0"); glow.addColorStop(0.55, "#dcae6a"); glow.addColorStop(1, "#8a4f2a");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(600, 380); ctx.rotate(-0.06 + p * 0.12);
  const leather = "rgba(120,36,26,.86)";
  // 躯干 + 镂空纹
  ctx.fillStyle = leather;
  ctx.beginPath(); ctx.moveTo(-46, -150); ctx.lineTo(46, -150); ctx.lineTo(64, 60); ctx.lineTo(-64, 60); ctx.closePath(); ctx.fill();
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(0, -120 + i * 34, 7, 0, TAU); ctx.fill(); }
  ctx.globalCompositeOperation = "source-over";
  // 头 + 冠
  ctx.beginPath(); ctx.arc(0, -186, 42, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-30, -214); ctx.lineTo(0, -256); ctx.lineTo(30, -214); ctx.closePath(); ctx.fill();
  // 铰接双臂（肘部转动）
  const arm = Math.sin(p * Math.PI * 2) * 0.5;
  for (const side of [-1, 1]) {
    ctx.save(); ctx.translate(side * 46, -130); ctx.rotate(side * arm);
    ctx.fillRect(0, -8, side * 96, 16);
    ctx.save(); ctx.translate(side * 96, 0); ctx.rotate(side * 0.5);
    ctx.fillRect(0, -7, side * 84, 14); ctx.restore(); ctx.restore();
  }
  ctx.restore();
  // 操纵杆
  ctx.strokeStyle = "rgba(60,30,20,.55)"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(600, 430); ctx.lineTo(600, 700); ctx.stroke();
  ctx.fillStyle = "#3a1c14"; ctx.beginPath(); ctx.arc(600, 700, 10, 0, TAU); ctx.fill();
  ctx.fillStyle = "#2f140f"; ctx.font = "700 64px Kaiti SC, serif";
  ctx.fillText(${JSON.stringify(title)}, 70, 110);
  ctx.font = "500 26px Kaiti SC, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 72, 150);
  ctx.font = "800 50px Kaiti SC, serif";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 72, 680);
};`),
};

/** 浮世绘：主版墨线、平涂套色、斜向构图、印章。 */
const ukiyoE: StylePack = {
  id: "ukiyo-e", name: "浮世绘", tech: "canvas2d",
  signals: ["主版墨线", "分版平涂套色", "斜向构图", "朱印与题签"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const washi = "#f1e4c8", sumi = "#22201d", indigo = "#2c4a6b", vermilion = "#b23a2f", ochre = "#c99a4b";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = washi; ctx.fillRect(0, 0, W, H);
  // 大浪（斜向）
  ctx.fillStyle = indigo;
  ctx.beginPath(); ctx.moveTo(-40, 620);
  for (let x = -40; x <= 900; x += 40) {
    const u = (x + 40) / 940;
    ctx.lineTo(x, 560 - Math.sin(u * Math.PI * 1.4) * 210 * (0.5 + p * 0.5));
  }
  ctx.lineTo(900, H + 40); ctx.lineTo(-40, H + 40); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = washi; ctx.lineWidth = 3;
  for (let i = 0; i < 7; i++) {
    ctx.beginPath();
    for (let x = -40; x <= 880; x += 30) {
      const u = (x + 40) / 920;
      ctx.lineTo(x, 560 - Math.sin(u * Math.PI * 1.4) * (180 - i * 18) * (0.5 + p * 0.5) + i * 14);
    }
    ctx.stroke();
  }
  // 远山与日轮
  ctx.fillStyle = "#7c8d6a";
  ctx.beginPath(); ctx.moveTo(760, 520); ctx.lineTo(980, 300); ctx.lineTo(1200, 520); ctx.closePath(); ctx.fill();
  ctx.fillStyle = vermilion; ctx.beginPath(); ctx.arc(1050, 220, 62, 0, TAU); ctx.fill();
  // 主版墨线框与题签
  ctx.strokeStyle = sumi; ctx.lineWidth = 2; ctx.strokeRect(56, 56, W - 112, H - 112);
  ctx.fillStyle = washi; ctx.fillRect(84, 84, 300, 108);
  ctx.strokeStyle = sumi; ctx.strokeRect(84, 84, 300, 108);
  ctx.fillStyle = sumi; ctx.font = "700 46px Songti SC, serif";
  ctx.fillText(${JSON.stringify(title)}, 104, 140);
  ctx.font = "500 22px Songti SC, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 106, 176);
  ctx.fillStyle = vermilion; ctx.fillRect(1120, 600, 78, 78);
  ctx.fillStyle = washi; ctx.font = "700 30px Songti SC, serif"; ctx.textAlign = "center";
  ctx.fillText("印", 1159, 652); ctx.textAlign = "left";
  ctx.fillStyle = sumi; ctx.font = "600 28px Songti SC, serif";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 500, 680);
};`),
};

/** 白板解说：按顺序画出的路径、箭头与标注，绘制顺序就是解释顺序。 */
const whiteboard: StylePack = {
  id: "whiteboard-explainer", name: "白板手绘解说", tech: "canvas2d",
  signals: ["绘制顺序即解释顺序", "手绘箭头连接旧图", "标注逐条出现", "白板笔触"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const marker = "#1f2a36", accent = "#2f6df6", warm = "#d2542f";
const drawPath = (pts, upto) => {
  const total = pts.length - 1, shown = Math.max(2, Math.floor(pts.length * upto));
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < shown; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  return pts[Math.min(pts.length - 1, shown - 1)];
};
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#fbfbfb"; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = marker; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round";
  // 1) 先画方框（0–0.35）
  const box = 0.35;
  ctx.strokeRect(120, 260, 300, 180);
  ctx.globalAlpha = p < box ? 1 : 1;
  // 2) 再画第二条（0.3–0.65），用箭头连旧图
  const second = Math.min(1, Math.max(0, (p - 0.3) / 0.35));
  ctx.strokeStyle = accent;
  ctx.strokeRect(720, 240, 300, 200 * Math.min(1, second + 0.2));
  if (second > 0.2) {
    ctx.beginPath(); ctx.moveTo(424, 350); ctx.lineTo(716, 340); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(716, 340); ctx.lineTo(700, 330); ctx.moveTo(716, 340); ctx.lineTo(700, 350); ctx.stroke();
  }
  // 3) 标注（0.55 起）
  const third = Math.min(1, Math.max(0, (p - 0.55) / 0.45));
  ctx.strokeStyle = warm;
  const pts = []; for (let i = 0; i <= 60; i++) { const u = i / 60; pts.push([1020 + u * 180, 250 + Math.sin(u * Math.PI * 2) * 60]); }
  const head = drawPath(pts, third);
  if (third > 0.1) { ctx.fillStyle = warm; ctx.beginPath(); ctx.arc(head[0], head[1], 7, 0, TAU); ctx.fill(); }
  ctx.fillStyle = marker; ctx.font = "700 60px Kaiti SC, Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 118, 150);
  ctx.font = "500 26px Kaiti SC, Georgia, serif"; ctx.fillStyle = "rgba(31,42,54,.72)";
  ctx.fillText(${JSON.stringify(subtitle)}, 120, 190);
  ctx.fillStyle = accent; ctx.font = "800 44px Kaiti SC, Georgia, serif";
  ctx.fillText(${JSON.stringify(metric)}, 122, 660);
  ctx.fillStyle = "rgba(31,42,54,.6)"; ctx.font = "500 20px Kaiti SC, Georgia, serif";
  ctx.fillText(${JSON.stringify(note)}, 210, 660);
};`),
};

/** ASCII 终端（绿磷 CRT）：网格字符 + 扫描线 + 弧面暗角。 */
const asciiCrt: StylePack = {
  id: "ascii-crt", name: "ASCII 终端", tech: "canvas2d",
  signals: ["绿磷字符网格", "扫描线", "弧面暗角", "光标"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const green = "#5dff9b", dim = "rgba(93,255,155,.45)";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#03120a"; ctx.fillRect(0, 0, W, H);
  ctx.font = "600 18px ui-monospace, monospace"; ctx.textBaseline = "top";
  // 字符画面：标题用字符组成的大字块
  const big = ${JSON.stringify(title)}.toUpperCase();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 46; col++) {
      const wave = Math.sin(col * 0.2 + p * 4 + row * 0.4) * 0.5 + 0.5;
      if (wave < 0.55) continue;
      ctx.fillStyle = wave > 0.8 ? green : dim;
      ctx.fillText(wave > 0.8 ? "#" : "+", 60 + col * 18, 120 + row * 22);
    }
  }
  ctx.fillStyle = green; ctx.font = "700 22px ui-monospace, monospace";
  ctx.fillText("> " + big, 60, 60);
  ctx.fillStyle = dim; ctx.font = "500 18px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(subtitle)}, 62, 340);
  ctx.fillText(${JSON.stringify(metric)} + " :: " + ${JSON.stringify(note)}, 62, 380);
  // 进度条字符
  const cells = 40, filled = Math.round(cells * p);
  ctx.fillStyle = dim;
  ctx.fillText("[" + "#".repeat(filled) + ".".repeat(cells - filled) + "]", 62, 430);
  // 光标
  if (Math.floor(t * 2) % 2 === 0) { ctx.fillStyle = green; ctx.fillRect(64 + 27 * 18, 470, 12, 20); }
  // 扫描线与暗角
  ctx.fillStyle = "rgba(0,0,0,.22)";
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
  const vig = ctx.createRadialGradient(W / 2, H / 2, 240, W / 2, H / 2, 760);
  vig.addColorStop(0, "rgba(0,0,0,0)"); vig.addColorStop(1, "rgba(0,0,0,.72)");
  ctx.fillStyle = vig; ctx.fillRect(0, 0, W, H);
};`),
};

/** 倒计时：数字倒数，节奏逐步收紧。 */
const countdown: StylePack = {
  id: "countdown", name: "倒计时", tech: "canvas2d",
  signals: ["数字逐秒倒数", "节奏收紧", "脉冲光圈", "进度刻度"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
window.renderAt = (t) => {
  const total = 5;
  const clamped = Math.min(total, Math.max(0, t));
  const value = Math.max(1, Math.ceil(total - clamped));
  const phase = (clamped % 1);
  const urgency = 1 - value / total;
  ctx.fillStyle = "#0c0c0f"; ctx.fillRect(0, 0, W, H);
  const pulse = 1 + Math.sin(phase * Math.PI) * (0.06 + urgency * 0.12);
  ctx.save(); ctx.translate(W / 2, 340); ctx.scale(pulse, pulse);
  ctx.strokeStyle = "rgba(230,60,50," + (0.5 + urgency * 0.5) + ")";
  ctx.lineWidth = 8;
  ctx.beginPath(); ctx.arc(0, 0, 190, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - clamped / total)); ctx.stroke();
  ctx.font = "900 260px system-ui, sans-serif"; ctx.textAlign = "center";
  ctx.fillStyle = value <= 2 ? "#ff4b3e" : "#f4f2ee";
  ctx.fillText(String(value), 0, 92);
  ctx.restore(); ctx.textAlign = "left";
  ctx.fillStyle = "#f4f2ee"; ctx.font = "700 44px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 66, 84);
  ctx.fillStyle = "rgba(244,242,238,.6)"; ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(subtitle)} + " · " + ${JSON.stringify(note)}, 68, 118);
  for (let i = 0; i < total; i++) {
    ctx.fillStyle = i < Math.floor(clamped) ? "#ff4b3e" : "rgba(244,242,238,.22)";
    ctx.fillRect(66 + i * 64, 660, 52, 8);
  }
  ctx.fillStyle = "rgba(244,242,238,.6)"; ctx.font = "600 22px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 66 + total * 64 + 20, 670);
};`),
};

/** 新闻字幕：规范字幕条、标题卡、台标。 */
const captionNews: StylePack = {
  id: "caption-news", name: "新闻字幕", tech: "canvas2d",
  signals: ["规范字幕条", "标题卡", "台标", "滚动条"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const navy = "#0d2a4a", red = "#c8102e", white = "#f7f9fc";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  // 新闻画面底：抽象演播室
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#12385c"); grad.addColorStop(1, "#061a2e");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 26; i++) { ctx.fillStyle = "rgba(120,180,230,.10)"; ctx.fillRect(80 + i * 46, 120 + (i % 5) * 42, 2, 260); }
  // 主标题卡
  ctx.fillStyle = navy; ctx.fillRect(80, 250, 760 * Math.min(1, p * 1.6), 150);
  ctx.fillStyle = red; ctx.fillRect(80, 250, 12, 150);
  ctx.fillStyle = white; ctx.font = "800 62px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 116, 320);
  ctx.font = "500 26px system-ui, sans-serif"; ctx.fillStyle = "rgba(247,249,252,.86)";
  ctx.fillText(${JSON.stringify(subtitle)}, 118, 362);
  // 数据角标
  ctx.fillStyle = red; ctx.fillRect(1080, 250, 120, 74);
  ctx.fillStyle = white; ctx.font = "800 40px system-ui, sans-serif"; ctx.textAlign = "center";
  ctx.fillText(${JSON.stringify(metric)}, 1140, 302); ctx.textAlign = "left";
  // 底部字幕条（滑入）
  const barIn = Math.min(1, Math.max(0, (p - 0.35) / 0.4));
  ctx.fillStyle = "rgba(6,16,28,.92)";
  ctx.fillRect(0, 600 + (1 - barIn) * 120, W, 70);
  ctx.fillStyle = red; ctx.fillRect(40, 616 + (1 - barIn) * 120, 8, 36);
  ctx.fillStyle = white; ctx.font = "600 30px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 64, 642 + (1 - barIn) * 120);
  // 滚动条
  ctx.fillStyle = "rgba(200,16,46,.9)"; ctx.fillRect(0, 676, W, 6);
  for (let i = 0; i < 30; i++) {
    const x = ((i * 90 + p * 900) % (W + 200)) - 100;
    ctx.fillStyle = "rgba(247,249,252,.5)"; ctx.fillRect(x, 688, 46, 6);
  }
  // 台标
  ctx.fillStyle = "rgba(247,249,252,.9)"; ctx.font = "800 26px system-ui, sans-serif";
  ctx.fillText("LUMO", 40, 60);
  ctx.fillStyle = red; ctx.fillRect(40, 70, 96, 4);
};`),
};

/** 数据可视化：折线增长、目标线、趋势标注。 */
const dataviz: StylePack = {
  id: "dataviz", name: "数据可视化", tech: "canvas2d",
  signals: ["折线随进度增长", "目标参考线", "趋势标注", "等宽刻度"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#0f172a", grid = "rgba(15,23,42,.10)", accent = "#2563eb", good = "#16a34a";
const series = [12, 18, 15, 26, 34, 31, 44, 58, 62, 78];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  const x0 = 120, y0 = 600, x1 = 1180, y1 = 180;
  ctx.strokeStyle = grid; ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) { const y = y0 - ((y0 - y1) * i) / 5; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); }
  ctx.strokeStyle = ink; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x0, y1 - 20); ctx.lineTo(x0, y0); ctx.lineTo(x1 + 20, y0); ctx.stroke();
  ctx.strokeStyle = "rgba(22,163,74,.6)"; ctx.setLineDash([8, 8]);
  ctx.beginPath(); ctx.moveTo(x0, 300); ctx.lineTo(x1, 300); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = good; ctx.font = "600 18px ui-monospace, monospace";
  ctx.fillText("目标 60", x1 - 90, 288);
  const shown = Math.max(2, Math.floor(series.length * p));
  ctx.strokeStyle = accent; ctx.lineWidth = 4; ctx.beginPath();
  for (let i = 0; i < shown; i++) {
    const x = x0 + ((x1 - x0) * i) / (series.length - 1);
    const y = y0 - ((y0 - y1) * series[i]) / 100;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
  for (let i = 0; i < shown; i++) {
    const x = x0 + ((x1 - x0) * i) / (series.length - 1);
    const y = y0 - ((y0 - y1) * series[i]) / 100;
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(x, y, 7, 0, TAU); ctx.fill();
    ctx.strokeStyle = accent; ctx.lineWidth = 3; ctx.stroke();
  }
  ctx.fillStyle = ink; ctx.font = "800 52px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 120, 110);
  ctx.font = "500 22px system-ui, sans-serif"; ctx.fillStyle = "rgba(15,23,42,.6)";
  ctx.fillText(${JSON.stringify(subtitle)}, 122, 142);
  ctx.fillStyle = accent; ctx.font = "800 64px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 1020, 110);
  ctx.fillStyle = "rgba(15,23,42,.55)"; ctx.font = "500 18px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 1022, 138);
};`),
};

/** 简报板：软木、图钉、便签、红绳连线。 */
const briefingBoard: StylePack = {
  id: "briefing-board", name: "简报板", tech: "canvas2d",
  signals: ["软木底板", "图钉固定便签", "红绳连线", "手写标注"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
const cards = [[210, 250, -0.06], [560, 320, 0.05], [880, 230, -0.03]];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#a9784a"; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    const x = rnd(i) * W, y = rnd(i + 7) * H;
    ctx.fillStyle = "rgba(90,58,32," + (0.05 + rnd(i + 3) * 0.12) + ")";
    ctx.fillRect(x, y, 2 + rnd(i + 5) * 4, 2);
  }
  // 便签
  cards.forEach(([x, y, rot], i) => {
    const appear = Math.min(1, Math.max(0, p * 3 - i));
    if (appear <= 0) return;
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.globalAlpha = appear;
    ctx.fillStyle = "#fdf3c9"; ctx.fillRect(0, 0, 190, 150);
    ctx.fillStyle = "rgba(0,0,0,.08)"; ctx.fillRect(6, 6, 190, 150);
    ctx.fillStyle = "#fdf3c9"; ctx.fillRect(0, 0, 190, 150);
    ctx.fillStyle = "#3a2f22"; ctx.font = "600 19px Kaiti SC, serif";
    ctx.fillText(["脚本", "分镜", "成片"][i], 18, 40);
    ctx.font = "500 15px Kaiti SC, serif"; ctx.fillStyle = "rgba(58,47,34,.65)";
    ctx.fillText("Lumo 工作流", 18, 70);
    // 图钉
    ctx.fillStyle = "#c8402f"; ctx.beginPath(); ctx.arc(95, 10, 9, 0, TAU); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.5)"; ctx.beginPath(); ctx.arc(92, 7, 3, 0, TAU); ctx.fill();
    ctx.restore();
  });
  // 红绳：按进度依次连接
  const link = Math.min(1, Math.max(0, (p - 0.45) / 0.55));
  ctx.strokeStyle = "rgba(190,40,30,.85)"; ctx.lineWidth = 4;
  const nodes = [[305, 260], [655, 330], [975, 240]];
  ctx.beginPath(); ctx.moveTo(nodes[0][0], nodes[0][1]);
  const seg = link * (nodes.length - 1);
  for (let i = 1; i < nodes.length; i++) {
    const u = Math.min(1, Math.max(0, seg - (i - 1)));
    ctx.lineTo(nodes[i - 1][0] + (nodes[i][0] - nodes[i - 1][0]) * u, nodes[i - 1][1] + (nodes[i][1] - nodes[i - 1][1]) * u + Math.sin(u * Math.PI) * 18);
  }
  ctx.stroke();
  ctx.fillStyle = "#2f2318"; ctx.font = "800 58px Kaiti SC, serif";
  ctx.fillText(${JSON.stringify(title)}, 60, 90);
  ctx.font = "500 26px Kaiti SC, serif"; ctx.fillStyle = "rgba(47,35,24,.75)";
  ctx.fillText(${JSON.stringify(subtitle)}, 62, 128);
  ctx.fillStyle = "#7a2418"; ctx.font = "800 46px Kaiti SC, serif";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 62, 676);
};`),
};


/** 瑞士编辑：可见网格、唯一信号色、极端尺寸对比、硬切。 */
const swissEditorial: StylePack = {
  id: "swiss-editorial", name: "瑞士编辑", tech: "canvas2d",
  signals: ["模块网格与栏号", "唯一信号色块", "极端尺寸对比", "左对齐文字栏"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#111418", red = "#e0552f", paper = "#f4f1ea";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  // 网格：细线 + 栏号
  ctx.strokeStyle = "rgba(17,20,24,.16)"; ctx.lineWidth = 1;
  for (let x = 80; x <= 1200; x += 80) { ctx.beginPath(); ctx.moveTo(x, 60); ctx.lineTo(x, 640); ctx.stroke(); }
  for (let y = 60; y <= 640; y += 80) { ctx.beginPath(); ctx.moveTo(80, y); ctx.lineTo(1200, y); ctx.stroke(); }
  ctx.fillStyle = "rgba(17,20,24,.45)"; ctx.font = "500 14px ui-monospace, monospace";
  for (let i = 1; i <= 4; i++) ctx.fillText("0" + i, 60, 70 + i * 160);
  // 唯一信号色块：随进度扩张
  ctx.fillStyle = red; ctx.fillRect(880, 120, 240 * Math.min(1, p * 1.5), 240);
  // 极端尺寸对比：巨字 + 小号技术注释
  ctx.fillStyle = ink; ctx.font = "800 150px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 78, 300);
  ctx.font = "500 15px Helvetica, system-ui, sans-serif";
  ctx.fillText("VISUAL SYSTEM / 2026", 82, 340);
  ctx.font = "600 40px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 80, 470);
  ctx.font = "700 96px Helvetica, system-ui, sans-serif"; ctx.fillStyle = red;
  ctx.fillText(${JSON.stringify(metric)}, 80, 600);
  ctx.fillStyle = ink; ctx.font = "500 16px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 240, 600);
  // 硬切条：每 1/4 拍换一条
  const beat = Math.floor(t * 4) % 4;
  if (beat === 2) { ctx.fillStyle = ink; ctx.fillRect(0, 620, W, 6); }
};`),
};

/** 生成几何：少量元素 × 一条规则 × 相位错开。 */
const generativeGeometry: StylePack = {
  id: "generative-geometry", name: "生成几何", tech: "canvas2d",
  signals: ["周期函数驱动", "相位错开的重复单元", "规则可一句话说清", "无随机散布"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const ink = "#0f1720", accent = "#f5c451", bg = "#101820";
const DUR = 4;
window.renderAt = (t) => {
  const theta = (TAU * t) / DUR;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const cols = 12, rows = 6, cw = W / cols, ch = H / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const phase = (c + r) * (TAU / 8);
      const scale = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(theta + phase));
      const cx = c * cw + cw / 2, cy = r * ch + ch / 2;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(theta * 0.5 + phase * 0.25);
      ctx.fillStyle = (c + r) % 3 === 0 ? accent : "rgba(245,196,81,.28)";
      const size = Math.min(cw, ch) * 0.52 * scale;
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }
  ctx.fillStyle = "#f4f7fa"; ctx.font = "700 56px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 64, 96);
  ctx.fillStyle = "rgba(244,247,250,.7)"; ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(subtitle)}, 66, 130);
  ctx.fillStyle = accent; ctx.font = "700 30px ui-monospace, monospace";
  ctx.fillText("θ = 2πt/" + DUR, 64, 682);
  ctx.fillStyle = "rgba(244,247,250,.55)"; ctx.font = "500 18px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)} + " / " + ${JSON.stringify(note)}, 320, 682);
};`),
};

/** 等距信息图：固定 30° 等距投影，三面三明度。 */
const isometricInfo: StylePack = {
  id: "isometric-infographic", name: "等距信息图", tech: "canvas2d",
  signals: ["固定 30° 等距投影", "几何体三面三明度", "搭建与点亮", "无透视变形"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
// 避免用浏览器只读全局名（top/left/right）做局���量，否则整段脚本会被判为重复声明而不执行。
const ink = "#20303a", topFace = "#8fd0c8", leftFace = "#5aa9a0", rightFace = "#3f8078", accent = "#f2b544";
const iso = (x, y, z) => [ (x - y) * Math.cos(Math.PI / 6), (x + y) * Math.sin(Math.PI / 6) - z ];
const box = (x, y, z, w, d, h, grow) => {
  const s = 42;
  const hh = h * grow;
  const pts = [[0,0,0],[w,0,0],[w,d,0],[0,d,0]].map(([a,b,c]) => iso((x+a), (y+b), z + c).map(v => v * s));
  const topPts = [[0,0,0],[w,0,0],[w,d,0],[0,d,0]].map(([a,b,c]) => iso((x+a), (y+b), z + hh).map(v => v * s));
  const poly = (arr, color) => { ctx.fillStyle = color; ctx.beginPath(); arr.forEach(([px,py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.closePath(); ctx.fill(); };
  poly(topPts, topFace);
  poly([pts[1], pts[2], topPts[2], topPts[1]], rightFace);
  poly([pts[0], pts[1], topPts[1], topPts[0]], leftFace);
  return [topPts[0][0] + 400, topPts[0][1] + 300];
};
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#eef4f2"; ctx.fillRect(0, 0, W, H);
  const grow = Math.min(1, p * 1.4);
  box(0, 0, 0, 2, 2, 1.2, grow); box(2, 0, 0, 2, 2, 2.4, Math.max(0, p - 0.3) / 0.7);
  box(0, 2, 0, 2, 2, 0.8, Math.max(0, p - 0.55) / 0.45);
  // 流动：一条沿等距轴的路径
  if (p > 0.4) {
    ctx.strokeStyle = accent; ctx.lineWidth = 4;
    ctx.beginPath();
    const a = iso(0, 1, 3).map(v => v * 42), b = iso(4, 1, 3).map(v => v * 42);
    ctx.moveTo(a[0] + 400, a[1] + 300);
    ctx.lineTo(a[0] + 400 + (b[0] - a[0]) * Math.min(1, (p - 0.4) / 0.6), a[1] + 300);
    ctx.stroke();
  }
  ctx.fillStyle = ink; ctx.font = "700 54px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 64, 92);
  ctx.font = "500 22px system-ui, sans-serif"; ctx.fillStyle = "rgba(32,48,58,.65)";
  ctx.fillText(${JSON.stringify(subtitle)}, 66, 126);
  ctx.fillStyle = ink; ctx.font = "800 44px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 1030, 96);
  ctx.font = "500 18px system-ui, sans-serif"; ctx.fillStyle = "rgba(32,48,58,.6)";
  ctx.fillText(${JSON.stringify(note)}, 1032, 126);
};`),
};

/** 电影片头：宽画幅、慢节奏、衬线大字、胶片颗粒。 */
const cinematicTitle: StylePack = {
  id: "cinematic-title", name: "电影片头", tech: "canvas2d",
  signals: ["宽画幅黑边", "慢而有重量的节奏", "衬线大字留白", "胶片颗粒"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  // 画面：低对比暖调风景
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#1b1a17"); sky.addColorStop(0.55, "#3b3226"); sky.addColorStop(1, "#0f0e0c");
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  const move = 1 + p * 0.06;
  ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(move, move); ctx.translate(-W / 2, -H / 2);
  ctx.fillStyle = "rgba(20,18,15,.9)";
  ctx.beginPath(); ctx.moveTo(0, 560);
  for (let x = 0; x <= W; x += 60) ctx.lineTo(x, 540 - Math.sin(x / 220) * 70);
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(214,180,120," + (0.10 + p * 0.20) + ")";
  ctx.beginPath(); ctx.arc(880, 300, 120, 0, TAU); ctx.fill();
  ctx.restore();
  // 字卡：逐字揭示，慢
  const chars = ${JSON.stringify(title)}.split("");
  const shown = Math.ceil(chars.length * Math.min(1, p * 1.35));
  ctx.fillStyle = "#f2e8d5"; ctx.font = "600 96px Didot, Georgia, serif"; ctx.textAlign = "center";
  ctx.fillText(chars.slice(0, shown).join(""), W / 2, 380);
  ctx.textAlign = "left";
  if (p > 0.45) {
    ctx.globalAlpha = Math.min(1, (p - 0.45) / 0.25);
    ctx.fillStyle = "rgba(242,232,213,.72)"; ctx.font = "400 26px Georgia, serif"; ctx.textAlign = "center";
    ctx.fillText(${JSON.stringify(subtitle)}, W / 2, 430);
    ctx.textAlign = "left"; ctx.globalAlpha = 1;
  }
  // 宽画幅黑边
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, 70); ctx.fillRect(0, H - 70, W, 70);
  ctx.fillStyle = "rgba(242,232,213,.5)"; ctx.font = "500 16px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 40, H - 34);
  // 颗粒
  for (let i = 0; i < 2200; i++) {
    ctx.fillStyle = "rgba(255,244,220," + (0.02 + rnd(i + Math.floor(t * 30)) * 0.05) + ")";
    ctx.fillRect(rnd(i + 1) * W, rnd(i + 500) * H, 2, 2);
  }
};`),
};

/** 深色主题演讲：近黑底 + 一个缓慢移动的柔光源 + 一屏一件事。 */
const darkKeynote: StylePack = {
  id: "dark-keynote", name: "深色主题演讲", tech: "canvas2d",
  signals: ["近黑但有层次", "有方向的柔光源", "一屏一件事", "静→揭示→静"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#0b0d10"; ctx.fillRect(0, 0, W, H);
  // 一个缓慢移动的柔光源（有来源方向）
  const lx = 300 + p * 320, ly = 220 + Math.sin(p * Math.PI) * 120;
  const glow = ctx.createRadialGradient(lx, ly, 20, lx, ly, 620);
  glow.addColorStop(0, "rgba(90,130,200,.30)"); glow.addColorStop(0.45, "rgba(60,90,150,.12)"); glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  // 揭示节奏：0–0.45 静，0.45–0.75 揭示，0.75+ 静
  const reveal = Math.min(1, Math.max(0, (p - 0.45) / 0.3));
  ctx.globalAlpha = reveal;
  ctx.fillStyle = "#f5f7fa"; ctx.font = "700 96px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 120, 360);
  ctx.font = "400 30px system-ui, sans-serif"; ctx.fillStyle = "rgba(245,247,250,.62)";
  ctx.fillText(${JSON.stringify(subtitle)}, 124, 412);
  ctx.globalAlpha = 1;
  // 大数字（唯一强调色）
  ctx.globalAlpha = Math.max(0, reveal);
  ctx.fillStyle = "#5a9bff"; ctx.font = "800 120px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 940, 560);
  ctx.fillStyle = "rgba(245,247,250,.55)"; ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 944, 596);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(245,247,250,.22)"; ctx.font = "500 15px ui-monospace, monospace";
  ctx.fillText("01 / ONE THING PER SCREEN", 120, 660);
};`),
};

/** 孔版印刷：两三个专色叠印、色版错位、半调网点。 */
const risograph: StylePack = {
  id: "risograph-print", name: "孔版印刷", tech: "canvas2d",
  signals: ["双专色叠印", "色版错位", "半调网点", "油墨颗粒"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const paper = "#f4ecdc", pink = "#ef5a6f", teal = "#1f8a8a";
const halftone = (() => {
  const c = document.createElement("canvas"); c.width = 8; c.height = 8;
  const x = c.getContext("2d"); x.fillStyle = "rgba(0,0,0,.85)";
  x.beginPath(); x.arc(4, 4, 1.6, 0, Math.PI * 2); x.fill();
  return ctx.createPattern(c, "repeat");
})();
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  const off = 5 + p * 3;                       // 色版错位
  // 粉色版：大色块
  ctx.save();
  ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = pink;
  ctx.beginPath(); ctx.arc(420 + off, 380 - off, 190 * Math.min(1, p * 1.5), 0, TAU); ctx.fill();
  ctx.restore();
  // 青色版：条纹 + 半调
  ctx.save();
  ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = teal;
  for (let i = 0; i < 14; i++) ctx.fillRect(560 - off, 160 + i * 34 + off, 520, 12);
  ctx.fillStyle = halftone; ctx.fillRect(560, 160, 520, 480);
  ctx.restore();
  // 叠印混色区
  ctx.save(); ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = pink;
  ctx.fillRect(240 + off, 520 - off, 380, 90); ctx.restore();
  ctx.fillStyle = "#1c1a18"; ctx.font = "800 72px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 70, 110);
  ctx.font = "600 24px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 72, 148);
  ctx.fillStyle = teal; ctx.font = "800 54px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)}, 72, 676);
  ctx.fillStyle = "#1c1a18"; ctx.font = "500 18px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 200, 676);
  // 油墨颗粒
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = "rgba(28,26,24,.05)"; ctx.fillRect((i * 71) % W, (i * 37) % H, 2, 2);
  }
};`),
};

/** 半调档案：网点印刷的旧档案照片观感。 */
const halftoneDossier: StylePack = {
  id: "halftone-dossier", name: "半调档案", tech: "canvas2d",
  signals: ["粗网点", "档案纸与标签", "单色印相", "盖章"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const paper = "#e9e2d0", ink = "#22201c";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  // 照片区：用点阵表现明暗（左暗右亮）
  const x0 = 90, y0 = 150, w = 620, h = 420, cell = 9;
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const u = x / w, v = y / h;
      const light = 0.18 + u * 0.62 + Math.sin(v * 6 + p * 3) * 0.12;
      const r = Math.max(0, Math.min(cell * 0.48, cell * (1 - light) * 0.55));
      if (r < 0.4) continue;
      ctx.fillStyle = "rgba(34,32,28,.82)";
      ctx.beginPath(); ctx.arc(x0 + x + cell / 2, y0 + y + cell / 2, r, 0, TAU); ctx.fill();
    }
  }
  ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.strokeRect(x0, y0, w, h);
  // 档案标签
  ctx.fillStyle = "#f6f1e4"; ctx.fillRect(760, 150, 430, 150);
  ctx.strokeStyle = ink; ctx.strokeRect(760, 150, 430, 150);
  ctx.fillStyle = ink; ctx.font = "700 34px ui-monospace, monospace";
  ctx.fillText("DOSSIER", 782, 196);
  ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText("CASE " + ${JSON.stringify(metric)}, 782, 232);
  ctx.fillText(${JSON.stringify(note)}, 782, 262);
  // 盖章
  ctx.save(); ctx.translate(980, 470); ctx.rotate(-0.18); ctx.globalAlpha = 0.45 + p * 0.4;
  ctx.strokeStyle = "#a8322a"; ctx.lineWidth = 6; ctx.strokeRect(-110, -34, 220, 68);
  ctx.fillStyle = "#a8322a"; ctx.font = "800 30px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillText("CLASSIFIED", 0, 12); ctx.restore(); ctx.textAlign = "left";
  ctx.fillStyle = ink; ctx.font = "800 58px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 90, 110);
  ctx.font = "500 20px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 92, 140);
  ctx.font = "500 20px Georgia, serif";
  ctx.fillText(${JSON.stringify(metric)} + " — " + ${JSON.stringify(note)}, 90, 620);
};`),
};

/** CRT/VHS：内容先画好，再叠模拟信号层（弧面、扫描线、色差、跟踪条）。 */
const crtVhs: StylePack = {
  id: "crt-vhs", name: "CRT/VHS", tech: "canvas2d",
  signals: ["弧面与扫描线", "RGB 色差", "跟踪条与信号抖动", "亮部光晕"],
  render: ({ title, subtitle, metric, note }) => shell("canvas2d", 1280, 720,
    `<canvas id="stage" width="1280" height="720"></canvas>`,
    `#stage { display: block; width: 100%; height: 100%; }`,
    `const canvas = document.getElementById("stage"); const ctx = canvas.getContext("2d");
const W = 1280, H = 720, TAU = Math.PI * 2;
const content = document.createElement("canvas"); content.width = W; content.height = H;
const c = content.getContext("2d");
const scene = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  c.fillStyle = "#0d2438"; c.fillRect(0, 0, W, H);
  c.fillStyle = "#1d4e63"; c.fillRect(0, 420, W, 300);
  c.fillStyle = "#f2c14e"; c.beginPath(); c.arc(420 + p * 120, 300, 96, 0, TAU); c.fill();
  c.fillStyle = "#f6f3ea"; c.font = "800 84px system-ui, sans-serif";
  c.fillText(${JSON.stringify(title)}, 90, 150);
  c.font = "500 28px system-ui, sans-serif"; c.fillStyle = "rgba(246,243,234,.8)";
  c.fillText(${JSON.stringify(subtitle)}, 92, 196);
  c.font = "800 54px ui-monospace, monospace"; c.fillStyle = "#7fd0e0";
  c.fillText(${JSON.stringify(metric)} + "  " + ${JSON.stringify(note)}, 92, 650);
};
window.renderAt = (t) => {
  scene(t);
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#05070a"; ctx.fillRect(0, 0, W, H);
  // 色差：红蓝错位
  const shift = 2 + Math.sin(t * 9) * 1.5;
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 0.55;
  ctx.drawImage(content, -shift, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  ctx.drawImage(content, 0, 0);
  // 扫描线与荧光点
  ctx.fillStyle = "rgba(0,0,0,.28)";
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
  ctx.fillStyle = "rgba(120,255,180,.05)";
  for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) ctx.fillRect(x, y, 1, 1);
  // 跟踪条
  const barY = ((t * 220) % (H + 200)) - 100;
  ctx.fillStyle = "rgba(255,255,255,.10)"; ctx.fillRect(0, barY, W, 14);
  ctx.fillStyle = "rgba(0,0,0,.20)"; ctx.fillRect(0, barY + 14, W, 4);
  // 弧面暗角
  const vig = ctx.createRadialGradient(W / 2, H / 2, 260, W / 2, H / 2, 780);
  vig.addColorStop(0, "rgba(0,0,0,0)"); vig.addColorStop(1, "rgba(0,0,0,.78)");
  ctx.fillStyle = vig; ctx.fillRect(0, 0, W, H);
  // 信号抖动
  if (Math.floor(t * 12) % 17 === 0) { ctx.fillStyle = "rgba(255,255,255,.06)"; ctx.fillRect(0, (t * 300) % H, W, 6); }
};`),
};

/** 丝网海报：分色色块、错位、油墨质感。 */
const silkscreenPoster: StylePack = {
  id: "silkscreen-poster", name: "丝网海报", tech: "canvas2d",
  signals: ["分色色块", "套色错位", "油墨不匀", "粗字标题"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const paper = "#f2ead6", red = "#d8402f", blue = "#1f4e8c", yellow = "#f0b93f";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
  const mis = 6 + Math.sin(p * Math.PI) * 4;
  // 红版：大圆
  ctx.fillStyle = red; ctx.beginPath(); ctx.arc(760 + mis, 360 - mis, 230, 0, TAU); ctx.fill();
  // 蓝版：斜条
  ctx.save(); ctx.translate(-mis, mis); ctx.fillStyle = blue;
  for (let i = 0; i < 9; i++) { ctx.save(); ctx.translate(120 + i * 120, 120); ctx.rotate(-0.5); ctx.fillRect(0, 0, 46, 520); ctx.restore(); }
  ctx.restore();
  // 黄版：标题块
  ctx.save(); ctx.translate(mis * 0.5, -mis * 0.5); ctx.fillStyle = yellow;
  ctx.fillRect(70, 90, 560, 150); ctx.restore();
  // 油墨不匀：随机小孔
  for (let i = 0; i < 2200; i++) {
    const x = (i * 131) % W, y = (i * 79) % H;
    ctx.fillStyle = "rgba(242,234,214," + (0.10 + (i % 5) * 0.03) + ")";
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.fillStyle = "#17150f"; ctx.font = "900 96px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 84, 200);
  ctx.font = "700 30px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 88, 300);
  ctx.font = "800 76px ui-monospace, monospace"; ctx.fillStyle = "#17150f";
  ctx.fillText(${JSON.stringify(metric)}, 88, 620);
  ctx.font = "500 20px Helvetica, system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(note)}, 300, 620);
};`),
};


/** 默片：黑白、圆角遮幅、字卡、划像转场。 */
const silentFilm: StylePack = {
  id: "silent-film", name: "默片", tech: "canvas2d",
  signals: ["黑白高对比", "圆角遮幅", "字卡", "划像转场"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#0a0a0a"; ctx.fillRect(0, 0, W, H);
  // 圆角遮幅
  ctx.save(); ctx.beginPath();
  const r = 90, x = 60, y = 60, w = W - 120, h = H - 120;
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.clip();
  // 画面：高对比舞台
  ctx.fillStyle = "#d8d4cc"; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#151515";
  ctx.beginPath(); ctx.moveTo(x, y + h * 0.72);
  for (let i = 0; i <= 20; i++) { const u = i / 20; ctx.lineTo(x + w * u, y + h * (0.72 - Math.sin(u * Math.PI) * 0.02)); }
  ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
  const cx = x + w * (0.28 + p * 0.18);
  ctx.beginPath(); ctx.arc(cx, y + h * 0.5, 52, 0, TAU); ctx.fill();
  ctx.fillRect(cx - 34, y + h * 0.5 + 44, 68, 150);
  // 划像转场
  const wipe = Math.min(1, Math.max(0, (p - 0.55) / 0.3));
  if (wipe > 0) { ctx.fillStyle = "#0a0a0a"; ctx.fillRect(x, y, w * wipe, h); }
  ctx.restore();
  // 字卡
  ctx.fillStyle = "#e8e2d6"; ctx.font = "700 76px Georgia, serif"; ctx.textAlign = "center";
  ctx.fillText(${JSON.stringify(title)}, W / 2, 250);
  ctx.font = "500 26px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, W / 2, 300);
  ctx.font = "600 22px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, W / 2, 560);
  ctx.textAlign = "left";
  // 胶片颗粒与划痕
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = "rgba(255,255,255," + (0.02 + rnd(i + Math.floor(t * 24)) * 0.06) + ")";
    ctx.fillRect(rnd(i + 2) * W, rnd(i + 300) * H, 2, 2);
  }
  if (Math.floor(t * 8) % 5 === 0) { ctx.fillStyle = "rgba(255,255,255,.10)"; ctx.fillRect(200 + (t * 90) % 800, 60, 2, H - 120); }
};`),
};


/** 水墨：墨的扩散、飞白、大面积留白，一点朱红。 */
const inkWash: StylePack = {
  id: "ink-wash", name: "水墨", tech: "canvas2d",
  signals: ["湿边扩散", "干笔飞白", "大面积留白", "一点朱红"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#f7f4ec"; ctx.fillRect(0, 0, W, H);
  // 远山：墨的浓淡分层，扩散随进度
  for (let layer = 0; layer < 3; layer++) {
    const alpha = 0.10 + layer * 0.12;
    const base = 300 + layer * 70;
    ctx.beginPath();
    ctx.moveTo(-40, base + 180);
    for (let x = -40; x <= W + 40; x += 24) {
      const u = (x + 40) / (W + 80);
      const h = Math.sin(u * 3.1 + layer) * 70 + Math.sin(u * 7.3 + layer * 2) * 24;
      ctx.lineTo(x, base + h - p * 22 * (layer + 1));
    }
    ctx.lineTo(W + 40, H); ctx.lineTo(-40, H); ctx.closePath();
    ctx.fillStyle = "rgba(30,32,34," + alpha + ")"; ctx.fill();
  }
  // 干笔飞白：断续横线
  for (let i = 0; i < 220; i++) {
    const x = rnd(i + 1) * W, y = 360 + rnd(i + 9) * 320;
    if (rnd(i + 3) > p) continue;
    ctx.strokeStyle = "rgba(30,32,34," + (0.12 + rnd(i + 5) * 0.3) + ")";
    ctx.lineWidth = 1 + rnd(i + 7) * 3;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 20 + rnd(i + 11) * 60, y + (rnd(i + 13) - 0.5) * 6); ctx.stroke();
  }
  // 朱红印章
  ctx.save(); ctx.translate(1090, 120); ctx.globalAlpha = Math.min(1, p * 2);
  ctx.fillStyle = "#a8322a"; ctx.fillRect(-34, -34, 68, 68);
  ctx.fillStyle = "#f7f4ec"; ctx.font = "700 30px Songti SC, serif"; ctx.textAlign = "center";
  ctx.fillText("墨", 0, 12); ctx.restore(); ctx.textAlign = "left";
  ctx.fillStyle = "#22201e"; ctx.font = "600 68px Songti SC, serif";
  ctx.fillText(${JSON.stringify(title)}, 96, 150);
  ctx.font = "400 26px Songti SC, serif"; ctx.fillStyle = "rgba(34,32,30,.7)";
  ctx.fillText(${JSON.stringify(subtitle)}, 98, 192);
  ctx.font = "500 22px Songti SC, serif"; ctx.fillStyle = "rgba(34,32,30,.6)";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 98, 676);
};`),
};

/** 水彩：透明叠色、晕染边、纸纹。 */
const watercolor: StylePack = {
  id: "watercolor", name: "水彩", tech: "canvas2d",
  signals: ["透明叠色", "边缘自然晕开", "纸纹", "留白"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
const wash = (x, y, r, color, alpha) => {
  const g = ctx.createRadialGradient(x, y, r * 0.15, x, y, r);
  g.addColorStop(0, color + Math.round(alpha * 255).toString(16).padStart(2, "0"));
  g.addColorStop(0.7, color + "22"); g.addColorStop(1, color + "00");
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
};
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#fbf8f1"; ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 1400; i++) { ctx.fillStyle = "rgba(160,140,110,.05)"; ctx.fillRect(rnd(i) * W, rnd(i + 5) * H, 2, 2); }
  wash(340, 360, 240 * Math.min(1, p * 1.4), "#4f7fae", 0.5);
  wash(520, 300, 180 * Math.min(1, p * 1.4), "#c07a5a", 0.45);
  wash(760, 420, 260 * Math.min(1, p * 1.2), "#6f9e6a", 0.4);
  wash(980, 300, 150 * Math.min(1, p * 1.6), "#c9a84f", 0.4);
  // 叠色交界更浓
  wash(620, 360, 120 * Math.min(1, p * 2), "#3f5f8a", 0.25);
  ctx.fillStyle = "#2b2b2b"; ctx.font = "700 64px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 96, 150);
  ctx.font = "500 26px Georgia, serif"; ctx.fillStyle = "rgba(43,43,43,.7)";
  ctx.fillText(${JSON.stringify(subtitle)}, 98, 190);
  ctx.font = "600 24px Georgia, serif"; ctx.fillStyle = "rgba(43,43,43,.62)";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 98, 672);
};`),
};

/** 木刻版画：刀痕、黑白、质朴块面。 */
const woodcut: StylePack = {
  id: "woodcut", name: "木刻版画", tech: "canvas2d",
  signals: ["粗刀痕", "黑白块面", "留刀不修", "质朴排版"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#f2ece0"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#141210";
  // 主块面
  ctx.beginPath(); ctx.moveTo(0, 640);
  for (let x = 0; x <= W; x += 40) ctx.lineTo(x, 600 - Math.sin(x / 200) * 90);
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(420, 330, 150, 0, TAU); ctx.fill();
  // 刀痕：白线从黑块上刻出，随进度显现
  ctx.strokeStyle = "#f2ece0"; ctx.lineWidth = 3;
  for (let i = 0; i < 90; i++) {
    if (rnd(i) > p) continue;
    const y = 250 + rnd(i + 3) * 380;
    const x = 100 + rnd(i + 7) * 560;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 30 + rnd(i + 11) * 90, y + (rnd(i + 13) - 0.5) * 10); ctx.stroke();
  }
  // 黑白粗排标题
  ctx.fillStyle = "#141210"; ctx.font = "900 96px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 96, 170);
  ctx.fillStyle = "#f2ece0"; ctx.fillRect(96, 196, 300 * Math.min(1, p * 1.5), 8);
  ctx.fillStyle = "#141210"; ctx.font = "600 28px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 98, 250);
  ctx.font = "800 46px Georgia, serif";
  ctx.fillText(${JSON.stringify(metric)}, 1000, 160);
  ctx.font = "500 20px Georgia, serif";
  ctx.fillText(${JSON.stringify(note)}, 1002, 192);
};`),
};

/** 厚涂油画：颜料的厚度与方向、油彩光泽。 */
const impasto: StylePack = {
  id: "impasto", name: "厚涂油画", tech: "canvas2d",
  signals: ["可见颜料厚度", "笔触有方向", "油彩高光", "色块堆叠"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
const palette = ["#2f4f6f", "#8a6b3f", "#c9a06a", "#e6d7bd", "#7d4a3a"];
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#20303f"; ctx.fillRect(0, 0, W, H);
  // 底：横向大色块
  for (let i = 0; i < 6; i++) { ctx.fillStyle = palette[i % palette.length]; ctx.fillRect(0, 120 + i * 90, W, 96); ctx.globalAlpha = 0.18; }
  ctx.globalAlpha = 1;
  // 厚涂笔触：短粗、带高光
  for (let i = 0; i < 1800; i++) {
    if (rnd(i + 2) > p * 1.1) continue;
    const x = rnd(i + 1) * W, y = rnd(i + 9) * H;
    const ang = (rnd(i + 3) - 0.5) * 1.2;
    const len = 14 + rnd(i + 5) * 34;
    const color = palette[Math.floor(rnd(i + 7) * palette.length)];
    ctx.strokeStyle = color; ctx.lineWidth = 6 + rnd(i + 11) * 10; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); ctx.stroke();
    // 高光
    ctx.strokeStyle = "rgba(255,246,220,.22)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - 2); ctx.lineTo(x + Math.cos(ang) * len * 0.8, y - 2 + Math.sin(ang) * len * 0.8); ctx.stroke();
  }
  ctx.fillStyle = "rgba(16,20,26,.34)"; ctx.fillRect(0, 0, W, 220);
  ctx.fillStyle = "#f6efe0"; ctx.font = "700 72px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 92, 150);
  ctx.font = "500 26px Georgia, serif";
  ctx.fillText(${JSON.stringify(subtitle)}, 94, 192);
  ctx.font = "700 40px Georgia, serif"; ctx.fillStyle = "#f0c987";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 94, 682);
};`),
};

/** 城市速写：钢笔线条 + 水彩淡彩。 */
const urbanSketch: StylePack = {
  id: "urban-sketch", name: "城市速写", tech: "canvas2d",
  signals: ["钢笔线稿", "水彩淡彩", "透视辅助线", "手绘晃动"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
const line = (x1, y1, x2, y2, w, color) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#faf7ee"; ctx.fillRect(0, 0, W, H);
  // 淡彩底
  ctx.globalAlpha = 0.35 * p;
  ctx.fillStyle = "#cfe0ea"; ctx.beginPath(); ctx.moveTo(0, 420); ctx.lineTo(W, 360); ctx.lineTo(W, 520); ctx.lineTo(0, 560); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#e8d9b8"; ctx.beginPath(); ctx.moveTo(0, 560); ctx.lineTo(W, 520); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
  // 建筑线稿：随进度画
  const ink = "rgba(38,36,32,.85)";
  const buildings = [[120, 220, 120, 320], [270, 300, 90, 240], [390, 180, 140, 360], [560, 260, 110, 280], [700, 320, 160, 220], [900, 200, 130, 340]];
  buildings.forEach(([x, y, w, h], i) => {
    const k = Math.min(1, Math.max(0, p * 2 - i * 0.15));
    if (k <= 0) return;
    const hh = h * k;
    ctx.strokeStyle = ink; ctx.lineWidth = 2;
    ctx.strokeRect(x + (rnd(i) - 0.5) * 3, y + h - hh, w, hh);
    for (let wy = 0; wy < hh - 20; wy += 26) line(x + 8, y + h - hh + wy + 10, x + w - 8, y + h - hh + wy + 10, 1, "rgba(38,36,32,.35)");
  });
  line(60, 600, 1220, 560, 2, ink);
  ctx.fillStyle = "#2a2723"; ctx.font = "700 58px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 96, 130);
  ctx.font = "500 24px Georgia, serif"; ctx.fillStyle = "rgba(42,39,35,.7)";
  ctx.fillText(${JSON.stringify(subtitle)}, 98, 168);
  ctx.font = "600 22px Georgia, serif"; ctx.fillStyle = "rgba(42,39,35,.6)";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 98, 676);
};`),
};

/** 立体书：纸雕弹出、折痕、翻页。 */
const paperPopup: StylePack = {
  id: "paper-popup", name: "立体书", tech: "canvas2d",
  signals: ["折痕与纸雕", "弹出层次", "书页翻动", "柔和投影"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#efe6d6"; ctx.fillRect(0, 0, W, H);
  // 书页中线与折痕
  ctx.strokeStyle = "rgba(120,96,70,.35)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
  // 弹出的纸雕建筑：抬升随进度
  const lift = Math.min(1, p * 1.3);
  const base = 560;
  const pop = (x, w, h, color) => {
    const hh = h * lift;
    ctx.save();
    ctx.shadowColor = "rgba(90,66,40,.35)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 12;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(x, base); ctx.lineTo(x + w / 2, base - hh); ctx.lineTo(x + w, base); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(120,96,70,.5)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  };
  pop(300, 220, 240, "#d9a86c");
  pop(430, 180, 320, "#c98f52");
  pop(560, 240, 200, "#e0b87f");
  pop(720, 160, 280, "#c97f4a");
  // 翻页遮片
  const flip = Math.min(1, Math.max(0, (p - 0.55) / 0.45));
  if (flip > 0) {
    ctx.save(); ctx.translate(W / 2, 0); ctx.scale(1 - flip, 1);
    ctx.fillStyle = "#f6efdf"; ctx.fillRect(0, 0, W / 2, H);
    ctx.restore();
  }
  ctx.fillStyle = "#4a3524"; ctx.font = "700 70px Georgia, serif";
  ctx.fillText(${JSON.stringify(title)}, 84, 130);
  ctx.font = "500 26px Georgia, serif"; ctx.fillStyle = "rgba(74,53,36,.72)";
  ctx.fillText(${JSON.stringify(subtitle)}, 86, 170);
  ctx.font = "700 30px Georgia, serif";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 86, 686);
};`),
};

/** 纸灯笼：暖光透纸、剪纸投影。 */
const paperLantern: StylePack = {
  id: "paper-lantern", name: "纸灯笼", tech: "canvas2d",
  signals: ["暖光透纸", "剪纸投影", "多层景深", "夜色调"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#170f14"; ctx.fillRect(0, 0, W, H);
  // 灯笼主体与纸纹
  const cx = 860, cy = 340 + Math.sin(p * Math.PI) * 10;
  const glow = ctx.createRadialGradient(cx, cy, 30, cx, cy, 420);
  glow.addColorStop(0, "rgba(255,196,120,.62)"); glow.addColorStop(0.5, "rgba(200,110,60,.22)"); glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(cx, cy);
  ctx.fillStyle = "rgba(226,120,70,.86)";
  ctx.beginPath(); ctx.ellipse(0, 0, 150, 190, 0, 0, TAU); ctx.fill();
  // 灯笼骨
  ctx.strokeStyle = "rgba(80,30,20,.55)"; ctx.lineWidth = 3;
  for (let i = -3; i <= 3; i++) { ctx.beginPath(); ctx.ellipse(0, 0, 150 - Math.abs(i) * 6, 190, 0, 0, TAU); ctx.stroke(); }
  for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(-148, i * 60); ctx.quadraticCurveTo(0, i * 60 + 24, 148, i * 60); ctx.stroke(); }
  ctx.fillStyle = "#2a1a12"; ctx.fillRect(-40, -200, 80, 16); ctx.fillRect(-40, 184, 80, 16);
  // 剪纸纹：透光镂空
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 18; i++) { ctx.beginPath(); ctx.arc(Math.cos(i) * 70, Math.sin(i * 1.7) * 90, 9, 0, TAU); ctx.fill(); }
  ctx.globalCompositeOperation = "source-over";
  ctx.restore();
  // 前景剪纸投影
  ctx.fillStyle = "rgba(10,6,8,.9)";
  ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 40) ctx.lineTo(x, H - 80 - Math.sin(x / 180) * 40);
  ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#ffe0b0"; ctx.font = "700 72px Songti SC, serif";
  ctx.fillText(${JSON.stringify(title)}, 92, 150);
  ctx.font = "500 26px Songti SC, serif"; ctx.fillStyle = "rgba(255,224,176,.72)";
  ctx.fillText(${JSON.stringify(subtitle)}, 94, 192);
  ctx.font = "600 24px Songti SC, serif";
  ctx.fillText(${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 94, 672);
};`),
};

/** 老式新闻纪录：颗粒、划痕、旁白腔调。 */
const newsreel: StylePack = {
  id: "newsreel", name: "老式新闻纪录", tech: "canvas2d",
  signals: ["胶片颗粒与划痕", "黑白转场反差", "整版字幕", "片门抖动"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#0e0d0b"; ctx.fillRect(0, 0, W, H);
  // 画面：黑白航拍感
  ctx.save();
  const jitter = Math.sin(t * 26) * 1.6;
  ctx.translate(jitter, Math.cos(t * 21) * 1.2);
  ctx.fillStyle = "#8f8a80"; ctx.fillRect(60, 60, W - 120, H - 120);
  ctx.fillStyle = "#3a3833";
  ctx.beginPath(); ctx.moveTo(60, 520);
  for (let x = 60; x <= W - 60; x += 30) ctx.lineTo(x, 480 - Math.sin(x / 140 + p * 2) * 60);
  ctx.lineTo(W - 60, H - 60); ctx.lineTo(60, H - 60); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#e6e2d8"; ctx.beginPath(); ctx.arc(420 + p * 160, 280, 52, 0, TAU); ctx.fill();
  ctx.restore();
  // 全屏字幕卡
  const card = Math.min(1, Math.max(0, (p - 0.35) / 0.3));
  if (card > 0) {
    ctx.fillStyle = "rgba(10,10,9," + (0.72 * card) + ")"; ctx.fillRect(0, 240, W, 240);
    ctx.fillStyle = "rgba(240,236,226," + card + ")"; ctx.textAlign = "center";
    ctx.font = "700 66px Georgia, serif"; ctx.fillText(${JSON.stringify(title)}, W / 2, 340);
    ctx.font = "500 26px Georgia, serif"; ctx.fillText(${JSON.stringify(subtitle)}, W / 2, 392);
    ctx.textAlign = "left";
  }
  ctx.fillStyle = "rgba(240,236,226,.75)"; ctx.font = "500 20px ui-monospace, monospace";
  ctx.fillText("NEWSREEL · " + ${JSON.stringify(metric)} + " · " + ${JSON.stringify(note)}, 80, H - 90);
  // 颗粒与划痕
  for (let i = 0; i < 3000; i++) {
    ctx.fillStyle = "rgba(255,255,255," + (0.02 + rnd(i + Math.floor(t * 30)) * 0.09) + ")";
    ctx.fillRect(rnd(i + 1) * W, rnd(i + 7) * H, 2, 2);
  }
  for (let i = 0; i < 3; i++) {
    const x = (rnd(i + Math.floor(t * 6)) * W);
    ctx.fillStyle = "rgba(255,255,255,.10)"; ctx.fillRect(x, 0, 2, H);
  }
  // 片门黑边抖动
  ctx.fillStyle = "rgba(0,0,0,.85)";
  ctx.fillRect(0, 0, W, 40 + Math.sin(t * 18) * 3); ctx.fillRect(0, H - 46, W, 46);
};`),
};

/** 新闻包装：片头、标题条、转场、角标体系。 */
const newsPackage: StylePack = {
  id: "news-package", name: "新闻包装", tech: "canvas2d",
  signals: ["片头角标体系", "斜切色带", "标题条与转场", "统一信号色"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const navy = "#0a1b34", red = "#d8232a", white = "#f4f7fb", steel = "#2b6ca3";
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = navy; ctx.fillRect(0, 0, W, H);
  // 斜切色带（片头动势）
  const slide = Math.min(1, p * 1.6);
  ctx.save(); ctx.translate(-200 + slide * 200, 0);
  ctx.fillStyle = steel; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(560, 0); ctx.lineTo(380, H); ctx.lineTo(-180, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = red; ctx.beginPath(); ctx.moveTo(600, 0); ctx.lineTo(700, 0); ctx.lineTo(520, H); ctx.lineTo(420, H); ctx.closePath(); ctx.fill();
  ctx.restore();
  // 主标题条
  const bar = Math.min(1, Math.max(0, (p - 0.2) / 0.35));
  ctx.fillStyle = "rgba(244,247,251,.96)";
  ctx.fillRect(140, 300, 900 * bar, 132);
  if (bar > 0.6) {
    ctx.fillStyle = navy; ctx.font = "800 62px system-ui, sans-serif";
    ctx.fillText(${JSON.stringify(title)}, 176, 372);
    ctx.font = "500 24px system-ui, sans-serif"; ctx.fillStyle = "rgba(10,27,52,.68)";
    ctx.fillText(${JSON.stringify(subtitle)}, 178, 410);
  }
  // 角标与数据条
  ctx.fillStyle = red; ctx.fillRect(1080, 300, 96 * bar, 132);
  ctx.fillStyle = white; ctx.font = "800 40px ui-monospace, monospace"; ctx.textAlign = "center";
  ctx.fillText(${JSON.stringify(metric)}, 1128, 378); ctx.textAlign = "left";
  // 转场：斜切扫过
  const wipe = Math.min(1, Math.max(0, (p - 0.72) / 0.28));
  if (wipe > 0) {
    ctx.save(); ctx.translate(-W + wipe * W * 1.2, 0);
    ctx.fillStyle = "rgba(244,247,251,.16)";
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(240, 0); ctx.lineTo(60, H); ctx.lineTo(-180, H); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = "rgba(244,247,251,.62)"; ctx.font = "500 18px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 142, 690);
};`),
};

/** 谍战片头：剪影、枪管视角、旋转、斜切。 */
const spyTitles: StylePack = {
  id: "spy-titles", name: "谍战片头", tech: "canvas2d",
  signals: ["圆形枪管视角", "剪影与斜切", "缓慢旋转", "高对比配色"],
  render: ({ title, subtitle, metric, note }) => canvasPaint(1280, 720, `
const rnd = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
window.renderAt = (t) => {
  const p = Math.min(1, Math.max(0, t / 3));
  ctx.fillStyle = "#0b0b0c"; ctx.fillRect(0, 0, W, H);
  const cx = 520, cy = 360;
  // 枪管视角：同心圆 + 螺旋线，缓慢旋转
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(p * 0.5);
  for (let i = 8; i >= 0; i--) {
    ctx.strokeStyle = i % 2 ? "rgba(200,30,40,.5)" : "rgba(230,230,230,.16)";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 60 + i * 34, 0, TAU); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(230,230,230,.10)"; ctx.lineWidth = 1.4;
  for (let s = 0; s < 6; s++) {
    ctx.beginPath();
    for (let a = 0; a < 12; a += 0.1) {
      const r = 60 + a * 26; const ang = a + s * (TAU / 6);
      const x = Math.cos(ang) * r, y = Math.sin(ang) * r;
      a === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
  // 剪影人物
  ctx.fillStyle = "#050505";
  const px = 980, py = 400;
  ctx.beginPath(); ctx.ellipse(px, py - 190, 52, 60, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.moveTo(px - 70, py - 120); ctx.lineTo(px + 70, py - 120);
  ctx.lineTo(px + 96, py + 140); ctx.lineTo(px - 96, py + 140); ctx.closePath(); ctx.fill();
  // 斜切遮幅
  ctx.fillStyle = "#0b0b0c";
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W, 0); ctx.lineTo(W, 70 + Math.sin(p * Math.PI) * 20); ctx.lineTo(0, 130); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(W, H); ctx.lineTo(W, H - 90); ctx.lineTo(0, H - 140); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#e8e4dc"; ctx.font = "800 84px system-ui, sans-serif";
  ctx.fillText(${JSON.stringify(title)}, 84, 300);
  ctx.fillStyle = "#c81e28"; ctx.fillRect(86, 322, 220 * Math.min(1, p * 1.6), 8);
  ctx.fillStyle = "rgba(232,228,220,.7)"; ctx.font = "500 22px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(subtitle)} + " · " + ${JSON.stringify(metric)}, 88, 372);
  ctx.fillStyle = "rgba(232,228,220,.45)"; ctx.font = "500 18px ui-monospace, monospace";
  ctx.fillText(${JSON.stringify(note)}, 88, H - 160);
  for (let i = 0; i < 900; i++) { ctx.fillStyle = "rgba(255,255,255,.03)"; ctx.fillRect(rnd(i) * W, rnd(i + 3) * H, 2, 2); }
};`),
};


const evaDraw = async (page: { evaluate(expression: string): Promise<unknown> }, seconds: number) =>
  page.evaluate(`(async () => { await window.READY; window.renderAt(${seconds}); await window.imgWait();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`);

/** eva-video-style T13 科技蓝：HUD 取景框、巨字标题、目录行、三张栏卡。 */
const evaTechBlue: StylePack = {
  id: "eva-t13-tech-blue", name: "科技蓝（T13）", tech: "dom",
  signals: ["HUD 取景框与角标", "巨字标题 + 等宽注释", "目录行错拍进场", "三张栏卡"],
  render: ({ title, subtitle }) => evaPage("t13", {
    title, subtitle, listTitle: "三种导演，一支片",
    items: [["内容导演", "脚本 · 事实 · 看点"], ["视觉导演", "分镜 · 画风 · 画面增量"], ["制作审片", "帧级检查 · 逐镜修改"]],
    cardsTitle: "从一句话到成片",
    cards: [
      { icon: "doc", title: "脚本", bullets: ["一句话起步", "事实可追溯", "中文口播"] },
      { icon: "window", title: "分镜", bullets: ["13 种画风", "169 个效果块", "逐镜可改"] },
      { icon: "cloud", title: "成片", bullets: ["统一渲染", "确定性帧", "一键导出"] },
    ],
    kicker: "", italic: "", body: "", meta: [],
  }),
  draw: evaDraw,
};

/** eva-video-style T21 简洁极简：暖砂纸、衬线大标题（一个斜体词）、细线、同心圆。 */
const evaMinimal: StylePack = {
  id: "eva-t21-minimal", name: "简洁极简（T21）", tech: "dom",
  signals: ["暖砂纸底", "衬线标题含一个斜体词", "一条 1px 细线", "同心圆与刻度"],
  render: ({ title, subtitle }) => evaPage("t21", {
    title, subtitle, listTitle: "", items: [], cardsTitle: "", cards: [],
    kicker: "LUMO · 视频工作台", italic: "视频工作台", body: subtitle,
    meta: [["16 : 9", "画幅"], ["13", "画风"], ["MIT", "许可"]],
  }),
  draw: evaDraw,
};

export const stylePacks: StylePack[] = [blueprint, comicPop, dataMotion, editorialCollage, flatVector,
  guochao, kineticBrutalist, minimalUi, paperCut, oneLine,
  artDeco, conceptMorph, copperplate, illuminated, painterly, particleField, pixelGame, rubberHose, stainedGlass, terminalAscii,
  celAnime, crayonStorybook, shadowPuppet, ukiyoE, whiteboard, asciiCrt, countdown, captionNews, dataviz, briefingBoard,
  swissEditorial, generativeGeometry, isometricInfo, cinematicTitle, darkKeynote, risograph, halftoneDossier, crtVhs, silkscreenPoster, silentFilm,
  inkWash, watercolor, woodcut, impasto, urbanSketch, paperPopup, paperLantern, newsreel, newsPackage, spyTitles,
  evaTechBlue, evaMinimal];

export const stylePackIds = stylePacks.map(pack => pack.id);

export function findStylePack(id: string) {
  return stylePacks.find(pack => pack.id === id);
}

/** 同题材对比用：所有画风共用一份文案，只换实现。 */
export const styleSampleCopy: StylePackCopy = {
  title: "Lumo",
  subtitle: "让一个想法变成一支片",
  metric: "10",
  note: "首批可渲染画风",
};
