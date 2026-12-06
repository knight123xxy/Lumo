import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

// 把 hyperframes 归档块里「只依赖 GSAP CDN」的那批内联成可渲染页面。
// 依赖本地 lib/（shaders、three、topojson）的块需要先 vendor 依赖，不在这里处理。
const repo = resolve(import.meta.dir, "../../..");
// 归档块资产不入库，允许用环境变量指向已下载的目录。
const blocksRoot = process.env.LUMO_BLOCKS_ROOT ?? join(repo, "assets/video-blocks/registry-blocks");
const pagesPath = resolve(import.meta.dir, "../src/utils/filmWorkflow/blocks/pages.ts");
const output = resolve(import.meta.dir, "../src/utils/filmWorkflow/blocks/archive.generated.ts");

const wired = new Set([...readFileSync(pagesPath, "utf8").matchAll(/^ {2}"?([\w-]+)"?:/gm)].map(m => m[1]!));
const pages: Record<string, string> = {};
const meta: Record<string, { title: string; duration: number; tags: string[]; seek: "timeline" | "raf" }> = {};
const libs: Record<string, string> = {};

for (const name of readdirSync(blocksRoot).sort()) {
  if (wired.has(name)) continue;
  const dir = join(blocksRoot, name);
  const html = join(dir, `${name}.html`);
  if (!existsSync(html)) continue;
  let source = readFileSync(html, "utf8");
  // 只内联本地 .js 依赖（按内容去重）；引用图片/音频/模型等媒体资产的块需要单独 vendor，暂不接。
  const localRefs = [...source.matchAll(/(?:src|href)="((?:lib|assets)\/[^"]+)"/g)].map(m => m[1]!);
  if (localRefs.some(ref => !ref.endsWith(".js"))) continue;
  for (const ref of localRefs) {
    const file = join(dir, ref);
    if (!existsSync(file)) continue;
    const content = readFileSync(file, "utf8");
    const key = `${ref}#${createHash("sha256").update(content).digest("hex").slice(0, 16)}`;
    libs[key] = content;
    source = source.replace(`src="${ref}"`, `src="lumo-lib:${key}"`);
  }
  if (/https?:\/\/[^"']*\.js/.test(source)) {
    const remotes = [...source.matchAll(/https?:\/\/[^"']*\.js/g)].map(m => m[0]);
    if (remotes.some(url => !url.includes("gsap"))) continue;
  }
  const itemFile = join(dir, "registry-item.json");
  const item = existsSync(itemFile) ? JSON.parse(readFileSync(itemFile, "utf8")) : {};
  pages[name] = source;
  meta[name] = {
    title: typeof item.title === "string" ? item.title : name,
    duration: typeof item.duration === "number" && item.duration > 0 ? item.duration : 4,
    tags: Array.isArray(item.tags) ? item.tags.filter((tag: unknown) => typeof tag === "string").slice(0, 12) : [],
    // 逐帧导出要求页面把时间轴注册到 window.__timelines；没有的只能实时播放预览。
    seek: /__timelines/.test(source) ? "timeline" : "raf",
  };
}

const body = `// 由 apps/server/scripts/buildBlockArchive.ts 生成，勿手工修改。
// 收录 hyperframes 归档块中只依赖 GSAP 的 ${Object.keys(pages).length} 块；含本地 lib/ 或第三方脚本的块不在此列。
export const archiveBlockPages: Record<string, string> = ${JSON.stringify(pages)};
export const archiveBlockMeta: Record<string, { title: string; duration: number; tags: string[]; seek: "timeline" | "raf" }> = ${JSON.stringify(meta, null, 2)};
export const archiveBlockLibs: Record<string, string> = ${JSON.stringify(libs)};
`;
writeFileSync(output, body);
console.log(`已生成 ${Object.keys(pages).length} 块、${Object.keys(libs).length} 个内联依赖 → ${output}`);
