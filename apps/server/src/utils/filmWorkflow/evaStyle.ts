import { evaCss, evaEngine, evaFonts, evaKit, evaTemplates } from "./evaStyle.generated";
import type { SceneSpec } from "./model";

// eva-video-style（MIT）的两张模板接进我们的逐帧渲染契约：
// 引擎本身就把画面写成 t 的纯函数，暴露 window.READY / END / renderAt(t) / imgWait()，与我们的 draw(page,key) 对齐。

export type EvaTemplateId = "t13" | "t21";
export const evaTemplateIds: EvaTemplateId[] = ["t13", "t21"];

/** 场景规格里用 `eva:<模板>` 引用这两张模板，与 `transition:<块名>` 同一套约定。 */
export const evaPrefix = "eva:";

export function evaTemplateOf(componentId: string) {
  if (!componentId.startsWith(evaPrefix)) return undefined;
  const id = componentId.slice(evaPrefix.length);
  return (evaTemplateIds as string[]).includes(id) ? (id as EvaTemplateId) : undefined;
}

/** 把镜头场景的文本层映射成模板文案：首行标题、次行副题、其余作为目录项。 */
export function evaCopyFromScene(scene: SceneSpec, fallbackTitle: string): EvaCopy {
  const texts = scene.layers.filter(layer => layer.kind === "text").map(layer => layer.content.trim()).filter(Boolean);
  const title = texts[0] || fallbackTitle;
  const subtitle = texts[1] || scene.intent?.trim() || "";
  const items = texts.slice(2, 6).map(text => [text, ""] as [string, string]);
  return {
    ...evaDefaultCopy,
    title,
    // 画面副题就是用来说明的第二句：T21 的正文本体与 T13 的副题共用它。
    subtitle,
    body: subtitle || evaDefaultCopy.body,
    italic: "",
    kicker: "",
    listTitle: subtitle || evaDefaultCopy.listTitle,
    items: items.length ? items : evaDefaultCopy.items.slice(0, 2),
    cardsTitle: title,
  };
}

const fontFaces = evaFonts.map(({ name, data }) => `@font-face{font-family:'${name}';src:url(data:font/ttf;base64,${data}) format('truetype');font-weight:400;font-style:${name.includes("Italic") ? "italic" : "normal"};font-display:block}`).join("");

/** T13 科技蓝：HUD 取景框 + 巨字标题 + 目录行 + 三张栏卡。 */
function t13Scenes(copy: EvaCopy) {
  return `(function () {
  const C = EV, { el, tf, P, ease } = C, k = K, T = K.T, X = T.TECH;
  C.end = 6;
  // 本轮只做模板动效，不接实拍说话人画面：关掉 Eva 窗口，否则默认满屏占位会盖住整张图。
  C.evaKeys = [{ t: 0, L: { x: 0, y: 0, w: 0, h: 0, o: 0 } }];
  C.ringFn = () => ({ color: X.CYAN, width: 2, glow: "rgba(98,240,255,.35)", shadow: .5, hud: X.CYAN });
  const COPY = ${JSON.stringify(copy)};

  C.scene({ t0: 0, t1: 2.02, bg: T.techBg, quiet: true, build(L) {
      const st = {}; st.f = T.techFrame(L); st.t = T.techTitle(L, COPY.title, COPY.subtitle, 200, 400, 120);
      // 中文文案长短差异大：按可用宽度收敛字号，长标题不会被画布右缘裁掉。
      C.fit(st.t.a, 1500, 54); C.fit(st.t.b, 1500, 22);
      st.c = T.corner(L, 1180, 90); return st; },
    update(lt, st) { T.techFrameAt(st.f, P(lt, 0, 1.2)); tf(st.t.a, C.slide(lt, .2, .5, -60, 0)); tf(st.t.b, { o: P(lt, .9, .5) }); st.c.style.opacity = P(lt, .1, .4); } });

  C.scene({ t0: 2, t1: 4.02, bg: T.techBg, build(L) {
      const st = {}; st.f = T.techFrame(L); st.h = T.techTitle(L, COPY.listTitle, "", 0, 140, 72, "center");
      st.toc = T.toc(L, COPY.items, 620); return st; },
    update(lt, st) { T.techFrameAt(st.f, 1); tf(st.h.a, { o: P(lt, .05, .3) });
      st.toc.r.forEach((r, i) => tf(r, C.slide(lt, .15 + i * .18, .4, i % 2 ? 50 : -50, 0))); } });

  C.scene({ t0: 4, t1: C.end + .05, bg: T.techBg, build(L) {
      const st = {}; st.f = T.techFrame(L); st.h = T.techTitle(L, COPY.cardsTitle, "", 0, 90, 64, "center");
      st.cards = COPY.cards.map((item, i) => T.colCard(L, 250 + i * 490, 250, 440, 600, item.icon, item.title, item.bullets, "0" + (i + 1)));
      return st; },
    update(lt, st) { T.techFrameAt(st.f, 1); tf(st.h.a, { o: P(lt, .05, .3) });
      st.cards.forEach((c, i) => tf(c, C.slide(lt, .2 + i * .18, .45, 0, 40))); } });
})();`;
}

/** T21 简洁极简：暖砂纸、衬线大标题（一个斜体词）、细线、同心圆。 */
function t21Scenes(copy: EvaCopy) {
  return `(function () {
  const C = EV, { el, tf, P, ease, clamp } = C, k = K;
  const M = { BG: "#ece8e0", INK: "#1c1b18", MUTE: "#6f6a61", HAIR: "#cbbfa9", DASH: "#d8cfbf",
    SERIF: "'Playfair Display', 'Songti SC', serif", SANS: "'Space Mono', 'PingFang SC', sans-serif" };
  const COPY = ${JSON.stringify(copy)};
  C.end = 6;
  C.evaKeys = [{ t: 0, L: { x: 0, y: 0, w: 0, h: 0, o: 0 } }];
  C.ringFn = () => ({ color: M.HAIR, width: 2, shadow: 0 });
  const rise = (e, t, t0, d) => { const u = ease.io3(clamp(P(t, t0, d || .9))); tf(e, { y: 24 * (1 - u), o: u }); };

  C.scene({ t0: 0, t1: C.end + .05, bg: M.BG, quiet: true, build(L) {
      const st = {};
      st.v = el(L, "div", "abs", { left: "80px", top: "0px", width: "1px", height: "1080px", background: M.HAIR, transformOrigin: "50% 0" });
      const sv = k.svg(L, 1920, 1080, 0, 0);
      st.c1 = k.sv(sv, "circle", { cx: 1360, cy: 450, r: 370, fill: "none", stroke: M.HAIR, "stroke-width": 1.5 });
      st.c1.setAttribute("stroke-dasharray", 2 * Math.PI * 370);
      st.c2 = k.sv(sv, "circle", { cx: 1360, cy: 450, r: 270, fill: "none", stroke: M.DASH, "stroke-width": 1.5, "stroke-dasharray": "4 7" });
      st.kick = el(L, "div", "abs", { left: "128px", top: "150px", fontFamily: M.SANS, fontWeight: "700", fontSize: "22px", letterSpacing: ".22em", color: M.MUTE }, COPY.kicker);
      st.h1 = el(L, "div", "abs", { left: "124px", top: "210px", fontFamily: M.SERIF, fontWeight: "400", fontSize: "150px", lineHeight: "1.05", color: M.INK, letterSpacing: "-1px" }, COPY.title);
      st.h2 = el(L, "div", "abs", { left: "124px", top: "370px", fontFamily: M.SERIF, fontStyle: "italic", fontSize: "150px", lineHeight: "1.05", color: M.INK }, COPY.italic);
      C.fit(st.h1, 1600, 64); C.fit(st.h2, 1600, 64);
      st.par = el(L, "div", "abs", { left: "128px", top: "580px", width: "820px", fontFamily: M.SANS, fontSize: "34px", lineHeight: "1.5", color: M.MUTE, whiteSpace: "normal" }, COPY.body);
      C.fit(st.par, 820, 20);
      st.meta = COPY.meta.map(([a, b], i) => { const d = el(L, "div", "abs", { left: (128 + i * 260) + "px", top: "800px" });
        el(d, "div", "", { fontFamily: M.SERIF, fontSize: "34px", color: M.INK }, a);
        el(d, "div", "", { fontFamily: M.SANS, fontSize: "15px", letterSpacing: ".2em", color: M.MUTE, marginTop: "6px" }, b); return d; });
      return st; },
    update(lt, st) {
      st.v.style.transform = "scaleY(" + ease.io3(clamp(P(lt, 0, 1.2))) + ")";
      st.c1.style.strokeDashoffset = 2 * Math.PI * 370 * (1 - ease.io3(clamp(P(lt, .1, 1.6))));
      st.c2.style.opacity = P(lt, .6, .8);
      rise(st.kick, lt, .2, .8); rise(st.h1, lt, .35, 1); rise(st.h2, lt, .6, 1); rise(st.par, lt, 1.1, 1);
      st.meta.forEach((m, i) => rise(m, lt, 1.6 + i * .15, .8));
    } });
})();`;
}

export type EvaCopy = {
  title: string; subtitle: string; listTitle: string; items: [string, string][]; cardsTitle: string;
  cards: { icon: string; title: string; bullets: string[] }[];
  kicker: string; italic: string; body: string; meta: [string, string][];
};

export const evaDefaultCopy: EvaCopy = {
  title: "Lumo", subtitle: "开源的 AI 视频工作台", listTitle: "三种导演，一支片",
  items: [["内容导演", "脚本 · 事实 · 看点"], ["视觉导演", "分镜 · 画风 · 画面增量"], ["制作审片", "帧级检查 · 逐镜修改"]],
  cardsTitle: "从一句话到成片",
  cards: [
    { icon: "doc", title: "脚本", bullets: ["一句话起步", "事实可追溯", "中文口播"] },
    { icon: "window", title: "分镜", bullets: ["13 种画风", "169 个效果块", "逐镜可改"] },
    { icon: "cloud", title: "成片", bullets: ["统一渲染", "确定性帧", "一键导出"] },
  ],
  kicker: "LUMO · 视频工作台", italic: "视频工作台", body: "一句话、一首歌、一段录屏，都能变成能看的片子。",
  meta: [["16 : 9", "画幅"], ["13", "画风"], ["MIT", "许可"]],
};

/** 逐帧入口：等引擎 READY、seek 到该秒、等图片解码完再交回截图。 */
export async function drawEvaFrame(page: { evaluate(expression: string): Promise<unknown> }, seconds: number) {
  return page.evaluate(`(async () => { await window.READY; window.renderAt(${seconds}); await window.imgWait();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`);
}

/** 把引擎、字体和场景拼成一张自包含页面；同一 t 的画面由引擎保证是纯函数。 */
export function evaPage(template: EvaTemplateId, copy: EvaCopy = evaDefaultCopy) {
  const scenes = template === "t13" ? t13Scenes(copy) : t21Scenes(copy);
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>${fontFaces}
  html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: #000; }
  ${evaCss}</style></head>
<body><div id="stage"></div>
<script>${evaEngine}</script>
<script>${evaKit}</script>
<script>${evaTemplates}</script>
<script>${scenes}</script>
<script>EV.start();</script>
</body></html>`;
}
