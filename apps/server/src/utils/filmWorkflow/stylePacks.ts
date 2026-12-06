import { executeSceneRender } from "./renderExecution";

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
};

const shell = (tech: StylePackTech, width: number, height: number, body: string, css = "", script = "") => `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  * { box-sizing: border-box; }
  ${css}
</style></head><body>${body}<script>${script}</script></body></html>`;

const canvasPaint = (width: number, height: number, paint: string) => shell("canvas2d", width, height,
  `<canvas id="stage" width="${width}" height="${height}"></canvas>`,
  `#stage { display: block; }`,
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
    `#stage { display: block; image-rendering: pixelated; }`,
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

export const stylePacks: StylePack[] = [blueprint, comicPop, dataMotion, editorialCollage, flatVector,
  guochao, kineticBrutalist, minimalUi, paperCut, oneLine,
  artDeco, conceptMorph, copperplate, illuminated, painterly, particleField, pixelGame, rubberHose, stainedGlass, terminalAscii];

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
