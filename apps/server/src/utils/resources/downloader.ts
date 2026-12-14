import { chmodSync } from "node:fs";
import { createHash } from "node:crypto";
import { open, rename, rm, stat, statfs } from "node:fs/promises";
import { mkdir, writeAtomic } from "@lumo/file";
import { dirname } from "node:path";
import { fetchFollowingRedirects } from "@/utils/net/safeFetch";
import { extractTarZst } from "./archive";
import { installLemoEngine } from "./lemo";
import { findResource, resourceHosts, type ResourceManifest } from "./manifest";
import {
  registerInstalled, resourcePartMetaPath, resourcePartPath, resourcePayloadPath, resourcesRoot, resourcesTempDirectory,
  type InstalledResource,
} from "./registry";

// ACT(task-87)：外部资源下载器。单资源单连接、HTTP Range 断点续传、sha256 流式校验、
// 主备域名自动切换、进度与取消、磁盘预检（≥500MB 且够本次使用）、每次下载结构化日志。

const MB = 1024 * 1024;
const MIN_FREE_BYTES = 500 * MB;
const MAX_ATTEMPTS_PER_URL = 1; // Lead：主域失败自动切备用，各试 1 次，别死等
const RETRY_DELAY_MS = 600;

export type ResourceDownloadState = "downloading" | "verifying" | "installing" | "installed" | "failed" | "cancelled";
export type ResourceTaskStatus = {
  taskId: string;
  id: string;
  version: string;
  state: ResourceDownloadState;
  receivedBytes: number;
  totalBytes: number;
  speedBps: number;
  resumed: boolean;
  attemptedUrls: string[];
  startedAt: string;
  updatedAt: string;
  error?: string;
  /** 安装阶段提示（归档解包 / 依赖安装进度行） */
  phase?: string;
  installed?: InstalledResource;
  sourceUrl?: string;
};

type InternalTask = {
  controller: AbortController;
  status: ResourceTaskStatus;
  received: number;
  lastProgressAt: number;
  lastProgressBytes: number;
};

const tasks = new Map<string, InternalTask>();
/** 已结束（安装/失败/取消）的任务保留 10 分钟，让前端能读到最终状态而不是 404。 */
const finished = new Map<string, { status: ResourceTaskStatus; finishedAt: number }>();
const FINISHED_TTL_MS = 10 * 60_000;
const taskIdFor = (id: string, version: string) => `${id}@${version}`;
const now = () => new Date().toISOString();

function update(task: InternalTask) {
  task.status.receivedBytes = task.received;
  task.status.updatedAt = now();
  const elapsed = (Date.now() - new Date(task.status.startedAt).getTime()) / 1000;
  task.status.speedBps = elapsed > 0 ? Math.round(task.received / elapsed) : 0;
}

async function writePartMeta(id: string, version: string, task: InternalTask) {
  await mkdir(resourcesTempDirectory, { recursive: true, mode: 0o700 }).catch(() => undefined);
  await writeAtomic(resourcePartMetaPath(id, version),
    JSON.stringify({ receivedBytes: task.received, totalBytes: task.status.totalBytes, updatedAt: now() })).catch(() => undefined);
}

async function ensureDiskSpace(manifest: ResourceManifest) {
  await mkdir(resourcesRoot, { recursive: true, mode: 0o700 });
  const info = await statfs(resourcesRoot).catch(() => null);
  const freeBytes = info ? info.bavail * info.bsize : undefined;
  const required = Math.max(MIN_FREE_BYTES, Math.ceil(manifest.size * 1.2) + 200 * MB);
  if (freeBytes !== undefined && freeBytes < required) {
    throw Object.assign(new Error(`磁盘空间不足：本次需要约 ${Math.ceil(required / MB)}MB，当前可用 ${Math.floor(freeBytes / MB)}MB`), { status: 507 });
  }
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  const handle = await open(path, "r");
  try {
    const stream = handle.createReadStream();
    for await (const chunk of stream) hash.update(chunk as Buffer);
  } finally {
    await handle.close().catch(() => undefined);
  }
  return hash.digest("hex");
}

/** 把 .part 中已下载内容与本次响应流合并写入（Range 续传）。 */
async function pumpResponse(response: Response, partPath: string, offset: number, task: InternalTask, totalHint: number) {
  const handle = await open(partPath, offset > 0 ? "r+" : "w");
  try {
    if (offset === 0) await handle.truncate(0);
    const reader = response.body?.getReader();
    if (!reader) {
      const buffer = new Uint8Array(await response.arrayBuffer());
      await handle.write(buffer, 0, buffer.byteLength, offset);
      task.received = offset + buffer.byteLength;
      update(task);
      return;
    }
    let position = offset;
    while (true) {
      task.controller.signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      await handle.write(value, 0, value.byteLength, position);
      position += value.byteLength;
      task.received = position;
      const current = Date.now();
      if (current - task.lastProgressAt >= 250) {
        update(task);
        task.lastProgressAt = current;
        task.status.totalBytes = Math.max(task.status.totalBytes, position);
        await writePartMeta(task.status.id, task.status.version, task);
      }
    }
    update(task);
    task.status.totalBytes = Math.max(totalHint, position);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function runDownload(taskTaskId: string, manifest: ResourceManifest) {
  const task = tasks.get(taskTaskId);
  if (!task) return;
  const partPath = resourcePartPath(manifest.id, manifest.version);
  const startedAt = Date.now();
  try {
    await ensureDiskSpace(manifest);
    // .part 放在 resources/.tmp，必须先建目录（否则 open("w") 直接 ENOENT）。
    await mkdir(resourcesTempDirectory, { recursive: true, mode: 0o700 });
    const existing = await stat(partPath).then(info => info.size).catch(() => 0);
    let offset = existing > 0 && existing <= manifest.size ? existing : 0;
    if (existing > manifest.size) { await rm(partPath, { force: true }); offset = 0; }
    task.received = offset;
    task.status.receivedBytes = offset;
    task.status.resumed = offset > 0;

    const headers: Record<string, string> = {
      "User-Agent": process.env.LUMO_MEDIA_FETCH_USER_AGENT?.trim() || "Lumo-Resource-Downloader/1.0",
      Accept: "*/*",
      ...(offset > 0 ? { Range: `bytes=${offset}-` } : {}),
    };
    const hosts = resourceHosts();
    let lastError = "未知原因";
    for (const url of manifest.urls) {
      task.status.attemptedUrls.push(url);
      for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_URL; attempt += 1) {
        task.controller.signal.throwIfAborted();
        try {
          const timeout = AbortSignal.timeout(15 * 60_000);
          const signal = AbortSignal.any([task.controller.signal, timeout]);
          if (process.env.LUMO_RESOURCE_DEBUG) console.debug(`[resources] fetch attempt url=${url} offset=${offset} range=${headers.Range ?? "-"}`);
          const { response, finalUrl } = await fetchFollowingRedirects(new URL(url), { headers, signal, allowedHosts: hosts, maxRedirects: 4 });
          if (process.env.LUMO_RESOURCE_DEBUG) console.debug(`[resources] response status=${response.status} final=${finalUrl.host} len=${response.headers.get("content-length")}`);
          if (response.status === 416) {
            // Range 越界：本地 .part 与服务端不一致，丢弃重来
            await rm(partPath, { force: true });
            offset = 0; task.received = 0; task.status.receivedBytes = 0;
            headers.Range = "";
            delete headers.Range;
            throw new Error("断点位置无效，已重新开始");
          }
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const contentLength = Number(response.headers.get("content-length"));
          const isResume = response.status === 206 && offset > 0;
          const totalHint = Number.isFinite(contentLength) ? (isResume ? offset + contentLength : contentLength) : manifest.size;
          task.status.totalBytes = Math.max(totalHint, offset);
          await pumpResponse(response, partPath, isResume ? offset : 0, task, task.status.totalBytes);
          if (process.env.LUMO_RESOURCE_DEBUG) console.debug(`[resources] pumped bytes=${task.received}`);
          task.status.sourceUrl = finalUrl.href;
          lastError = "";
          break;
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
          if (task.controller.signal.aborted) throw error;
          if (/仅支持 https|内网|不在允许清单|域名解析失败/.test(lastError)) throw error;
          if (attempt < MAX_ATTEMPTS_PER_URL) await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
        }
      }
      if (!lastError) break;
    }
    if (lastError) throw new Error(`下载源不可达，请检查网络或稍后重试（${lastError}）`);

    task.status.state = "verifying";
    update(task);
    const actualSize = await stat(partPath).then(info => info.size);
    if (actualSize !== manifest.size) {
      await rm(partPath, { force: true });
      throw new Error(`文件大小不匹配（期望 ${manifest.size}，实际 ${actualSize}），已删除不完整文件`);
    }
    const digest = await hashFile(partPath);
    if (digest !== manifest.sha256) {
      await rm(partPath, { force: true });
      throw new Error("校验失败（文件可能不完整或被篡改），已删除，请重试");
    }

    task.status.state = "installing";
    update(task);
    const payloadPath = resourcePayloadPath(manifest);
    if (manifest.kind === "archive") {
      // 归档：解包到 payload/ 目录；lemo-engine 还要装依赖（npm/chromium/venv，全部缓存重定向）。
      await mkdir(payloadPath, { recursive: true, mode: 0o700 });
      task.status.phase = "解包中…";
      update(task);
      const files = await extractTarZst(partPath, payloadPath);
      await rm(partPath, { force: true });
      task.status.phase = `已解包 ${files} 个文件`;
      update(task);
      if (manifest.installer === "lemo-engine") {
        await installLemoEngine(payloadPath, task.controller.signal, phase => {
          task.status.phase = phase;
          update(task);
        });
      }
    } else {
      await mkdir(dirname(payloadPath), { recursive: true, mode: 0o700 });
      await rename(partPath, payloadPath);
      // 二进制资源需要可执行位（下载落盘默认 644）。
      if (manifest.kind === "binary") chmodSync(payloadPath, 0o755);
    }
    task.status.phase = manifest.kind === "archive" ? "安装完成" : undefined;
    task.status.installed = await registerInstalled(manifest, manifest.urls[0], actualSize);
    await rm(resourcePartMetaPath(manifest.id, manifest.version), { force: true }).catch(() => undefined);
    task.status.state = "installed";
    task.status.receivedBytes = actualSize;
    task.status.totalBytes = actualSize;
    update(task);
    const host = task.status.sourceUrl ? (() => { try { return new URL(task.status.sourceUrl!).host; } catch { return ""; } })() : "";
    console.info(`[resources] download ${JSON.stringify({ id: manifest.id, version: manifest.version, bytes: actualSize, ms: Date.now() - startedAt, sha8: digest.slice(0, 8), ok: true, host, resumed: task.status.resumed })}`);
  } catch (error) {
    const aborted = task.controller.signal.aborted;
    task.status.state = aborted ? "cancelled" : "failed";
    task.status.error = aborted ? "已取消（已下载部分保留，下次可续传）" : (error instanceof Error ? error.message : String(error));
    update(task);
    await writePartMeta(manifest.id, manifest.version, task).catch(() => undefined);
    // 失败也保留 .part（除校验失败自己删除外），下次触发可续传。
    console.info(`[resources] download ${JSON.stringify({ id: manifest.id, version: manifest.version, bytes: task.received, ms: Date.now() - startedAt, sha8: "-", ok: false, host: "-", error: task.status.error })}`);
  } finally {
    tasks.delete(taskTaskId);
    finished.set(taskTaskId, { status: { ...task.status }, finishedAt: Date.now() });
    for (const [id, item] of finished) if (Date.now() - item.finishedAt > FINISHED_TTL_MS) finished.delete(id);
  }
}

export async function startResourceDownload(id: string, version?: string): Promise<ResourceTaskStatus> {
  const manifest = findResource(id, version);
  if (!manifest) throw Object.assign(new Error("资源不存在或版本未提供"), { status: 404 });
  const taskId = taskIdFor(manifest.id, manifest.version);
  const running = tasks.get(taskId);
  if (running) return { ...running.status };
  const controller = new AbortController();
  const status: ResourceTaskStatus = {
    taskId, id: manifest.id, version: manifest.version, state: "downloading",
    receivedBytes: 0, totalBytes: manifest.size, speedBps: 0, resumed: false, attemptedUrls: [],
    startedAt: now(), updatedAt: now(),
  };
  const task: InternalTask = { controller, status, received: 0, lastProgressAt: Date.now(), lastProgressBytes: 0 };
  tasks.set(taskId, task);
  void runDownload(taskId, manifest);
  return { ...status };
}

export function getResourceDownloadStatus(taskId: string): ResourceTaskStatus | undefined {
  const task = tasks.get(taskId);
  if (task) return { ...task.status };
  const done = finished.get(taskId);
  if (done && Date.now() - done.finishedAt <= FINISHED_TTL_MS) return { ...done.status };
  return undefined;
}

export function cancelResourceDownload(taskId: string): boolean {
  const task = tasks.get(taskId);
  if (!task) return false;
  task.controller.abort();
  task.status.state = "cancelled";
  task.status.error = "已取消（已下载部分保留，下次可续传）";
  update(task);
  return true;
}

/** 启动时把上次遗留的 .part 进度整理成日志（不自动续传，等用户再次触发）。 */
export async function reportResumeCandidates(): Promise<void> {
  const info = await stat(resourcesTempDirectory).catch(() => undefined);
  if (!info?.isDirectory()) return;
  const { readdir } = await import("@lumo/file");
  const files = await readdir(resourcesTempDirectory).catch(() => []);
  const parts = files.filter(name => name.endsWith(".part"));
  if (parts.length) console.info(`[resources] 发现 ${parts.length} 个未完成下载（不会自动续传，用户再次触发时续传）：${parts.join("、")}`);
}
