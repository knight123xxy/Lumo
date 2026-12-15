import { readFile } from "@lumo/file";
import { join } from "node:path";
import { activeResource } from "./registry";

// ACT(task-91 M4-E)：把 STYLE.md/style.json 抽成「结构化设计令牌」，并用骨架模板生成工程。
// 目标：Agent 不再自由发挥写视觉，而是拿令牌 + 固定结构，只填文案；不硬编码任何单一风格参数。

export type StyleSpec = {
  slug: string;
  /** 分类（来自 style.json 的 category_cn/category_en），用于按类别开关构件层 */
  category?: string;
  name: string;
  palette: string[];
  colors: { background: string; accent: string; text: string };
  fonts: { display: string; body: string };
  geometry: string[];
  composition: string[];
  motion: string[];
  invariants: string[];
  source: "style-md" | "fallback";
};

const COLOR_WORDS: Record<string, string> = {
  gold: "#c9a24b", "金": "#c9a24b", 金色: "#c9a24b", silver: "#c8ccd2", 银: "#c8ccd2",
  black: "#0b0b0e", 黑: "#0b0b0e", 黑色: "#0b0b0e", white: "#f6f1e7", 白: "#f6f1e7",
  cream: "#f3ead7", 米白: "#f3ead7", ivory: "#f3ead7", beige: "#e8ddc4",
  red: "#c0392b", 红: "#c0392b", 朱红: "#c8102e", crimson: "#b3242f",
  navy: "#1c2a4a", 深蓝: "#1c2a4a", blue: "#3b6ea5", 蓝: "#3b6ea5", teal: "#257f7b",
  green: "#4a7c59", 绿: "#4a7c59", purple: "#5b3a70", 紫: "#5b3a70",
  orange: "#d4762e", 橙: "#d4762e", pink: "#e08aa0", brown: "#6b4a2f", 棕: "#6b4a2f",
};
const GEOMETRY_WORDS = ["放射", "radial", "sunburst", "扇形", "条纹", "stripe", "网格", "grid", "阶梯", "stair", "三角", "triangle", "菱形", "diamond", "zigzag", "chevron", "拱", "arch", "弧", "arc", "线条", "line", "圆形", "circle", "圆环", "ring", "几何", "geometry"];
const COMPOSITION_WORDS = ["对称", "symmetr", "中心", "center", "居中", "边框", "border", "frame", "外框", "角饰", "corner", "ornament", "装饰", "留白", "margin", "版式", "layout", "网格", "grid", "对齐", "align", "层次", "hierarch"];
const MOTION_WORDS = ["生长", "grow", "绘制", "draw", "遮罩", "mask", "揭示", "reveal", "错落", "stagger", "渐隐", "fade", "弹", "spring", "运动", "motion", "转场", "transition", "扫描", "scan"];
const INVARIANT_WORDS = ["必须", "must", "always", "never", "不要", "禁止", "only", "只能", "必须保持", "不能"];
// 通用「视觉母题」词表：从 STYLE.md 里抽短令牌，而不是整段文字。
const MOTIF_WORDS = ["sunburst", "放射", "radial", "stepped arch", "ziggurat", "阶梯", "arch", "拱", "fish-scale", "鱼鳞", "chevron", "山形", "fan", "扇形", "sparkle", "星芒", "speed line", "速度线", "clock face", "钟面", "dial", "表盘", "grid", "网格", "stripe", "条纹", "hairline", "细线", "double line", "双线", "frame", "边框", "corner", "角饰", "ornament", "装饰", "bulb", "灯泡", "marquee", "跑马灯", "monogram", "字母组合", "triangle", "三角形", "diamond", "菱形", "circle", "圆", "ring", "环"];

function luminance(hex: string) {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function saturation(hex: string) {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

function sentences(markdown: string) {
  return markdown
    .split(/\n+/)
    .map(line => line.replace(/^[#>*\-\d.\s]+/, "").trim())
    .filter(line => line.length >= 4 && line.length <= 220);
}

function shorten(value: string, max = 90) {
  const clause = value.split(/[。；;:：]|\s\|\s/)[0]!.trim();
  return clause.length > max ? `${clause.slice(0, max)}…` : clause;
}

function pick(text: string, words: string[], limit = 6) {
  const hits: string[] = [];
  for (const line of sentences(text)) {
    const lower = line.toLowerCase();
    if (words.some(word => lower.includes(word.toLowerCase()))) {
      const short = shorten(line);
      if (!hits.some(existing => existing === short)) hits.push(short);
      if (hits.length >= limit) break;
    }
  }
  return hits;
}

export async function extractStyleSpec(slug: string): Promise<StyleSpec | undefined> {
  const styles = await activeResource("lemo-styles");
  if (!styles) return undefined;
  const directory = join(styles.payloadPath, "styles", slug);
  const styleMd = await readFile(join(directory, "STYLE.md"), "utf8").catch(() => null);
  if (!styleMd) return undefined;
  const metaRaw = await readFile(join(directory, "style.json"), "utf8").catch(() => null);
  let meta: Record<string, unknown> = {};
  if (metaRaw) { try { meta = JSON.parse(metaRaw) as Record<string, unknown>; } catch { meta = {}; } }

  const palette: string[] = [];
  for (const match of styleMd.matchAll(/#[0-9a-f]{6}\b/gi)) {
    const hex = match[0].toLowerCase();
    if (!palette.includes(hex)) palette.push(hex);
  }
  for (const [word, hex] of Object.entries(COLOR_WORDS)) {
    if (new RegExp(word, "i").test(styleMd) && !palette.includes(hex)) palette.push(hex);
  }
  const unique = [...new Set(palette)].slice(0, 8);
  const byLum = [...unique].sort((left, right) => luminance(left) - luminance(right));
  const background = byLum[0] ?? "#0b0b0e";
  const text = byLum.at(-1) ?? "#f6f1e7";
  // 强调色 = 文中被反复提到、且不是背景/文字色里最靠的中性色；同分按饱和度。
  const mentions = (hex: string) => {
    const hexCount = (styleMd.match(new RegExp(hex.replace("#", "#?"), "gi")) ?? []).length;
    const word = Object.entries(COLOR_WORDS).find(([, value]) => value === hex)?.[0] ?? "";
    const wordCount = word ? (styleMd.match(new RegExp(word, "gi")) ?? []).length : 0;
    return hexCount + wordCount;
  };
  const candidates = unique.filter(hex => hex !== background && hex !== text);
  const accent = (candidates.length ? candidates : unique).sort((left, right) =>
    mentions(right) - mentions(left) || saturation(right) - saturation(left))[0] ?? text;

  const serif = /\bserif\b|衬线|times|georgia|didot|bodoni|engraved|雕刻|deco|装饰字|艺术字|poster|大字|display/i.test(styleMd);
  const mono = /\bmono\b|等宽|courier/i.test(styleMd);
  const fonts = {
    display: mono ? 'ui-monospace, "SFMono-Regular", Menlo, monospace' : serif ? 'Georgia, "Times New Roman", "Songti SC", serif' : 'system-ui, -apple-system, "PingFang SC", sans-serif',
    body: 'system-ui, -apple-system, "PingFang SC", sans-serif',
  };
  return {
    slug,
    category: typeof meta.category_cn === "string" && meta.category_cn ? meta.category_cn
      : (typeof meta.category_en === "string" ? meta.category_en : undefined),
    name: typeof meta.cn === "string" && meta.cn ? meta.cn : (typeof meta.en === "string" ? meta.en : slug),
    palette: unique,
    colors: { background, accent, text },
    fonts,
    geometry: (() => {
      const motifs: string[] = [];
      const lower = styleMd.toLowerCase();
      for (const motif of MOTIF_WORDS) if (lower.includes(motif.toLowerCase()) && !motifs.includes(motif)) motifs.push(motif);
      return motifs.length ? motifs.slice(0, 8) : pick(styleMd, GEOMETRY_WORDS);
    })(),
    composition: pick(styleMd, COMPOSITION_WORDS),
    motion: pick(styleMd, MOTION_WORDS),
    invariants: pick(styleMd, INVARIANT_WORDS, 5),
    source: "style-md",
  };
}

export type SkeletonOptions = { force?: Record<string, boolean>; intensity?: number; displayFont?: string };

/** gaps → 骨架构件的通用映射（按「缺口类型」而非按风格；不硬编码任何风格参数）。 */
export function mapGapsToOptions(gaps: string[], spec: StyleSpec): SkeletonOptions {
  const force: Record<string, boolean> = {};
  let intensity = 1;
  let displayFont: string | undefined;
  const text = gaps.join(" ").toLowerCase();
  const rules: [RegExp, string[]][] = [
    [/放射|radial|sunburst|线|line|速度线|speed/, ["radial"]],
    [/边框|外框|frame|border|双线|double/, ["frame", "ornament"]],
    [/对称|symmetr|中心轴|centre axis|center axis/, ["frame"]],
    [/阶梯|拱|arch|ziggurat|金字塔|stepped/, ["arch", "stairs"]],
    [/鱼鳞|fish-scale|scallop/, ["fishScale"]],
    [/山形|chevron|zigzag/, ["chevron"]],
    [/扇形|fan\b/, ["fan"]],
    [/灯泡|bulb|跑马灯|marquee/, ["bulbs"]],
    [/门|door|panel|开合/, ["doors"]],
    [/星芒|sparkle|four-point/, ["sparkle"]],
    [/网格|grid/, ["grid"]],
  ];
  for (const [pattern, flags] of rules) if (pattern.test(text)) for (const flag of flags) force[flag] = true;
  if (/扁平|flat|对比|contrast|层次|depth|没有质感|材质/.test(text)) intensity = 1.3;
  if (/衬线|serif|字体|font|标题|typography|无衬线/.test(text)) displayFont = 'Georgia, "Times New Roman", "Songti SC", serif';
  // 颜色纠正：只接受「中间调、有饱和度」的颜色（跳过背景/文字极值，避免把强调色改成黑底导致全黑画面）
  for (const [word, hex] of Object.entries(COLOR_WORDS)) {
    if (!new RegExp(word, "i").test(text) || !spec.palette.includes(hex)) continue;
    if (hex === spec.colors.background || hex === spec.colors.text) continue;
    const lum = (() => { const v = hex.replace("#", ""); const [r, g, b] = [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; })();
    const sat = (() => { const v = hex.replace("#", ""); const [r, g, b] = [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; })();
    if (lum > 0.08 && lum < 0.92 && sat > 0.25) { spec.colors.accent = hex; break; }
  }
  return { force, intensity, displayFont };
}

/** 由令牌生成骨架工程：结构固定，只随令牌改变视觉构件；Agent 只需提供文案。 */
export function buildSkeletonProject(spec: StyleSpec, script: string, aspectRatio: string, durationSeconds: number, options: SkeletonOptions = {}) {
  const [w, h] = /^\d+:\d+$/.test(aspectRatio) ? aspectRatio.split(":").map(Number) : [16, 9];
  // 横版以 1920 为长边、竖版以 1080 为短边（9:16 → 1080×1920）
  const width = w >= h ? 1920 : 1080;
  const height = w >= h ? Math.round(1920 * h / w) : Math.round(1080 * h / w);
  const lines = script.split(/\n+/).map(line => line.trim()).filter(Boolean);
  const cards = (lines.length ? lines : [spec.name]).slice(0, 8);
  const geometry = spec.geometry.join(" ").toLowerCase();
  const composition = spec.composition.join(" ").toLowerCase();
  const radial = /放射|radial|sunburst|扇形/.test(geometry);
  const grid = /网格|grid|条纹|stripe/.test(geometry);
  const stairs = /阶梯|stair|三角|triangle|ziggurat/.test(geometry);
  const arch = /arch|拱|ziggurat|阶梯/.test(geometry);
  const chevron = /chevron|山形|zigzag/.test(geometry);
  const fan = /fan|扇形|放射|sunburst|radial/.test(geometry);
  const bulbs = /bulb|灯泡|marquee|跑马灯/.test(geometry);
  const fishScale = /fish-scale|鱼鳞|scallop|扇贝/.test(`${geometry} ${composition}`);
  const doors = /door|门|panel|开合|split/.test(`${geometry} ${composition}`);
  const sparkle = /sparkle|星芒|four-point|四角星/.test(`${geometry} ${composition}`);
  const frame = /边框|border|frame|外框|双线|double line/.test(composition) || /边框|border|frame|外框/.test(spec.geometry.join(" ").toLowerCase());
  const ornament = /角饰|corner|ornament|装饰|sparkle|星芒/.test(`${composition} ${spec.geometry.join(" ").toLowerCase()}`);
  // ACT：通用「信息图层/线稿图元」构件（只按令牌开关，不为某个风格写特例）。
  // 触发词来自 STYLE.md 的通用词汇：图解/线稿/蓝图/示意/标注/箭头/线框/单色/纸纹/等宽。
  const allTokens = `${geometry} ${composition} ${spec.invariants.join(" ").toLowerCase()} ${spec.motion.join(" ").toLowerCase()} ${spec.fonts.display}`;
  const diagram = /diagram|图解|线稿|蓝figur|蓝图|blueprint|schematic|示意|info-?graphic|信息图|technical|标注|箭头|arrow/.test(allTokens);
  const wire = /线框|wireframe|outline|描边|stroke|line drawing|线稿/.test(allTokens);
  const callouts = /标注|label|callout|引线|annotation|图注/.test(allTokens);
  const arrows = /箭头|arrow|flow|流向|流程/.test(allTokens);
  const mono = /mono|等宽|courier|typewriter|terminal/.test(allTokens);
  const paperTexture = /纸纹|paper|grain|噪点|noise|risograph|print/.test(allTokens);
  // B 类通用层（按令牌开关）：
  const layoutZones = diagram && /布局|layout|分段|三段|区域|区/.test(allTokens) || diagram; // 图解类默认三段式版式
  const nodeGraph = diagram && /节点|node|连线|connect|关系|流程|流程|箭头|flow/.test(allTokens);
  const hierarchy = diagram && /层级|hierarchy|主次|层级|标题区|注释/.test(allTokens) || diagram;
  // 剪辑纪实 / 新闻叠加
  // 只按类别 + 强特征词开启，避免 art-deco 等风格里的 "montage/字幕" 误触发新闻叠加层。
  const newsOverlay = spec.category === "剪辑纪实" || /新闻|快讯|newsreel|broadcast|lower.?third|时间码|timecode|角标|分屏|split.?screen/.test(allTokens);
  // 排版强化
  // 排版强化层：只认排版体系强特征词（swiss/grotesk/baseline/type scale/column grid），避免 art-deco 误触发
  const typographyGrid = /基线|baseline|栏宽|column|字号阶梯|type.?scale|swiss|helvetica|grotesk|grid system|网格系统|对齐锚点/.test(allTokens);
  const dial = /dial|clock|表盘|钟面|仪表/.test(allTokens);
  const sunburstStrong = /sunburst|放射|radi(?:al|ate)|光束|beam/.test(allTokens);
  const force = options.force ?? {};
  const enabled = (flag: string, value: boolean) => force[flag] ?? value;
  const intensity = options.intensity ?? 1;
  const displayFont = options.displayFont ?? spec.fonts.display;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:${spec.colors.background};overflow:hidden}canvas{display:block}</style></head>
<body><canvas id="c" width="${width}" height="${height}"></canvas><script type="module" src="./main.js"></script></body></html>`;
  const main = `const c=document.getElementById("c"),g=c.getContext("2d");
const W=${width},H=${height},DUR=${durationSeconds};
const CARDS=${JSON.stringify(cards)},STYLE=${JSON.stringify(spec.name)};
const BG=${JSON.stringify(spec.colors.background)},ACCENT=${JSON.stringify(spec.colors.accent)},TEXT=${JSON.stringify(spec.colors.text)};
const DISPLAY=${JSON.stringify(displayFont)},BODY=${JSON.stringify(spec.fonts.body)};
const FLAGS={radial:${enabled("radial", radial)},grid:${enabled("grid", grid)},stairs:${enabled("stairs", stairs)},arch:${enabled("arch", arch)},chevron:${enabled("chevron", chevron)},fan:${enabled("fan", fan)},bulbs:${enabled("bulbs", bulbs)},fishScale:${enabled("fishScale", fishScale)},doors:${enabled("doors", doors)},sparkle:${enabled("sparkle", sparkle)},frame:${enabled("frame", frame)},ornament:${enabled("ornament", ornament)},diagram:${enabled("diagram", diagram)},wire:${enabled("wire", wire)},callouts:${enabled("callouts", callouts)},arrows:${enabled("arrows", arrows)},mono:${mono},paperTexture:${enabled("paperTexture", paperTexture)},layoutZones:${enabled("layoutZones", layoutZones)},nodeGraph:${enabled("nodeGraph", nodeGraph)},hierarchy:${enabled("hierarchy", hierarchy)},newsOverlay:${enabled("newsOverlay", newsOverlay)},typographyGrid:${enabled("typographyGrid", typographyGrid)},dial:${dial},sunburstStrong:${sunburstStrong},intensity:${intensity}};
window.DUR=DUR;
window.render=(t)=>{
  g.fillStyle=BG;g.fillRect(0,0,W,H);
  const cx=W/2,cy=H*0.5,reveal=Math.min(1,t/0.9);
  if(FLAGS.radial){
    g.save();g.translate(cx,cy);
    const rays=Math.round(22*FLAGS.intensity);
    for(let i=0;i<rays;i++){const a=(-Math.PI/2)+(i-(rays-1)/2)*0.055*FLAGS.intensity;
      g.strokeStyle=ACCENT;g.globalAlpha=0.5*reveal;g.lineWidth=Math.max(1,W*0.0012);
      g.beginPath();g.moveTo(0,0);g.lineTo(Math.cos(a)*W*0.62,Math.sin(a)*H*0.9);g.stroke();}
    g.globalAlpha=1;g.restore();
  }
  if(FLAGS.grid){
    g.strokeStyle=ACCENT;g.globalAlpha=0.16*reveal;g.lineWidth=1;
    for(let x=0;x<W;x+=Math.max(40,W/24)){g.beginPath();g.moveTo(x,0);g.lineTo(x,H);g.stroke();}
    for(let y=0;y<H;y+=Math.max(40,H/14)){g.beginPath();g.moveTo(0,y);g.lineTo(W,y);g.stroke();}
    g.globalAlpha=1;
  }
  if(FLAGS.stairs){
    g.fillStyle=ACCENT;g.globalAlpha=0.22*reveal;
    for(let i=0;i<7;i++){const s=W*0.035*(i+1);g.fillRect(cx-s,H*0.66-i*H*0.018,s*2,H*0.01);}
    g.globalAlpha=1;
  }
  if(FLAGS.arch){
    // 阶梯拱（装饰艺术的建筑化结构）：三层同心阶梯，从中心向上生长
    const base=H*0.22, w0=W*0.30, h0=H*0.05;
    g.strokeStyle=ACCENT;g.globalAlpha=0.55*reveal;g.lineWidth=Math.max(1,W*0.0016);
    for(let i=0;i<3;i++){const w=w0+i*W*0.045,h=h0+i*H*0.035;
      g.beginPath();g.moveTo(cx-w,H*0.5);g.lineTo(cx-w,H*0.5-h);g.lineTo(cx+w,H*0.5-h);g.lineTo(cx+w,H*0.5);g.stroke();}
    g.globalAlpha=1;
  }
  if(FLAGS.chevron){
    g.strokeStyle=ACCENT;g.globalAlpha=0.35*reveal;g.lineWidth=Math.max(1,W*0.0014);
    const amp=H*0.02,step=W*0.06;let y=H*0.72;
    for(let row=0;row<3;row++){g.beginPath();for(let x=-step;x<W+step;x+=step){g.lineTo(x,y);g.lineTo(x+step/2,y-amp);}g.stroke();y+=amp*2.2;}
    g.globalAlpha=1;
  }
  if(FLAGS.fan){
    g.strokeStyle=ACCENT;g.globalAlpha=0.4*reveal;g.lineWidth=Math.max(1,W*0.0012);
    for(const [fx,fy] of [[W*0.095,H*0.095],[W*0.905,H*0.095]]){
      for(let i=0;i<5;i++){g.beginPath();g.arc(fx,fy,W*0.02+i*W*0.018,-Math.PI/2,Math.PI);g.stroke();}
    }
    g.globalAlpha=1;
  }
  if(FLAGS.bulbs){
    g.fillStyle=ACCENT;g.globalAlpha=0.85*Math.min(1,t*3);
    for(let i=0;i<12;i++){const bx=W*0.12+ i*(W*0.76/11);g.beginPath();g.arc(bx,H*0.085,Math.max(2,W*0.003),0,Math.PI*2);g.fill();}
    g.globalAlpha=1;
  }
  if(FLAGS.fishScale){
    g.strokeStyle=ACCENT;g.globalAlpha=0.28*reveal;g.lineWidth=Math.max(1,W*0.001);
    const r=W*0.022;
    for(let row=0;row<5;row++){const y=H*0.78-row*r*0.9;
      for(let x=-r;x<W+r;x+=r*2){g.beginPath();g.arc(x+(row%2?r:0),y,r,Math.PI,0);g.stroke();}}
    g.globalAlpha=1;
  }
  if(FLAGS.doors){
    // 门扇：两片竖直面板从中心向两侧打开（装饰艺术的「门」转场）
    const open=Math.min(1,Math.max(0,t/0.8));
    const panelW=W*0.16*(1-open*0.55);
    g.fillStyle=BG;g.strokeStyle=ACCENT;g.lineWidth=Math.max(1,W*0.0014);g.globalAlpha=0.9;
    for(const dir of [-1,1]){const x=cx+dir*(W*0.02)+ (dir<0?-panelW:0);
      g.fillRect(x,H*0.18,panelW,H*0.64);g.strokeRect(x,H*0.18,panelW,H*0.64);}
    g.globalAlpha=1;
  }
  if(FLAGS.sparkle){
    g.fillStyle=ACCENT;g.globalAlpha=0.9*Math.min(1,t*2.5);
    const s4=W*0.012;
    for(const [sx,sy] of [[cx-W*0.34,H*0.24],[cx+W*0.34,H*0.24]]){
      g.beginPath();g.moveTo(sx,sy-s4*2);g.lineTo(sx+s4*0.6,sy-s4*0.6);g.lineTo(sx+s4*2,sy);g.lineTo(sx+s4*0.6,sy+s4*0.6);
      g.lineTo(sx,sy+s4*2);g.lineTo(sx-s4*0.6,sy+s4*0.6);g.lineTo(sx-s4*2,sy);g.lineTo(sx-s4*0.6,sy-s4*0.6);g.closePath();g.fill();}
    g.globalAlpha=1;
  }
  if(FLAGS.diagram){
    // 信息图层：方格纸底 + 描边图元 + 标注引线（全部单色描边，通用图元，不含任何对象语义）
    const stroke=FLAGS.mono?ACCENT:ACCENT;
    g.save();
    // 方格纸
    const step=Math.max(28,W/48);
    g.strokeStyle=stroke;g.globalAlpha=0.18;g.lineWidth=1;
    for(let x=0;x<W;x+=step){g.beginPath();g.moveTo(x,0);g.lineTo(x,H);g.stroke();}
    for(let y=0;y<H;y+=step){g.beginPath();g.moveTo(0,y);g.lineTo(W,y);g.stroke();}
    g.globalAlpha=1;
    // 描边图元：矩形 / 圆 / 折线
    if(FLAGS.wire){
      g.strokeStyle=stroke;g.globalAlpha=0.85;g.lineWidth=Math.max(1.5,W*0.0016);
      g.strokeRect(W*0.12,H*0.24,W*0.26,H*0.30);
      g.beginPath();g.arc(W*0.74,H*0.40,Math.min(W,H)*0.12,0,Math.PI*2);g.stroke();
      g.beginPath();g.moveTo(W*0.40,H*0.62);g.lineTo(W*0.52,H*0.54);g.lineTo(W*0.64,H*0.62);g.lineTo(W*0.76,H*0.54);g.stroke();
      g.globalAlpha=1;
    }
    // 箭头（流程感）
    if(FLAGS.arrows){
      g.strokeStyle=stroke;g.lineWidth=Math.max(1.2,W*0.0014);g.globalAlpha=0.8;
      const ax=W*0.40,ay=H*0.39,aw=W*0.10;
      g.beginPath();g.moveTo(ax,ay);g.lineTo(ax+aw,ay);g.stroke();
      g.beginPath();g.moveTo(ax+aw,ay);g.lineTo(ax+aw-aw*0.18,ay-aw*0.12);g.lineTo(ax+aw-aw*0.18,ay+aw*0.12);g.closePath();g.fillStyle=stroke;g.fill();
      g.globalAlpha=1;
    }
    // 标注引线 + 小号等宽字（通用标签）
    if(FLAGS.callouts){
      g.strokeStyle=stroke;g.globalAlpha=0.7;g.lineWidth=1;
      const labels=[[W*0.13,H*0.23,"FIG.01"],[W*0.62,H*0.53,"A"],[W*0.86,H*0.53,"B"]];
      g.font=Math.round(H*0.022)+"px "+(FLAGS.mono?DISPLAY:BODY);
      g.fillStyle=TEXT;g.textAlign="left";
      for(const [lx,ly,label] of labels){g.beginPath();g.moveTo(lx,ly);g.lineTo(lx+W*0.03,ly-H*0.02);g.lineTo(lx+W*0.09,ly-H*0.02);g.stroke();
        g.globalAlpha=0.85;g.fillText(label,lx+W*0.035,ly-H*0.03);g.globalAlpha=0.7;}
      g.globalAlpha=1;g.textAlign="center";
    }
    // 三段式布局容器：标题区 / 图示区 / 注释区（图解类通用版式）
    if(FLAGS.layoutZones){
      g.strokeStyle=stroke;g.globalAlpha=0.55;g.lineWidth=Math.max(1,W*0.0012);
      g.beginPath();g.moveTo(W*0.10,H*0.28);g.lineTo(W*0.90,H*0.28);g.stroke();
      g.globalAlpha=0.35;
      g.beginPath();g.moveTo(W*0.10,H*0.70);g.lineTo(W*0.90,H*0.70);g.stroke();
      g.globalAlpha=0.6;
      g.font=Math.round(H*0.020)+"px "+(FLAGS.mono?DISPLAY:BODY);
      g.fillStyle=TEXT;g.textAlign="left";
      g.fillText("FIG.01 / LAYOUT",W*0.10,H*0.255);
      g.globalAlpha=1;g.textAlign="center";
    }
    // 对象节点 + 连线（关系/流程语义）
    if(FLAGS.nodeGraph){
      const nodes=[[W*0.22,H*0.40,"CIRCLE"],[W*0.50,H*0.34,"RECT"],[W*0.76,H*0.44,"ROUND"]];
      g.strokeStyle=stroke;g.lineWidth=Math.max(1.5,W*0.0016);g.globalAlpha=0.9;
      for(const [nx,ny] of nodes){
        if(ny===H*0.40){g.beginPath();g.arc(nx,ny,Math.min(W,H)*0.055,0,Math.PI*2);g.stroke();}
        else if(ny===H*0.34){g.strokeRect(nx-Math.min(W,H)*0.06,ny-Math.min(W,H)*0.045,Math.min(W,H)*0.12,Math.min(W,H)*0.09);}
        else {const r=Math.min(W,H)*0.02,x=nx-Math.min(W,H)*0.06,y=ny-Math.min(W,H)*0.045,w=Math.min(W,H)*0.12,h=Math.min(W,H)*0.09;
          g.beginPath();g.moveTo(x+r,y);g.lineTo(x+w-r,y);g.quadraticCurveTo(x+w,y,x+w,y+r);g.lineTo(x+w,y+h-r);g.quadraticCurveTo(x+w,y+h,x+w-r,y+h);g.lineTo(x+r,y+h);g.quadraticCurveTo(x,y+h,x,y+h-r);g.lineTo(x,y+r);g.quadraticCurveTo(x,y,x+r,y);g.closePath();g.stroke();}
      }
      // 连线 + 箭头
      g.globalAlpha=0.75;
      for(const [a,b] of [[0,1],[1,2]]){
        const [x1,y1]=nodes[a],[x2,y2]=nodes[b];
        g.beginPath();g.moveTo(x1+Math.min(W,H)*0.06,y1);g.lineTo(x2-Math.min(W,H)*0.065,y2);g.stroke();
        const ang=Math.atan2(y2-y1,x2-x1), tip=Math.min(W,H)*0.018;
        g.beginPath();g.moveTo(x2-Math.min(W,H)*0.065,y2);
        g.lineTo(x2-Math.min(W,H)*0.065-tip*Math.cos(ang-0.4),y2-tip*Math.sin(ang-0.4));
        g.lineTo(x2-Math.min(W,H)*0.065-tip*Math.cos(ang+0.4),y2-tip*Math.sin(ang+0.4));g.closePath();g.fillStyle=stroke;g.fill();
      }
      g.globalAlpha=0.85;g.font=Math.round(H*0.020)+"px "+(FLAGS.mono?DISPLAY:BODY);g.fillStyle=TEXT;g.textAlign="center";
      for(const [nx,ny,label] of [[W*0.22,H*0.47,"NODE A"],[W*0.50,H*0.41,"NODE B"],[W*0.76,H*0.51,"NODE C"]]) g.fillText(label,nx,ny);
      g.textAlign="left";g.globalAlpha=0.65;g.font=Math.round(H*0.016)+"px "+(FLAGS.mono?DISPLAY:BODY);
      g.fillText("- 连接 / CONNECT",W*0.10,H*0.60);
      g.fillText("- 数据流 / FLOW",W*0.10,H*0.635);
      g.globalAlpha=1;g.textAlign="center";
    }
    // 纸纹噪点（确定性、低透明度）
    if(FLAGS.paperTexture){
      g.globalAlpha=0.05;g.fillStyle=TEXT;
      for(let i=0;i<1400;i++){const nx=(i*2654435761)%W,ny=(i*2246822519)%H;g.fillRect(nx,ny,1,1);}
      g.globalAlpha=1;
    }
    g.restore();
  }
  if(FLAGS.typographyGrid){
    // 排版强化层 v2：真实排版构图（左对齐大字 + 栏式正文 + 基线网格），不画调试标签
    g.save();
    const marginX=W*0.08, top=marginX*0.9;
    // 极淡网格（12 栏 + 基线）
    g.globalAlpha=0.10;g.fillStyle=ACCENT;
    for(let i=0;i<12;i++){const x=marginX+i*W*0.07;g.fillRect(x,top,1,H*0.82);}
    for(let y=top;y<H*0.90;y+=H*0.04){g.fillRect(marginX,y,W*0.84,1);}
    // 顶部 kicker（小号大写 + 页眉线）
    g.globalAlpha=0.85;g.fillStyle=TEXT;g.textAlign="left";
    g.font="600 "+Math.round(H*0.020)+"px "+(FLAGS.mono?DISPLAY:BODY);
    g.fillText("LUMO STUDIO  —  " + STYLE.toUpperCase(), marginX, top+H*0.03);
    g.globalAlpha=0.4;g.fillStyle=ACCENT;g.fillRect(marginX,top+H*0.045,W*0.84,2);
    // 左对齐大标题（阶梯字号，贴基线）
    const head=CARDS[0] ?? STYLE;
    const size=Math.round(H*0.115);
    g.globalAlpha=0.96;g.fillStyle=TEXT;g.font="700 "+size+"px "+DISPLAY;
    g.fillText(head.slice(0,14),marginX,top+H*0.30);
    // 强调色短条 + 次标题
    g.fillStyle=ACCENT;g.globalAlpha=0.9;g.fillRect(marginX,top+H*0.335,W*0.10,H*0.008);
    g.fillStyle=TEXT;g.globalAlpha=0.9;g.font="500 "+Math.round(H*0.040)+"px "+DISPLAY;
    g.fillText((CARDS[1] ?? "").slice(0, 22),marginX,top+H*0.42);
    // 栏式正文（两栏小字，真实排版版式）
    g.globalAlpha=0.62;g.font=Math.round(H*0.019)+"px "+BODY;
    const body=(CARDS.slice(1).join("  ") || STYLE).slice(0, 160);
    const colW2=W*0.38;
    for(let i=0;i<body.length;i+=44){
      const line=body.slice(i,i+44);
      const col=i<88?0:1, row=Math.floor((i%88)/44);
      g.fillText(line,marginX+col*(colW2+W*0.05),top+H*0.50+row*H*0.032);
    }
    // 右下页码/对齐锚点
    g.globalAlpha=0.55;g.textAlign="right";g.font=Math.round(H*0.018)+"px "+(FLAGS.mono?DISPLAY:BODY);
    g.fillText("01 / 01",marginX+W*0.84,top+H*0.80);
    g.globalAlpha=0.7;g.textAlign="left";
    for(const [cx2,cy2] of [[marginX,top],[marginX+W*0.84,top],[marginX,top+H*0.82],[marginX+W*0.84,top+H*0.82]]){
      g.fillStyle=ACCENT;g.fillRect(cx2-1,cy2-1,H*0.006,H*0.006);
    }
    g.restore();
    g.globalAlpha=1;g.textAlign="center";
  }
  if(FLAGS.newsOverlay){
    // 新闻/纪实叠加层（令牌/类别门控）：字幕条 + 时间码 + 角标 + 分屏 + 档案墙 + BREAKING + 表盘 + 放射
    // 分屏网格
    g.strokeStyle=ACCENT;g.globalAlpha=0.22;g.lineWidth=Math.max(1,W*0.0012);
    for(let i=1;i<3;i++){g.beginPath();g.moveTo(W*i/3,0);g.lineTo(W*i/3,H);g.stroke();}
    g.beginPath();g.moveTo(0,H*0.62);g.lineTo(W,H*0.62);g.stroke();
    g.globalAlpha=1;
    // 档案墙：3 格缩略 + 扫描线 + REC
    const thumbs=[[W*0.60,H*0.13],[W*0.74,H*0.13],[W*0.88,H*0.13]];
    for(const [tx,ty] of thumbs){
      const tw=W*0.12,th=H*0.15;
      g.strokeStyle=ACCENT;g.lineWidth=Math.max(1,W*0.0012);g.globalAlpha=0.75;
      g.strokeRect(tx,ty,tw,th);
      g.globalAlpha=0.28;g.fillStyle=TEXT;
      const shift=(t*40+tx)%th;
      g.fillRect(tx,ty+shift,tw,Math.max(1,H*0.003));
      g.globalAlpha=0.65;g.textAlign="left";g.font=Math.round(H*0.014)+"px "+(FLAGS.mono?DISPLAY:BODY);
      g.fillText("REC",tx+W*0.006,ty+th-H*0.008);
      g.textAlign="center";g.globalAlpha=1;
    }
    // 主档案框 + 印刷边框 + 扫描线
    const aw=W*0.28, ah=H*0.24, ax0=W*0.06, ay0=H*0.13;
    g.strokeStyle=ACCENT;g.lineWidth=Math.max(2,W*0.002);g.globalAlpha=0.9;
    g.strokeRect(ax0,ay0,aw,ah);
    g.globalAlpha=0.4;g.fillStyle=TEXT;
    for(let sy=ay0;sy<ay0+ah;sy+=Math.max(3,H*0.006)){g.fillRect(ax0,sy,aw,1);}
    g.globalAlpha=0.8;g.fillStyle=TEXT;g.textAlign="left";g.font=Math.round(H*0.020)+"px "+(FLAGS.mono?DISPLAY:BODY);
    g.fillText("ARCHIVE · 19XX",ax0+W*0.008,ay0+H*0.032);
    g.fillStyle=ACCENT;g.fillRect(ax0+W*0.008,ay0+ah*0.86,aw*0.20,H*0.012);
    g.textAlign="center";
    // BREAKING 顶部条
    g.fillStyle=ACCENT;g.globalAlpha=0.9;g.fillRect(W*0.06,H*0.045,W*0.22,H*0.048);
    g.fillStyle=BG;g.font="700 "+Math.round(H*0.026)+"px "+BODY;
    g.fillText("BREAKING",W*0.06+W*0.11,H*0.045+H*0.033);
    g.globalAlpha=1;
    // 底部字幕条（主标题 + 副标题 + ON AIR）
    const barH=H*0.16, barY=H-barH-H*0.04;
    g.fillStyle="rgba(0,0,0,0.74)";g.fillRect(W*0.06,barY,W*0.88,barH);
    g.fillStyle=ACCENT;g.fillRect(W*0.06,barY,Math.max(4,W*0.004),barH);
    g.textAlign="left";g.fillStyle=TEXT;g.globalAlpha=0.96;
    g.font=Math.round(H*0.045)+"px "+BODY;
    g.fillText(CARDS[Math.min(CARDS.length-1,Math.floor((t/DUR)*CARDS.length))],W*0.09,barY+barH*0.5);
    g.globalAlpha=0.72;g.font=Math.round(H*0.021)+"px "+(FLAGS.mono?DISPLAY:BODY);
    g.fillText("LUMO / LIVE REPORT  ·  ON AIR",W*0.09,barY+barH*0.82);
    g.fillStyle=ACCENT;g.globalAlpha=0.92;g.fillRect(W*0.94-W*0.10,barY+barH*0.20,W*0.075,barH*0.30);
    g.fillStyle=BG;g.textAlign="center";g.font="600 "+Math.round(H*0.020)+"px "+BODY;
    g.fillText("ON AIR",W*0.94-W*0.10+W*0.075/2,barY+barH*0.20+barH*0.22);
    // 时间码
    g.globalAlpha=0.85;g.textAlign="left";g.font=Math.round(H*0.026)+"px ui-monospace, Menlo, monospace";g.fillStyle=TEXT;
    g.fillText("00:"+String(Math.floor(t)).padStart(2,"0")+":"+String(Math.floor((t%1)*24)).padStart(2,"0"),W*0.06,H*0.105);
    // 右上角标
    const bugW=W*0.13,bugH=H*0.062;
    g.globalAlpha=0.9;g.fillStyle=ACCENT;g.fillRect(W*0.94-bugW,H*0.075,bugW,bugH);
    g.fillStyle=BG;g.textAlign="center";g.font="600 "+Math.round(H*0.028)+"px "+BODY;
    g.fillText("NEWS",W*0.94-bugW/2,H*0.075+bugH*0.68);
    // 表盘刻度
    if(FLAGS.dial){
      const dx=W*0.82,dy=H*0.33,dr=Math.min(W,H)*0.075;
      g.strokeStyle=ACCENT;g.lineWidth=Math.max(1.5,W*0.0016);g.globalAlpha=0.9;
      g.beginPath();g.arc(dx,dy,dr,0,Math.PI*2);g.stroke();
      for(let i=0;i<12;i++){const a=-Math.PI/2+i*Math.PI/6;g.beginPath();g.moveTo(dx+Math.cos(a)*dr*0.82,dy+Math.sin(a)*dr*0.82);g.lineTo(dx+Math.cos(a)*dr,dy+Math.sin(a)*dr);g.stroke();}
      g.beginPath();g.moveTo(dx,dy);g.lineTo(dx+Math.cos(-Math.PI/2+(t/DUR)*Math.PI*2)*dr*0.7,dy+Math.sin(-Math.PI/2+(t/DUR)*Math.PI*2)*dr*0.7);g.stroke();
    }
    // 实心放射
    if(FLAGS.sunburstStrong){
      g.save();g.translate(W*0.5,H*0.5);g.globalAlpha=0.20;
      for(let i=0;i<18;i++){const a=(-Math.PI/2)+i*Math.PI/9;g.fillStyle=ACCENT;g.beginPath();g.moveTo(0,0);
        g.lineTo(Math.cos(a-0.03)*W*0.7,Math.sin(a-0.03)*H);g.lineTo(Math.cos(a+0.03)*W*0.7,Math.sin(a+0.03)*H);g.closePath();g.fill();}
      g.globalAlpha=1;g.restore();
    }
    // 快切时间轴
    g.globalAlpha=0.6;g.fillStyle=TEXT;
    for(let i=0;i<24;i++){const x=W*0.06+i*(W*0.88/23);g.fillRect(x,H*0.985,Math.max(1,W*0.0015),H*0.008);}
    g.fillStyle=ACCENT;g.fillRect(W*0.06+((t/DUR)%1)*W*0.88,H*0.978,Math.max(3,W*0.004),H*0.018);
    g.globalAlpha=1;g.textAlign="center";
  }
  if(FLAGS.frame){
    g.strokeStyle=ACCENT;g.lineWidth=Math.max(2,W*0.003);g.globalAlpha=0.9;
    g.strokeRect(W*0.05,H*0.05,W*0.9,H*0.9);
    g.lineWidth=1;g.strokeRect(W*0.065,H*0.065,W*0.87,H*0.87);g.globalAlpha=1;
    if(FLAGS.ornament){
      const s=W*0.035;g.fillStyle=ACCENT;
      for(const [x,y] of [[W*0.05,H*0.05],[W*0.95,H*0.05],[W*0.05,H*0.95],[W*0.95,H*0.95]]){
        g.beginPath();g.moveTo(x,y);g.lineTo(x+s,y);g.lineTo(x,y+s);g.closePath();g.fill();}
    }
  }
  const per=DUR/CARDS.length, idx=Math.min(CARDS.length-1,Math.floor(t/per)), local=(t/per)*CARDS.length-idx;
  const ease=Math.min(1,local*3), appear=Math.max(0,Math.min(1,(local-0.06)*4));
  g.textAlign="center";g.fillStyle=TEXT;g.globalAlpha=appear;
  g.font=\`600 \${Math.round(H*0.105)}px \${DISPLAY}\`;
  g.fillText(CARDS[idx],cx,H*0.42+(1-ease)*H*0.05);
  g.globalAlpha=Math.min(1,local*2);g.fillStyle=ACCENT;
  g.fillRect(cx-W*0.12*ease,H*0.5,W*0.24*ease,Math.max(2,H*0.004));
  g.globalAlpha=0.72;g.fillStyle=TEXT;g.font=\`\${Math.round(H*0.026)}px \${BODY}\`;
  g.fillText(STYLE,cx,H*0.9);g.globalAlpha=1;
};
window.READY=true;`;
  return { html, main, width, height };
}
