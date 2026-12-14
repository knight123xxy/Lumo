#!/usr/bin/env bun
// ACT(task-91 F)：为 99 个 lemo 风格批量生成封面 webp。
// 做法：读已安装风格包 style.json → 抽令牌 → 骨架工程 → core/render/still.mjs 渲一张静帧（t=1.0s）
//       → ffmpeg 转 640×360 webp；串行（默认 1 并发），失败记录后跳过；needsImage 风格用色块+名称占位。
import { mkdir, readFile, writeFile, readdir, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectDir = resolve(here, "../../..");
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) if (process.argv[i]?.startsWith("--")) args.set(process.argv[i], process.argv[i + 1]);
const dataDir = process.env.LUMO_DATA_DIR ?? join(process.env.HOME ?? "", "Library/Application Support/lumo/data");
const engine = resolve(args.get("--engine") ?? join(dataDir, "resources/lemo-engine@2.0.0/payload"));
const stylesRoot = resolve(args.get("--styles") ?? join(dataDir, "resources/lemo-styles@2.0.0/payload"));
const subdir = args.get("--subdir") ?? "lemo";
const outDir = resolve(args.get("--out") ?? join(projectDir, "packages/lemo-engine/dist/stylePreviews", subdir));
const width = Number(args.get("--width") ?? 1280);
const height = Number(args.get("--height") ?? 720);
const concurrency = Math.max(1, Math.min(2, Number(args.get("--concurrency") ?? 1)));
const only = args.get("--only")?.split(",").map(item => item.trim()).filter(Boolean);
const stamp = Date.now();
const workRoot = join(engine, "tmp/previews-" + stamp);

const { extractStyleSpec, buildSkeletonProject } = await import(resolve(projectDir, "apps/server/src/utils/resources/styleSpec.ts"));
// 前置：渲染需要系统 node 与 ffmpeg（脚本本身跑在 bun 里）
const nodeBinary = Bun.which("node") ?? [process.env.LUMO_NODE, "/usr/local/bin/node", "/opt/homebrew/bin/node", "/Users/jomukisakai/.nvm/versions/node/v22.22.1/bin/node"].filter(Boolean).find(path => existsSync(path));
if (!nodeBinary) throw new Error("需要 Node.js ≥20（渲染器实际运行在 node 上）。请安装 Node 后重试。");
const ffmpeg = Bun.which("ffmpeg");
if (!ffmpeg) throw new Error("需要 ffmpeg（渲染辅助/占位图用）。请安装 ffmpeg 后重试。");
// webp 编码优先 cwebp（质量最好）→ macOS sips → ffmpeg libwebp（很多 ffmpeg 构建不带该编码器）
const cwebp = Bun.which("cwebp");
const sips = Bun.which("sips");
async function toWebp(source, target) {
  if (cwebp) {
    const result = await run([cwebp, "-quiet", "-q", "82", source, "-o", target]);
    if (result.code === 0 && existsSync(target)) return true;
  }
  if (sips) {
    const result = await run([sips, "-s", "format", "webp", source, "--out", target]);
    if (result.code === 0 && existsSync(target)) return true;
  }
  const result = await run([ffmpeg, "-v", "error", "-y", "-i", source, "-c:v", "libwebp", "-quality", "82", target]);
  return result.code === 0 && existsSync(target);
}

async function run(command, options = {}) {
  const child = Bun.spawn(command, { stdout: "pipe", stderr: "pipe", ...options });
  const [code, err] = await Promise.all([child.exited, new Response(child.stderr).text().catch(() => "")]);
  return { code, stderr: err };
}
async function sha256(path) { const hash = createHash("sha256"); hash.update(await readFile(path)); return hash.digest("hex"); }

function fontPath() {
  for (const candidate of ["/System/Library/Fonts/Helvetica.ttc", "/System/Library/Fonts/PingFang.ttc", "C:/Windows/Fonts/arial.ttf"]) if (existsSync(candidate)) return candidate;
  return undefined;
}
function hslToHex(h, saturation, lightness) {
  const s = saturation / 100, l = lightness / 100;
  const k = n => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map(value => Math.round(value * 255).toString(16).padStart(2, "0")).join("");
}
async function placeholder(slug, _name, target) {
  let hash = 0; for (const char of slug) hash = (hash * 31 + char.codePointAt(0)) % 360;
  // 本机 ffmpeg 无 drawtext（无 freetype），这里只产出「色块」；名称由前端用 previews.json 的 name 叠加。
  const color = hslToHex(hash, 45, 22);
  const png = `${target}.png`;
  const plain = await run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=0x${color}:s=${width}x${height}`, "-frames:v", "1", png]);
  if (plain.code !== 0 || !existsSync(png)) return false;
  const ok = await toWebp(png, target);
  await rm(png, { force: true }).catch(() => undefined);
  return ok;
}

async function renderOne(style) {
  const slug = style.slug;
  const started = Date.now();
  const target = join(outDir, `${slug}.webp`);
  const styleDir = join(stylesRoot, "styles", slug);
  const meta = JSON.parse(await readFile(join(styleDir, "style.json"), "utf8").catch(() => "{}"));
  const needsImage = Array.isArray(meta.needs) && meta.needs.includes("image-generation");
  if (needsImage) {
    const ok = await placeholder(slug, String(meta.cn || meta.en || slug), target);
    if (!ok) throw new Error("占位图生成失败");
    return { slug, previewKind: "placeholder", bytes: (await stat(target)).size, ms: Date.now() - started };
  }
  const spec = await extractStyleSpec(slug);
  if (!spec) return { slug, previewKind: "skip", reason: "无法提取风格令牌" };
  const project = join(workRoot, slug);
  await mkdir(project, { recursive: true });
  const skeleton = buildSkeletonProject(spec, String(meta.cn || spec.name || slug), "16:9", 3);
  await writeFile(join(project, "index.html"), skeleton.html);
  await writeFile(join(project, "main.js"), skeleton.main);
  const stillsDir = join(project, "stills");
  const env = {
    ...process.env,
    HOME: join(engine, "../cache/home"),
    PLAYWRIGHT_BROWSERS_PATH: join(engine, "../cache/playwright"),
    TMPDIR: join(engine, "../cache/tmp"),
    PATH: `${dirname(nodeBinary)}:${process.env.PATH ?? ""}`,
  };
  await mkdir(env.TMPDIR, { recursive: true });
  const render = await run([nodeBinary, "core/render/still.mjs", project, "1.0", "--size", `${width}x${height}`, "--out", stillsDir], { cwd: engine, env });
  if (render.code !== 0) throw new Error(`渲染失败：${render.stderr.slice(0, 200)}`);
  // still.mjs 的 --out 是目录，文件名由时间点生成；取唯一产出的 jpg
  const produced = (await readdir(stillsDir).catch(() => [])).filter(name => /\.jpe?g$/i.test(name));
  if (!produced.length) throw new Error("渲染没有产出静帧 jpg");
  const frame = join(stillsDir, produced[0]);
  if (!(await toWebp(frame, target))) throw new Error("webp 转换失败（cwebp/sips/ffmpeg 均不可用）");
  const info = { slug, previewKind: "render", bytes: (await stat(target)).size, ms: Date.now() - started, sha256: await sha256(target) };
  await rm(project, { recursive: true, force: true }).catch(() => undefined);
  return info;
}

await mkdir(outDir, { recursive: true });
await mkdir(workRoot, { recursive: true });
const slugs = (await readdir(join(stylesRoot, "styles"), { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && !entry.name.startsWith("_"))
  .map(entry => entry.name)
  .filter(slug => !only || only.includes(slug))
  .sort();
console.log(`[previews] 目标 ${slugs.length} 个风格（并发 ${concurrency}）→ ${outDir}`);
const results = [];
const failures = [];
let index = 0;
async function worker(workerId) {
  while (index < slugs.length) {
    const slug = slugs[index++];
    const started = Date.now();
    try {
      const info = await renderOne({ slug });
      results.push(info);
      console.log(`[previews] ${results.length}/${slugs.length} ✓ ${slug} ${Math.round((Date.now() - started) / 100) / 10}s${info.previewKind === "placeholder" ? "（占位）" : ""}`);
    } catch (error) {
      failures.push({ slug, error: error instanceof Error ? error.message : String(error) });
      console.warn(`[previews] ✗ ${slug}：${error instanceof Error ? error.message.slice(0, 160) : error}`);
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, (_, id) => worker(id)));
await rm(workRoot, { recursive: true, force: true }).catch(() => undefined);
const manifest = {
  version: 1, generatedAt: new Date().toISOString(), width, height,
  engine: engine.split("/resources/").at(-1)?.split("/")[0] ?? "lemo-engine",
  count: results.length, totalBytes: results.reduce((sum, item) => sum + (item.bytes ?? 0), 0),
  items: results.sort((a, b) => a.slug.localeCompare(b.slug)), failures,
};
await writeFile(join(outDir, "previews.json"), JSON.stringify(manifest, null, 2));
console.log(`[previews] 完成：${results.length} 张，失败 ${failures.length} 个，总计 ${(manifest.totalBytes / 1024 / 1024).toFixed(2)}MB → ${outDir}`);
