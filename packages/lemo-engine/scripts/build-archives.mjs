#!/usr/bin/env node
// ACT(task-91 M1)：从 lemo-opuscar 官方源码构建两个归档：
//   lemo-engine-<ver>.tar.zst  —— MIT 代码 + 依赖清单 + 许可（可随包/自托管）
//   lemo-styles-<ver>.tar.zst  —— 99 个 STYLE.md/DEMO.md/style.json（CC BY-NC，仅用于"用户本机获取"）
// 不包含 demo 源码/海报/文档站（体积大且非渲染必需），也不把风格文档混进 engine 归档（许可隔离）。
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { createGzip } from "node:zlib";

const VERSION = process.env.LEMO_VERSION || "2.0.0";
const SOURCE_URL = process.env.LEMO_SOURCE_URL || `https://codeload.github.com/lemomo-ai/lemo-opuscar/tar.gz/refs/tags/v${VERSION}`;
const projectDir = resolve(import.meta.dirname, "../../..");
const outDir = resolve(projectDir, "packages/lemo-engine/dist");
const work = await mkdtemp(join(tmpdir(), "lemo-archives-"));

async function sha256(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}
async function sizeOf(path) {
  return (await stat(path)).size;
}
async function download(url, dest) {
  console.info(`[lemo] 下载源码 ${url}`);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`下载失败 HTTP ${response.status}`);
  await pipeline(response.body, createWriteStream(dest));
}
async function tarExtract(tarPath, dest) {
  await mkdir(dest, { recursive: true });
  await new Promise((done, fail) => {
    const child = spawn("tar", ["-xzf", tarPath, "-C", dest, "--strip-components=1"], { stdio: "inherit" });
    child.on("exit", code => code === 0 ? done() : fail(new Error(`tar 解压失败 ${code}`)));
  });
}
async function zst(workDir, archivePath) {
  await mkdir(dirname(archivePath), { recursive: true });
  await new Promise((done, fail) => {
    const child = spawn("sh", ["-c", `tar -cf - . | zstd -19 -T0 -q -o ${JSON.stringify(archivePath)}`], { cwd: workDir, stdio: "inherit" });
    child.on("exit", code => code === 0 ? done() : fail(new Error(`zstd 打包失败 ${code}`)));
  });
}
async function copyIfExists(source, target) {
  try { await cp(source, target, { recursive: true }); return true; } catch { return false; }
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const tarball = join(work, "lemo-src.tar.gz");
if (process.env.LEMO_SOURCE_TARBALL) await cp(process.env.LEMO_SOURCE_TARBALL, tarball);
else await download(SOURCE_URL, tarball);
const source = join(work, "source");
await tarExtract(tarball, source);

// ---- engine ----
const engineDir = join(work, "engine");
await mkdir(engineDir, { recursive: true });
for (const item of ["core", "tools", "package.json", "package-lock.json", "LICENSE", "LICENSES", "REUSE.toml"]) {
  if (!(await copyIfExists(join(source, item), join(engineDir, item)))) console.warn(`[lemo] engine 缺少 ${item}（跳过）`);
}
for (const req of (await readdir(source)).filter(name => name.startsWith("requirements"))) await cp(join(source, req), join(engineDir, req));
// 用 release 版 setup 脚本名（上游 release 里就是 tools/setup.sh）
await copyIfExists(join(source, "tools/directory/library-setup.sh"), join(engineDir, "tools/setup.sh"));
await writeFile(join(engineDir, ".lumo-lemo-engine"), JSON.stringify({ version: VERSION, license: "MIT", source: SOURCE_URL }, null, 2));

// ---- styles（仅文档与元数据）----
const stylesDir = join(work, "styles");
await mkdir(stylesDir, { recursive: true });
const styleEntries = (await readdir(join(source, "styles"), { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.name.startsWith("_"));
for (const entry of styleEntries) {
  const from = join(source, "styles", entry.name);
  const to = join(stylesDir, "styles", entry.name);
  await mkdir(to, { recursive: true });
  for (const file of ["STYLE.md", "DEMO.md", "style.json"]) await copyIfExists(join(from, file), join(to, file));
}
await writeFile(join(stylesDir, ".lumo-lemo-styles"), JSON.stringify({ version: VERSION, license: "CC-BY-NC-4.0", source: SOURCE_URL, note: "运行时由用户本机获取，不随 Lumo 安装包分发" }, null, 2));

const engineArchive = join(outDir, `lemo-engine-${VERSION}.tar.zst`);
const stylesArchive = join(outDir, `lemo-styles-${VERSION}.tar.zst`);
await zst(engineDir, engineArchive);
await zst(stylesDir, stylesArchive);
const manifest = {
  version: VERSION,
  source: SOURCE_URL,
  engine: { file: basename(engineArchive), size: await sizeOf(engineArchive), sha256: await sha256(engineArchive), license: "MIT" },
  styles: { file: basename(stylesArchive), size: await sizeOf(stylesArchive), sha256: await sha256(stylesArchive), license: "CC-BY-NC-4.0" },
  counts: { styles: styleEntries.length },
};
await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
await rm(work, { recursive: true, force: true });
console.info("[lemo] 归档完成：", JSON.stringify(manifest, null, 2));
