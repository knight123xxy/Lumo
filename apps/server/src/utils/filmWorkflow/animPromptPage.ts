import { readFile, readdir, stat } from "@lumo/file";
import { join, resolve } from "node:path";
import conf from "@/utils/conf";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { withChrome } from "@/utils/showcase/chrome";

/**
 * code-animation-prompts 适配器：把上游「S.ID(ctx,w,h,t,state)」片段接到我们的 window.renderAt(ms)。
 * 上游 t 单位是秒、且要求同一 t 每次画得一样；这里只做桥接，不改进它的实现。
 */
const codeSeriesFolder = "A-G_代码样片";
const libFile = "_公共函数.js";
const shimFile = "_shim.js";

function promptRoot() {
  const raw = (conf.get("settings", {}) as Record<string, unknown>).animPromptRoot;
  const configured = typeof raw === "string" ? raw.trim() : "";
  return configured || resolve(process.cwd(), "assets/code-animation/prompts");
}

function assetRoot(root: string) {
  // 素材根下同时放了 prompts 与 _shim.js；给定 prompts 目录时回退一层。
  return root.endsWith("/prompts") ? resolve(root, "..") : root;
}

function scriptSafe(code: string) {
  // ACT: 上游注释里出现过 `</script>` 字面量，直接内联会提前截断脚本块。
  return code.replace(/<\/script/gi, "<\\/script");
}

function codeBlocks(text: string) {
  return [...text.matchAll(/```(?:js|javascript)\n([\s\S]*?)```/g)].map(match => match[1]).join("\n");
}

export const animPromptPageInput = {
  id: (value: string) => value.trim().toUpperCase(),
};

/** 读取一条素材的页面构成：公共函数、shim、该条实现代码。 */
export async function readAnimPromptSource(id: string, options: { root?: string } = {}) {
  const root = options.root ?? promptRoot();
  const seriesDir = join(root, codeSeriesFolder);
  const info = await stat(seriesDir).catch(() => null);
  if (!info?.isDirectory()) throw Object.assign(new Error("动画规格素材目录不存在，请在设置里填写 animPromptRoot"), { status: 409 });
  const target = (await readdir(seriesDir)).find(file => file.startsWith(`${id}_`) && file.endsWith(".md"));
  if (!target) throw Object.assign(new Error(`没有编号为 ${id} 的动画规格`), { status: 404 });
  const lib = await readFile(join(seriesDir, libFile), "utf8").catch(() => "");
  if (!lib) throw Object.assign(new Error("缺少上游公共函数文件 _公共函数.js"), { status: 409 });
  const shim = await readFile(join(assetRoot(root), shimFile), "utf8").catch(() => "");
  const code = codeBlocks(await readFile(join(seriesDir, target), "utf8"));
  if (!code) throw Object.assign(new Error(`编号 ${id} 没有可运行实现，只有风格描述`), { status: 422 });
  return { id, file: target, lib, shim: shim.replace(/export \{[^}]*\};?/g, ""), code };
}

/** 生成可渲染页面：暴露 window.renderAt(ms)，内部把毫秒换算成上游要求的秒。 */
export async function buildAnimPromptMarkup(id: string, options: { root?: string; width: number; height: number } ) {
  const source = await readAnimPromptSource(id, options);
  const { width, height } = options;
  return `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;background:#000}canvas{display:block}</style></head><body>
<canvas id="c" width="${width}" height="${height}"></canvas>
<script>${scriptSafe(source.lib)}</script><script>${scriptSafe(source.shim)}</script><script>${scriptSafe(source.code)}</script>
<script>
const canvas=document.getElementById('c'),ctx=canvas.getContext('2d'),state={};
window.renderAt=(ms)=>{ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
window.S.${source.id}(ctx,canvas.width,canvas.height,ms/1000,state);return true;};
window.__ready=true;
window.renderAt(0);
</script></body></html>`;
}

/** 在 headless Chrome 里按毫秒取一帧，返回 PNG base64；页面渲染失败直接抛错。 */
export async function renderAnimPromptFrame(id: string, atMs: number, options: { root?: string; width?: number; height?: number; signal?: AbortSignal } = {}) {
  const width = options.width ?? 960, height = options.height ?? 540;
  const markup = await buildAnimPromptMarkup(id, { root: options.root, width, height });
  const signal = options.signal ?? new AbortController().signal;
  return withChrome({ width, height }, async page => {
    await raceWithAbortSignal(page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`), signal);
    const ready = await raceWithAbortSignal(page.evaluate("window.__ready === true"), signal);
    if (!ready) throw Object.assign(new Error("动画规格页面未就绪"), { status: 502 });
    const data = await raceWithAbortSignal(page.evaluate<string>(`(window.renderAt(${Math.max(0, Math.round(atMs))}), document.getElementById('c').toDataURL('image/png'))`), signal);
    return data;
  });
}