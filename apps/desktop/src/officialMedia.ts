import { createHash } from "node:crypto";
import { basename, dirname } from "node:path";
import type { Request, RequestHandler } from "express";
import { lstat, mkdir, readFile } from "@lumo/file";
import { translateMessage } from "@lumo/server/i18n";
import { imageGenerationSchema } from "@lumo/server/mediaSchemas";
import { resolveWorkspace } from "@lumo/server/workspace";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@lumo/server/workspaceFiles";

const mediaPath = "/api/ai/media";
const listPath = "/api/workspaces/list";
const maxImageSize = 100 * 1024 * 1024;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

type CloudRequest = (req: Request, path: string, body?: object, signal?: AbortSignal) => Promise<Response>;
type ImageResult = { path: string; mimeType: string; mediaType: "image" };
type TaskStatus = { taskId: string; state: string; result?: { code: number; data: ImageResult[] | null } };

function fail(message: string, status: number): never {
  throw Object.assign(new Error(translateMessage(message)), { status });
}

export function createOfficialMedia(request: CloudRequest) {
  async function cloud<T>(req: Request, path: string, body?: object) {
    const response = await request(req, path, body, AbortSignal.timeout(8000));
    const result = await response.json() as { code: number; data: T; message?: string };
    if (!response.ok || result.code !== 200) fail(result.message || "连接失败", response.ok ? result.code : response.status);
    return result.data;
  }

  async function cloudDirectory(req: Request, local: string, create: boolean) {
    const name = `desktopMedia${createHash("sha256").update(local).digest("hex")}`;
    const lookup = () => cloud<{ absolutePath: string }>(req, `${listPath}?path=${name}`).catch((error: { status?: number }) => {
      if (error.status !== 404) throw error;
    });
    const existing = await lookup();
    if (existing || !create) return existing?.absolutePath;
    const root = await cloud<{ absolutePath: string }>(req, listPath);
    try {
      await cloud(req, "/api/workspaces/files/mkdir", { directory: root.absolutePath, path: name });
    } catch (error) {
      if (!(await lookup())) throw error;
    }
    return (await lookup())?.absolutePath ?? fail("无法创建云端媒体工作区", 503);
  }

  async function importImage(req: Request, local: string, remote: string, taskId: string, image: ImageResult) {
    if (image.mediaType !== "image" || !/^image\/[a-z0-9.+-]+$/i.test(image.mimeType)
      || !new RegExp(`^image${taskId.replaceAll("-", "")}\\d+\\.[a-z0-9]+$`).test(basename(image.path))) {
      fail("云端图片结果无效", 502);
    }
    const output = await resolveWorkspacePath(local, image.path, true);
    const query = new URLSearchParams({ directory: remote, path: image.path });
    const response = await request(req, `/api/workspaces/files/read?${query}`, undefined, AbortSignal.timeout(7800));
    const size = Number(response.headers.get("content-length"));
    if (!response.ok || !response.body || !Number.isSafeInteger(size) || size <= 0 || size > maxImageSize) {
      await response.body?.cancel();
      fail("无法下载云端图片", 502);
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > size) fail("云端图片大小超出预期", 502);
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    if (received !== size) fail("云端图片下载不完整", 502);
    const bytes = Buffer.concat(chunks, received);
    const release = lockWorkspaceFiles([output.path]);
    try {
      const info = await lstat(output.path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
      if (info?.isFile() && info.size === size && (await readFile(output.path)).equals(bytes)) return;
      await mkdir(dirname(output.path), { recursive: true });
      await writeWorkspaceFile(output.path, bytes, true);
    } finally { release(); }
  }

  const models: RequestHandler = async (req, res, next) => {
    // 目录保留独立模式的视频和音频，图片仅使用云端发布项。
    const images = await cloud<{ type: string }[]>(req, `${mediaPath}/models`);
    res.locals.officialImageModels = images.filter(model => model.type === "image");
    next();
  };

  const submit: RequestHandler = async (req, res, next) => {
    const { directory, mediaType, taskId, nodeId, canvasPath: _canvasPath, ...input } = req.body ?? {};
    if (mediaType !== "image") return next();
    if (typeof directory !== "string" || typeof taskId !== "string" || !uuid.test(taskId)) fail("媒体任务参数无效", 400);
    const parsed = imageGenerationSchema.safeParse(input);
    if (!parsed.success) fail("媒体任务参数无效", 400);
    const image = parsed.data;
    if (image.images?.length) fail("当前云端图片模型仅支持文生图，请移除参考图片", 400);
    const local = await resolveWorkspace(req, directory);
    await resolveWorkspacePath(local, image.outputDirectory ?? "assets/generated", true);
    const remote = await cloudDirectory(req, local, true);
    const result = await cloud(req, `${mediaPath}/generate`, { ...image,
      ...(image.providerId === "ideamine" ? { providerId: "multiTenant" } : {}),
      directory: remote, mediaType, taskId, nodeId,
    });
    res.json({ code: 200, data: result });
  };

  const price: RequestHandler = async (req, res, next) => {
    if (req.body?.mediaType !== "image") return next();
    const { directory: _directory, ...input } = req.body;
    const result = await cloud(req, `${mediaPath}/price`, { ...input,
      ...(input.providerId === "ideamine" ? { providerId: "multiTenant" } : {}),
    });
    res.json({ code: 200, data: result });
  };

  return { models, submit, price, tasks(action: "status" | "cancel", localRequest: CloudRequest): RequestHandler {
    return async (req, res, next) => {
      const { directory, taskIds, resume } = req.body ?? {};
      if (typeof directory !== "string" || !Array.isArray(taskIds) || !taskIds.length || taskIds.length > 100
        || !taskIds.every(id => typeof id === "string" && uuid.test(id))) fail("媒体任务参数无效", 400);
      const local = await resolveWorkspace(req, directory);
      const remote = await cloudDirectory(req, local, action === "cancel");
      if (action === "cancel" && remote) {
        await cloud(req, `${mediaPath}/tasks/cancel`, { directory: remote, taskIds });
        return next();
      }
      if (!remote) return next();
      const status = await cloud<TaskStatus[]>(req, `${mediaPath}/tasks/status`, { directory: remote, taskIds, resume: action === "status" && resume === true });
      const remoteTasks = status.filter(item => item.result?.code !== 404);
      if (!remoteTasks.length) return next();
      const localIds = taskIds.filter(id => !remoteTasks.some(item => item.taskId === id));
      let localData: TaskStatus[] = [];
      if (localIds.length) {
        const response = await localRequest(req, `${mediaPath}/tasks/${action}`, { directory, taskIds: localIds, resume });
        if (!response.ok) fail("读取本地媒体任务失败", response.status);
        localData = (await response.json()).data ?? [];
      }
      for (const item of remoteTasks) {
        if (item.state !== "succeeded" || item.result?.code !== 200) continue;
        try {
          for (const image of item.result.data ?? []) await importImage(req, local, remote, item.taskId, image);
        } catch {
          // 下一次状态查询只重试下载已生成的文件。
          item.state = "running";
          delete item.result;
        }
      }
      res.json({ code: 200, data: [...remoteTasks, ...localData] });
    };
  } };
}
