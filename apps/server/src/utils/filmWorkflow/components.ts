import type { SceneCue, SceneSpec, SceneTrack } from "./model";

// 第一档通用结构组件：标题卡、时间线推进、字标收尾、数值增长。
// 组件只读场景规格里的图层、关键帧与节拍标记，不在实现里写死文案。

export const componentLibrary = {
  titleCard: 1,
  timelineAdvance: 1,
  wordmarkOutro: 1,
  valueGrowth: 1,
} as const;
export type ComponentId = keyof typeof componentLibrary;

const easings: Record<string, string> = {
  linear: "linear", "ease-in": "cubic-bezier(.4,0,1,1)", "ease-out": "cubic-bezier(0,0,.2,1)",
  "ease-in-out": "cubic-bezier(.4,0,.2,1)", spring: "cubic-bezier(.34,1.56,.64,1)",
};

/** 节拍网格：按 120 BPM 的拍与半拍换算，用于 snapTo 对齐。 */
const beatMs = 500;
export function cueMs(cue: SceneCue, sceneStartMs: number) {
  const raw = sceneStartMs + cue.atMs;
  if (!cue.snapTo) return cue.atMs;
  const step = cue.snapTo === "bar" ? beatMs * 4 : cue.snapTo === "beat" ? beatMs : beatMs / 2;
  const snapped = Math.round(raw / step) * step;
  return Math.max(0, snapped - sceneStartMs);
}

/** 求某个属性在镜头内时刻的值；没有轨道时用图层静态值。 */
function valueAt(track: SceneTrack | undefined, prop: string, atMs: number, fallback: number | string) {
  const points = track?.keyframes;
  if (!points?.length) return fallback;
  const sorted = [...points].sort((a, b) => a.atMs - b.atMs);
  if (atMs <= sorted[0].atMs) return sorted[0].props[prop] ?? fallback;
  const last = sorted[sorted.length - 1];
  if (atMs >= last.atMs) return last.props[prop] ?? fallback;
  for (let index = 1; index < sorted.length; index++) {
    const to = sorted[index];
    if (atMs > to.atMs) continue;
    const from = sorted[index - 1];
    const span = to.atMs - from.atMs;
    const ratio = span <= 0 ? 1 : (atMs - from.atMs) / span;
    const start = Number(from.props[prop] ?? fallback);
    const end = Number(to.props[prop] ?? start);
    return start + (end - start) * ratio;
  }
  return fallback;
}

export function specDurationMs(spec: SceneSpec) {
  return Math.max(1, spec.endMs - spec.startMs);
}

/** 生成组件页面。所有变量来自场景规格，宿主按帧调用 window.renderAt(ms)。 */
export function buildComponentMarkup(spec: SceneSpec, options: { width: number; height: number; paper: string; ink: string; accent: string; font: string }) {
  const { width, height, paper, ink, accent, font } = options;
  const duration = specDurationMs(spec);
  const cueList = spec.cues.map(cue => ({ ...cue, atMs: cueMs(cue, spec.startMs) }));
  const layers = spec.layers.map(layer => {
    const track = spec.tracks.find(item => item.layerId === layer.id);
    const box = `left:${(layer.box.x * 100).toFixed(3)}%;top:${(layer.box.y * 100).toFixed(3)}%;width:${(layer.box.width * 100).toFixed(3)}%;height:${(layer.box.height * 100).toFixed(3)}%`;
    const text = layer.kind === "text" || layer.kind === "annotation";
    return `<div class="layer layer-${layer.kind}" data-layer="${escapeAttr(layer.id)}" style="${box};${text ? `color:${layer.kind === "annotation" ? accent : ink};` : ""}">${text ? `<span class="layerText">${escapeHtml(layer.content)}</span>` : `<div class="layerFill"></div>`}</div>`;
  }).join("");
  const reveal = cuesOf(cueList, "textIn", "textOut");
  // 先在服务端序列化并转义，避免把 .replace 作用到对象字面量上。
  const specJson = JSON.stringify({ componentId: spec.componentId, duration, cues: cueList, layers: spec.layers, tracks: spec.tracks, reveal })
    .replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:${paper};color:${ink};font-family:${font}}
.layer{position:absolute;box-sizing:border-box;display:flex;align-items:center;overflow:hidden}
.layerFill{width:100%;height:100%;background:currentColor;opacity:.12}
.layer-text .layerText,.layer-annotation .layerText{font-size:96px;line-height:1.14;font-weight:700;overflow-wrap:anywhere}
.layer-annotation .layerText{font-size:36px;font-weight:600;letter-spacing:.04em}
.layer-background .layerFill{opacity:1}
.layer-subject .layerFill{opacity:.9}
.trackLine{position:absolute;left:6%;right:6%;height:6px;background:${ink};opacity:.2}
.playhead{position:absolute;width:10px;background:${accent};top:calc(50% - 60px);height:120px}
.dot{position:absolute;width:26px;height:26px;border-radius:50%;background:${ink};top:calc(50% - 13px);opacity:.35}
.dot.on{background:${accent};opacity:1}
</style></head><body><div id="scene">${layers}<div class="trackLine" style="top:50%"></div><div class="playhead" data-playhead></div><div data-dots></div></div>
<script>
const spec=${specJson};
const easeMap=${JSON.stringify(easings)};
function valueAt(track,prop,at,fallback){
  const points=(track&&track.keyframes||[]).slice().sort((a,b)=>a.atMs-b.atMs);
  if(!points.length)return fallback;
  if(at<=points[0].atMs)return points[0].props[prop]!==undefined?points[0].props[prop]:fallback;
  const last=points[points.length-1];
  if(at>=last.atMs)return last.props[prop]!==undefined?last.props[prop]:fallback;
  for(let i=1;i<points.length;i++){
    const to=points[i];if(at>to.atMs)continue;
    const from=points[i-1];const span=to.atMs-from.atMs;const r=span<=0?1:(at-from.atMs)/span;
    const a=Number(from.props[prop]!==undefined?from.props[prop]:fallback);const b=Number(to.props[prop]!==undefined?to.props[prop]:a);
    return a+(b-a)*r;
  }
  return fallback;
}
window.renderAt=ms=>{
  const at=Math.max(0,Math.min(spec.duration-1,ms));
  for(const layer of spec.layers){
    const node=document.querySelector('[data-layer="'+layer.id+'"]');
    if(!node)continue;
    const track=spec.tracks.find(t=>t.layerId===layer.id);
    node.style.opacity=String(valueAt(track,'opacity',at,1));
    const scale=Number(valueAt(track,'scale',at,1));
    const x=Number(valueAt(track,'x',at,0));const y=Number(valueAt(track,'y',at,0));
    node.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
    const blur=Number(valueAt(track,'blur',at,0));
    node.style.filter=blur?('blur('+blur+'px)'):'none';
    const color=valueAt(track,'color',at,'');
    if(color)node.style.color=String(color);
  }
  const head=document.querySelector('[data-playhead]');
  if(head)head.style.left='calc('+(at/spec.duration*88+6)+'%)';
  const dots=document.querySelector('[data-dots]');
  if(dots){
    const cues=spec.cues.filter(c=>c.type==='beat'||c.type==='hit');
    dots.innerHTML=cues.map((c,i)=>'<div class="dot'+(at>=c.atMs?' on':'')+'" style="left:calc('+(i/Math.max(1,cues.length-1)*88+6)+'%)"></div>').join('');
  }
  for(const item of spec.reveal){
    const node=document.querySelector('[data-layer="'+item.layerId+'"]');
    if(!node)continue;
    if(at<item.inMs){node.style.visibility='hidden';}
    else if(item.outMs!==null&&at>=item.outMs){node.style.visibility='hidden';}
    else node.style.visibility='visible';
  }
};
window.renderAt(0);
</script></body></html>`;
}

function cuesOf(cues: SceneSpec["cues"], inType: string, outType: string) {
  return cues.filter(cue => cue.type === inType || cue.type === outType).map(cue => ({
    layerId: cue.label ?? "", inMs: cue.type === inType ? cue.atMs : 0,
    outMs: cue.type === outType ? cue.atMs : null,
  }));
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function escapeAttr(value: string) {
  return escapeHtml(value).replace(/\s/g, "_");
}