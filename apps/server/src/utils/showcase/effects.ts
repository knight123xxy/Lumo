// 动效目录：一条统一管线（HTML → 透明 VP9 WebM），新增效果只需注册一个定义。
// 参数契约统一为 { kicker, name }：kicker 是小号标签，name 是主文案。
import { lowerThirdHtml, lowerThirdEffectIds, type LowerThirdEffectId } from "./lowerThird";

export type EffectParams = { kicker: string; name: string };
export type EffectDefinition = {
  id: string;
  name: string;
  category: "标题条" | "引述" | "数据" | "字幕";
  summary: string;
  seconds: number;
  width: number;
  height: number;
  html: (params: EffectParams) => string;
};

const W = 1920;
const H = 1080;
const FONT = '-apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

// 调用方文案只作为 textContent 写入；转义 '<' 同时保护内联脚本边界。
const textPair = (params: EffectParams) => JSON.stringify([params.kicker, params.name]).replace(/</g, "\\u003c");

const shell = (style: string, body: string, script: string, width = W, height = H) => `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}html,body{margin:0;background:transparent;overflow:hidden}
#stage{position:relative;width:${width}px;height:${height}px;font-family:${FONT}}
${style}
</style></head><body>${body}<script>${script}</script></body></html>`;

function quoteCard({ kicker, name }: EffectParams) {
  const style = `
#quote{position:absolute;left:150px;top:50%;transform:translateY(-50%);max-width:calc(100% - 300px);display:flex;gap:34px;align-items:flex-start}
#bar{width:8px;align-self:stretch;background:#d97757;transform-origin:top;border-radius:4px}
#text{color:#fff;font-size:52px;line-height:1.4;font-weight:600;letter-spacing:-.01em;text-shadow:0 4px 26px rgba(0,0,0,.55)}
#from{margin-top:22px;color:#d9d3c8;font-size:26px;letter-spacing:.16em;text-transform:uppercase}`;
  const body = `<div id="stage"><div id="quote"><div id="bar"></div><div><div id="text" dir="auto"></div><div id="from" dir="auto"></div></div></div></div>`;
  const script = `
const bar=document.getElementById('bar'),text=document.getElementById('text'),from=document.getElementById('from');
[from.textContent,text.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const grow=ease(clamp(t/0.5));
  bar.style.transform='scaleY('+grow+')';
  const enter=ease(clamp((t-0.18)/0.62));
  text.style.opacity=String(enter); text.style.transform='translateY('+((1-enter)*26).toFixed(1)+'px)';
  from.style.opacity=String(ease(clamp((t-0.5)/0.6)));
  const out=clamp((t-4.6)/0.6);
  document.getElementById('stage').style.opacity=String(1-out);
};`;
  return shell(style, body, script);
}

function statPop({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);text-align:center}
#label{color:#c9c3b8;font-size:30px;letter-spacing:.28em;text-transform:uppercase}
#value{margin-top:14px;color:#fff;font-size:230px;line-height:1;font-weight:900;letter-spacing:-.03em;font-variant-numeric:tabular-nums;text-shadow:0 10px 50px rgba(0,0,0,.6)}
#rule{width:0;height:6px;margin:26px auto 0;background:#d97757;border-radius:4px}`;
  const body = `<div id="stage"><div id="wrap"><div id="label" dir="auto"></div><div id="value" dir="auto"></div><div id="rule"></div></div></div>`;
  const script = `
const label=document.getElementById('label'),value=document.getElementById('value'),rule=document.getElementById('rule');
[label.textContent,value.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const backOut=(p,o)=>1+(o+1)*Math.pow(p-1,3)+o*Math.pow(p-1,2);
window.renderFrame=t=>{
  const pop=backOut(clamp(t/0.55),1.6);
  value.style.transform='scale('+pop.toFixed(3)+')';
  value.style.opacity=String(clamp(t/0.28));
  label.style.opacity=String(clamp((t-0.2)/0.4));
  rule.style.width=(clamp((t-0.5)/0.5)*320).toFixed(1)+'px';
  const out=clamp((t-3.9)/0.5);
  document.getElementById('stage').style.opacity=String(1-out);
};`;
  return shell(style, body, script);
}

function captionBand({ kicker, name }: EffectParams) {
  const style = `
#band{position:absolute;left:0;right:0;bottom:96px;display:flex;justify-content:center}
#inner{max-width:calc(100% - 240px);padding:20px 40px;background:rgba(12,12,12,.82);border-left:8px solid #46e5b7;border-radius:6px}
#kicker{color:#46e5b7;font-size:24px;letter-spacing:.2em;text-transform:uppercase;margin-bottom:8px}
#name{color:#fff;font-size:44px;font-weight:700;line-height:1.3}`;
  const body = `<div id="stage"><div id="band"><div id="inner"><div id="kicker" dir="auto"></div><div id="name" dir="auto"></div></div></div></div>`;
  const script = `
const inner=document.getElementById('inner'),kicker=document.getElementById('kicker'),name=document.getElementById('name');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const enter=ease(clamp(t/0.32));
  inner.style.opacity=String(enter);
  inner.style.transform='translateY('+((1-enter)*34).toFixed(1)+'px)';
  const out=clamp((t-3.55)/0.45);
  document.getElementById('stage').style.opacity=String(1-out);
};`;
  return shell(style, body, script);
}


// ---------- 第二批：素材库首批上架条目 ----------
// 统一契约仍是 { kicker, name }：kicker 为小号标签，name 为主文案。全部为纯 CSS/JS 动画，无外部依赖。

function splitTitle({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:120px;right:120px;top:50%;transform:translateY(-50%)}
#line{display:flex;flex-wrap:wrap;gap:0 18px}
.word{color:#fff;font-size:96px;line-height:1.12;font-weight:800;letter-spacing:-.02em;opacity:0;transform:translateY(40px);text-shadow:0 12px 44px rgba(0,0,0,.6)}
#tag{margin-top:26px;color:#8f8a80;font-size:26px;letter-spacing:.34em;text-transform:uppercase}`;
  const body = `<div id="stage"><div id="wrap"><div id="line"></div><div id="tag" dir="auto"></div></div></div>`;
  const script = `
const line=document.getElementById('line'),tag=document.getElementById('tag');
[tag.textContent,window.__name]=${textPair({ kicker, name })};
const words=String(window.__name).split(/\s+/).filter(Boolean);
for(const w of words){const el=document.createElement('span');el.className='word';el.textContent=w;line.appendChild(el);}
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const nodes=[...line.children];
  nodes.forEach((el,i)=>{
    const enter=ease(clamp((t-i*0.12)/0.5));
    el.style.opacity=String(enter);
    el.style.transform='translateY('+((1-enter)*40).toFixed(1)+'px)';
  });
  tag.style.opacity=String(ease(clamp((t-nodes.length*0.12)/0.5)));
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.6)/0.5));
};`;
  return shell(style, body, script);
}

function lineWipe({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);text-align:center}
#kicker{color:#ffd166;font-size:28px;letter-spacing:.3em;text-transform:uppercase}
#name{margin-top:18px;color:#fff;font-size:110px;font-weight:900;letter-spacing:-.03em}
#bar{margin:26px auto 0;width:0;height:8px;background:linear-gradient(90deg,#ffd166,#ff8a5b);border-radius:4px}`;
  const body = `<div id="stage"><div id="wrap"><div id="kicker" dir="auto"></div><div id="name" dir="auto"></div><div id="bar"></div></div></div>`;
  const script = `
const kicker=document.getElementById('kicker'),name=document.getElementById('name'),bar=document.getElementById('bar');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,4);
window.renderFrame=t=>{
  const wipe=ease(clamp(t/0.6));
  name.style.clipPath='inset(0 '+(100-wipe*100).toFixed(1)+'% 0 0)';
  kicker.style.opacity=String(clamp((t-0.25)/0.4));
  bar.style.width=(ease(clamp((t-0.55)/0.55))*520).toFixed(1)+'px';
  document.getElementById('stage').style.opacity=String(1-clamp((t-3.9)/0.5));
};`;
  return shell(style, body, script);
}

function chapterMark({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:140px;bottom:150px;display:flex;align-items:flex-end;gap:26px}
#num{color:#d97757;font-size:120px;line-height:.86;font-weight:900;font-variant-numeric:tabular-nums}
#box{border-left:6px solid rgba(255,255,255,.22);padding-left:26px}
#kicker{color:#c9c3b8;font-size:24px;letter-spacing:.28em;text-transform:uppercase}
#name{margin-top:10px;color:#fff;font-size:60px;font-weight:700}`;
  const body = `<div id="stage"><div id="wrap"><div id="num" dir="auto"></div><div id="box"><div id="kicker" dir="auto"></div><div id="name" dir="auto"></div></div></div></div>`;
  const script = `
const num=document.getElementById('num'),kicker=document.getElementById('kicker'),name=document.getElementById('name');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const n=Math.round(ease(clamp(t/0.7))*Number(kicker.textContent.replace(/[^0-9]/g,'')||1));
  num.textContent=kicker.textContent.replace(/[0-9]+/,String(n).padStart(2,'0'));
  const enter=ease(clamp((t-0.15)/0.55));
  document.getElementById('box').style.opacity=String(enter);
  document.getElementById('box').style.transform='translateX('+((1-enter)*-24).toFixed(1)+'px)';
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.2)/0.5));
};`;
  return shell(style, body, script);
}

function countUp({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:0;right:0;top:44%;transform:translateY(-50%);text-align:center}
#value{color:#fff;font-size:250px;line-height:1;font-weight:900;letter-spacing:-.04em;font-variant-numeric:tabular-nums}
#label{margin-top:10px;color:#9be7c4;font-size:34px;letter-spacing:.2em;text-transform:uppercase}
#note{margin-top:24px;color:#8f8a80;font-size:24px}`;
  const body = `<div id="stage"><div id="wrap"><div id="value" dir="auto"></div><div id="label" dir="auto"></div><div id="note" dir="auto"></div></div></div>`;
  const script = `
const value=document.getElementById('value'),label=document.getElementById('label'),note=document.getElementById('note');
[label.textContent,window.__raw]=${textPair({ kicker, name })};
const target=Number(String(window.__raw).replace(/[^0-9.]/g,''))||0;
note.textContent=String(window.__raw);
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const p=ease(clamp(t/1.1));
  value.textContent=String(Math.round(target*p));
  value.style.opacity=String(clamp(t/0.2));
  label.style.opacity=String(clamp((t-0.2)/0.4));
  note.style.opacity=String(clamp((t-0.6)/0.5));
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.0)/0.5));
};`;
  return shell(style, body, script);
}

function ticker({ kicker, name }: EffectParams) {
  const items = (kicker + " · " + name).replace(/\s+/g, " ");
  const style = `
#bar{position:absolute;left:0;right:0;bottom:110px;overflow:hidden;background:rgba(10,10,10,.86);border-top:1px solid rgba(255,255,255,.12);border-bottom:1px solid rgba(255,255,255,.12)}
#track{display:flex;gap:60px;white-space:nowrap;padding:16px 0;will-change:transform}
#track span{color:#e9e4da;font-size:30px;letter-spacing:.06em}`;
  const body = `<div id="stage"><div id="bar"><div id="track"></div></div></div>`;
  const script = `
const track=document.getElementById('track');
const text=${JSON.stringify(items)};
for(let i=0;i<8;i++){const el=document.createElement('span');el.textContent=text;track.appendChild(el);}
const clamp=(v)=>Math.max(0,Math.min(1,v));
window.renderFrame=t=>{
  document.getElementById('bar').style.opacity=String(clamp(t/0.3));
  track.style.transform='translateX('+(-t*180).toFixed(1)+'px)';
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.2)/0.5));
};`;
  return shell(style, body, script);
}

function cornerFrame({ kicker, name }: EffectParams) {
  const style = `
#frame{position:absolute;inset:64px;border:2px solid rgba(255,255,255,.2);border-radius:10px}
#frame:before,#frame:after{content:"";position:absolute;width:70px;height:70px;border:4px solid #7aa2ff}
#frame:before{left:-2px;top:-2px;border-right:0;border-bottom:0;border-radius:10px 0 0 0}
#frame:after{right:-2px;bottom:-2px;border-left:0;border-top:0;border-radius:0 0 10px 0}
#wrap{position:absolute;left:120px;bottom:130px}
#kicker{color:#7aa2ff;font-size:24px;letter-spacing:.3em;text-transform:uppercase}
#name{margin-top:12px;color:#fff;font-size:70px;font-weight:800}`;
  const body = `<div id="stage"><div id="frame"></div><div id="wrap"><div id="kicker" dir="auto"></div><div id="name" dir="auto"></div></div></div>`;
  const script = `
const frame=document.getElementById('frame'),kicker=document.getElementById('kicker'),name=document.getElementById('name');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const enter=ease(clamp(t/0.6));
  frame.style.opacity=String(enter*0.9);
  frame.style.transform='scale('+(0.94+enter*0.06).toFixed(3)+')';
  kicker.style.opacity=String(clamp((t-0.3)/0.4));
  name.style.opacity=String(clamp((t-0.45)/0.5));
  name.style.transform='translateY('+((1-clamp((t-0.45)/0.5))*22).toFixed(1)+'px)';
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.4)/0.5));
};`;
  return shell(style, body, script);
}

function quoteBox({ kicker, name }: EffectParams) {
  const style = `
#card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(1180px,calc(100% - 260px));padding:64px 72px;background:rgba(14,14,16,.9);border:1px solid rgba(255,255,255,.14);border-radius:18px;box-shadow:0 40px 120px rgba(0,0,0,.6)}
#mark{color:#d97757;font-size:130px;line-height:.6;font-weight:900}
#text{margin-top:18px;color:#f4f1ea;font-size:56px;line-height:1.38;font-weight:600}
#from{margin-top:28px;color:#9a938a;font-size:26px;letter-spacing:.22em;text-transform:uppercase}`;
  const body = `<div id="stage"><div id="card"><div id="mark">“</div><div id="text" dir="auto"></div><div id="from" dir="auto"></div></div></div>`;
  const script = `
const card=document.getElementById('card'),text=document.getElementById('text'),from=document.getElementById('from');
[from.textContent,text.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const enter=ease(clamp(t/0.55));
  card.style.opacity=String(enter);
  card.style.transform='translate(-50%,-50%) scale('+(0.95+enter*0.05).toFixed(3)+')';
  text.style.opacity=String(clamp((t-0.2)/0.5));
  from.style.opacity=String(clamp((t-0.5)/0.5));
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.6)/0.5));
};`;
  return shell(style, body, script);
}

function progressRule({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:130px;right:130px;top:50%;transform:translateY(-50%)}
#kicker{color:#9be7c4;font-size:26px;letter-spacing:.3em;text-transform:uppercase}
#name{margin-top:16px;color:#fff;font-size:84px;font-weight:800;letter-spacing:-.02em}
#track{margin-top:34px;height:10px;background:rgba(255,255,255,.14);border-radius:6px;overflow:hidden}
#fill{width:0;height:100%;background:linear-gradient(90deg,#9be7c4,#4fd1c5)}
#pct{margin-top:14px;color:#9be7c4;font-size:26px;font-variant-numeric:tabular-nums}`;
  const body = `<div id="stage"><div id="wrap"><div id="kicker" dir="auto"></div><div id="name" dir="auto"></div><div id="track"><div id="fill"></div></div><div id="pct"></div></div></div>`;
  const script = `
const kicker=document.getElementById('kicker'),name=document.getElementById('name'),fill=document.getElementById('fill'),pct=document.getElementById('pct');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const p=ease(clamp((t-0.5)/2.2));
  fill.style.width=(p*100).toFixed(1)+'%';
  pct.textContent=Math.round(p*100)+'%';
  kicker.style.opacity=String(clamp(t/0.4));
  name.style.opacity=String(clamp((t-0.15)/0.5));
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.4)/0.5));
};`;
  return shell(style, body, script);
}

function threeFacts({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:120px;top:150px}
#kicker{color:#c9c3b8;font-size:26px;letter-spacing:.3em;text-transform:uppercase}
#name{margin-top:14px;color:#fff;font-size:64px;font-weight:800}
#facts{margin-top:44px;display:flex;gap:26px}
.fact{flex:1;padding:26px 28px;background:rgba(18,18,20,.86);border:1px solid rgba(255,255,255,.12);border-radius:14px;opacity:0;transform:translateY(26px)}
.fact b{display:block;color:#ffd166;font-size:62px;line-height:1;font-variant-numeric:tabular-nums}
.fact span{display:block;margin-top:12px;color:#cfc8bd;font-size:26px;line-height:1.35}`;
  const body = `<div id="stage"><div id="wrap"><div id="kicker" dir="auto"></div><div id="name" dir="auto"></div><div id="facts"></div></div></div>`;
  const script = `
const kicker=document.getElementById('kicker'),name=document.getElementById('name'),facts=document.getElementById('facts');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const parts=String(window.__parts||name.textContent).split(/[|;、]/).filter(Boolean).slice(0,3);
for(const part of parts){const cell=document.createElement('div');cell.className='fact';const b=document.createElement('b');const s=document.createElement('span');const [head,...rest]=part.split(/[:：]/);b.textContent=head.trim();s.textContent=(rest.join(':')||head).trim();cell.appendChild(b);cell.appendChild(s);facts.appendChild(cell);}
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  [...facts.children].forEach((cell,i)=>{
    const enter=ease(clamp((t-0.3-i*0.22)/0.5));
    cell.style.opacity=String(enter);
    cell.style.transform='translateY('+((1-enter)*26).toFixed(1)+'px)';
  });
  kicker.style.opacity=String(clamp(t/0.4));
  name.style.opacity=String(clamp((t-0.1)/0.5));
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.6)/0.5));
};`;
  return shell(style, body, script);
}

function flashCut({ kicker, name }: EffectParams) {
  const style = `
#wrap{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);text-align:center}
#name{color:#0e0e10;font-size:120px;font-weight:900;letter-spacing:-.03em;display:inline-block;padding:0 26px;background:#ffd166}
#kicker{margin-top:22px;color:#fff;font-size:28px;letter-spacing:.32em;text-transform:uppercase}
#flash{position:absolute;inset:0;background:#fff;opacity:0}`;
  const body = `<div id="stage"><div id="wrap"><div id="name" dir="auto"></div><div id="kicker" dir="auto"></div></div><div id="flash"></div></div>`;
  const script = `
const name=document.getElementById('name'),kicker=document.getElementById('kicker'),flash=document.getElementById('flash');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
window.renderFrame=t=>{
  const strike=clamp(t/0.12);
  name.style.transform='scale('+(1+(1-strike)*0.3).toFixed(3)+')';
  name.style.opacity=String(strike);
  kicker.style.opacity=String(clamp((t-0.18)/0.3));
  flash.style.opacity=String(t<0.1?0.9*(1-t/0.1):0);
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.0)/0.4));
};`;
  return shell(style, body, script);
}

function glassCard({ kicker, name }: EffectParams) {
  const style = `
#card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(1020px,calc(100% - 240px));padding:56px 64px;border-radius:26px;
background:linear-gradient(135deg,rgba(255,255,255,.16),rgba(255,255,255,.04));backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,.28);
box-shadow:0 40px 120px rgba(0,0,0,.55)}
#kicker{color:#dfe8ff;font-size:24px;letter-spacing:.3em;text-transform:uppercase}
#name{margin-top:16px;color:#fff;font-size:64px;font-weight:800;line-height:1.25}`;
  const body = `<div id="stage"><div id="card"><div id="kicker" dir="auto"></div><div id="name" dir="auto"></div></div></div>`;
  const script = `
const card=document.getElementById('card'),kicker=document.getElementById('kicker'),name=document.getElementById('name');
[kicker.textContent,name.textContent]=${textPair({ kicker, name })};
const clamp=(v)=>Math.max(0,Math.min(1,v));
const ease=(p)=>1-Math.pow(1-p,3);
window.renderFrame=t=>{
  const enter=ease(clamp(t/0.7));
  card.style.opacity=String(enter);
  card.style.transform='translate(-50%,-50%) translateY('+((1-enter)*30).toFixed(1)+'px) scale('+(0.96+enter*0.04).toFixed(3)+')';
  kicker.style.opacity=String(clamp((t-0.25)/0.4));
  name.style.opacity=String(clamp((t-0.4)/0.5));
  document.getElementById('stage').style.opacity=String(1-clamp((t-4.4)/0.5));
};`;
  return shell(style, body, script);
}

export const effects: EffectDefinition[] = [
  {
    id: "lt-kicker-name", name: "线条标题条", category: "标题条",
    summary: "左侧栏目 + 大标题 + 伸展底线，4.8 秒。",
    seconds: 4.8, width: W, height: H,
    html: params => lowerThirdHtml(params, "lt-kicker-name"),
  },
  {
    id: "lt-bold-block", name: "色块标题条", category: "标题条",
    summary: "深色色块反白标题，栏目换黄色，4.8 秒。",
    seconds: 4.8, width: W, height: H,
    html: params => lowerThirdHtml(params, "lt-bold-block"),
  },
  {
    id: "quote-card", name: "引述卡", category: "引述",
    summary: "左侧竖线 + 引文 + 出处，适合观点与访谈摘录，5.2 秒。",
    seconds: 5.2, width: W, height: H, html: quoteCard,
  },
  {
    id: "stat-pop", name: "数字卡", category: "数据",
    summary: "大数字弹出 + 指标名 + 展开横线，适合关键数据，4.4 秒。",
    seconds: 4.4, width: W, height: H, html: statPop,
  },
  {
    id: "caption-band", name: "字幕带", category: "字幕",
    summary: "底部半透明字幕带，带栏目小标，4.0 秒。",
    seconds: 4.0, width: W, height: H, html: captionBand,
  },
  {
    id: "split-title", name: "逐词上浮标题", category: "标题条",
    summary: "标题按词分开依次上浮，配上方小标签，5.2 秒。",
    seconds: 5.2, width: W, height: H, html: splitTitle,
  },
  {
    id: "line-wipe", name: "擦除大标题", category: "标题条",
    summary: "大标题从左向右擦出，底部展开金色横线，4.4 秒。",
    seconds: 4.4, width: W, height: H, html: lineWipe,
  },
  {
    id: "chapter-mark", name: "章节标记", category: "标题条",
    summary: "左下角章节编号滚动 + 竖线标题，适合分段，4.7 秒。",
    seconds: 4.7, width: W, height: H, html: chapterMark,
  },
  {
    id: "count-up", name: "数字滚动", category: "数据",
    summary: "数字从零滚动到目标值，配指标名与原文，4.5 秒。",
    seconds: 4.5, width: W, height: H, html: countUp,
  },
  {
    id: "three-facts", name: "三项要点", category: "数据",
    summary: "最多三张要点卡依次升起，标题在上方，5.1 秒。",
    seconds: 5.1, width: W, height: H, html: threeFacts,
  },
  {
    id: "progress-rule", name: "进度条", category: "数据",
    summary: "进度条从零推进并显示百分比，4.9 秒。",
    seconds: 4.9, width: W, height: H, html: progressRule,
  },
  {
    id: "quote-box", name: "引述卡片", category: "引述",
    summary: "居中卡片内的大号引文与出处，5.1 秒。",
    seconds: 5.1, width: W, height: H, html: quoteBox,
  },
  {
    id: "glass-card", name: "玻璃卡片", category: "引述",
    summary: "半透明玻璃卡片承载标题与标签，4.9 秒。",
    seconds: 4.9, width: W, height: H, html: glassCard,
  },
  {
    id: "corner-frame", name: "取景框标签", category: "标题条",
    summary: "四角取景框 + 左下标签与标题，适合产品录屏，4.9 秒。",
    seconds: 4.9, width: W, height: H, html: cornerFrame,
  },
  {
    id: "flash-cut", name: "闪白强调", category: "标题条",
    summary: "闪白后色块标题砸入，适合节奏点，4.4 秒。",
    seconds: 4.4, width: W, height: H, html: flashCut,
  },
  {
    id: "ticker", name: "滚动字幕条", category: "字幕",
    summary: "底部循环滚动文字条，适合补充信息，4.7 秒。",
    seconds: 4.7, width: W, height: H, html: ticker,
  },
];

export const effectIds = effects.map(effect => effect.id) as [string, ...string[]];
export function findEffect(id: string) {
  return effects.find(effect => effect.id === id);
}
// 兼容旧调用：lowerThird 的 id 仍然指向同一套实现。
export const legacyLowerThirdIds = lowerThirdEffectIds satisfies readonly LowerThirdEffectId[];
