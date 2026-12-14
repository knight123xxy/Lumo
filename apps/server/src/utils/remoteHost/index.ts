import { AsyncLocalStorage } from "node:async_hooks";
import { dirname } from "node:path";
import { mkdir } from "@lumo/file";
import { z } from "zod";
import type { GeneratedMedia, MediaGenerationRequest, MediaModel } from "@lumo/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { getAccountToken } from "@/utils/ai/provider";
import { modelGateway } from "@/utils/multiTenant/gateway";
import { resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";

/**
 * ACT(task-90 A′)：桌面端登录 Lumo 账号后，「官方模型」的调用要转发到平台主机（消耗 Lumo 余额）。
 * 主机地址/会话来自桌面主进程的账号服务；它会在官方路由的请求上下文里通过 `withRemoteHostSession`
 * 注入，服务端的 Agent 工具（如 generateMediaInPanel）在读模型目录/生成媒体时即可复用同一会话。
 */
export type RemoteHostSession = { origin: string; token: string };

const sessionStore = new AsyncLocalStorage<RemoteHostSession>();
const catalogLifetime = 30_000;
const taskLifetime = { image: 240_000, video: 35 * 60_000, audio: 10 * 60_000 } as const;

let mediaCatalog: { at: number; models: MediaModel[] } | undefined;
let textCatalog: { at: number; models: DiscoveredTextModel[] } | undefined;
let workspaceCache: { at: number; root: string; key: string } | undefined;

export type DiscoveredTextModel = {
  providerId: string; providerLabel: string; protocol: string; modelId: string; label: string;
  contextWindow: number; maxOutputTokens: number; reasoningLevels: unknown[];
  source: "official"; priceLabel?: string; displayName?: string; discountPercent?: number;
};

export function withRemoteHostSession<T>(session: RemoteHostSession, run: () => T): T {
  return sessionStore.run(session, run);
}

/** 当前请求是否处于「桌面端官方模型」上下文；没有会话时返回 undefined（回退本地）。 */
export function remoteHostSession(): RemoteHostSession | undefined {
  const scoped = sessionStore.getStore();
  if (scoped?.origin && scoped.token) return scoped;
  // 兜底：同进程里从凭据/设置推断（HTTP 边沿路由以外、或没有请求上下文时）。
  if (modelGateway.enabled()) return undefined;
  const token = getAccountToken();
  if (!token) return undefined;
  const settings = conf.get("settings", {}) as { lumoAccount?: { host?: unknown } };
  const raw = process.env.VITE_LUMO_ACCOUNT_SERVICE_URL?.trim()
    || (typeof settings.lumoAccount?.host === "string" ? settings.lumoAccount.host.trim() : "");
  if (!raw) return undefined;
  try {
    const origin = new URL(raw).origin;
    if (new URL(raw).protocol !== "https:" && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)) return undefined;
    return { origin, token };
  } catch {
    return undefined;
  }
}

function headers(session: RemoteHostSession, json = false): Record<string, string> {
  return {
    Cookie: `lumoWebSession=${session.token}`,
    Origin: session.origin,
    Referer: `${session.origin}/`,
    "x-lumo-workspace": "1",
    "Accept-Language": "zh-CN",
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

async function request(session: RemoteHostSession, path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; timeout?: number } = {}) {
  const timeout = AbortSignal.timeout(init.timeout ?? 20_000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const response = await fetch(`${session.origin}${path}`, {
    method: init.method ?? "GET",
    headers: headers(session, init.body !== undefined),
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    signal,
    redirect: "error",
  });
  return response;
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw Object.assign(new Error("平台主机返回了无效数据"), { status: 502 }); }
  const record = body as { code?: unknown; data?: unknown; message?: unknown } | null;
  if (!response.ok || record?.code !== 200) {
    const message = typeof record?.message === "string" && record.message.trim() ? record.message : `平台主机请求失败（HTTP ${response.status}）`;
    throw Object.assign(new Error(message), { status: response.status === 401 ? 401 : 502 });
  }
  return record.data as T;
}

/** 平台主机的官方媒体目录（登录态才可用；缓存 30s，失败返回空不打断本地目录）。 */
export async function readOfficialMediaModels(signal?: AbortSignal): Promise<MediaModel[]> {
  const session = remoteHostSession();
  if (!session) return [];
  if (mediaCatalog && mediaCatalog.at > Date.now() && !signal?.aborted) return mediaCatalog.models;
  try {
    const data = await readJson<MediaModel[]>(await request(session, "/api/ai/media/models", { signal }));
    // 只认平台路由（multiTenant）为官方模型：主机目录里可能混着它自己的本地 provider（ideamine 等），
    // 那些不是 Lumo 官方模型，统一显示 Lumo 会把来源搞混。
    const models = (Array.isArray(data) ? data : []).filter(model => model.providerId === "multiTenant").map(model => ({
      ...model,
      providerLabel: "Lumo",
      source: "official" as const,
    }));
    mediaCatalog = { at: Date.now() + catalogLifetime, models };
    return models;
  } catch {
    return [];
  }
}

/** 平台主机的官方文本模型目录（Agent 工具/设置页用；失败返回空）。 */
export async function readOfficialTextModels(signal?: AbortSignal): Promise<DiscoveredTextModel[]> {
  const session = remoteHostSession();
  if (!session) return [];
  if (textCatalog && textCatalog.at > Date.now() && !signal?.aborted) return textCatalog.models;
  try {
    const data = await readJson<DiscoveredTextModel[]>(await request(session, "/api/ai/models", { signal }));
    const models = (Array.isArray(data) ? data : []).filter(model => model.providerId === "multiTenant")
      .map(model => ({ ...model, providerLabel: "Lumo", source: "official" as const }));
    textCatalog = { at: Date.now() + catalogLifetime, models };
    return models;
  } catch {
    return [];
  }
}

async function remoteWorkspaceRoot(session: RemoteHostSession, signal?: AbortSignal): Promise<string> {
  const key = `${session.origin}|${session.token.slice(0, 8)}`;
  if (workspaceCache && workspaceCache.key === key && workspaceCache.at > Date.now()) return workspaceCache.root;
  const data = await readJson<{ root?: unknown }>(await request(session, "/api/multiTenant/user/workspace", { signal }));
  if (typeof data?.root !== "string" || !data.root.trim()) throw Object.assign(new Error("平台主机未返回账号工作区"), { status: 502 });
  workspaceCache = { at: Date.now() + 5 * 60_000, root: data.root, key };
  return data.root;
}

/**
 * 在平台主机上生成媒体并取回本地：提交任务 → 轮询 → 逐文件下载 → 写入本地工作区 assets/generated。
 * 只在「官方模型（providerId=multiTenant）+ 本地网关未启用」时使用；失败抛出可读原因。
 */
export async function generateMediaOnRemoteHost(input: {
  cwd: string; mediaType: "image" | "video" | "audio"; request: MediaGenerationRequest; signal?: AbortSignal;
}): Promise<GeneratedMedia[]> {
  const session = remoteHostSession();
  if (!session) throw Object.assign(new Error("登录已失效，请重新登录 Lumo 后再试"), { status: 401 });
  const { cwd, mediaType, request: mediaRequest, signal } = input;
  const root = await remoteWorkspaceRoot(session, signal);
  const taskId = crypto.randomUUID();
  const submit = await readJson<{ taskId?: unknown }>(await request(session, "/api/ai/media/generate", {
    method: "POST", signal,
    body: { directory: root, mediaType, taskId, ...mediaRequest },
  }));
  if (typeof submit?.taskId !== "string" || !submit.taskId) throw Object.assign(new Error("平台主机未返回媒体任务"), { status: 502 });
  const deadline = Date.now() + (taskLifetime[mediaType] ?? taskLifetime.image);
  while (Date.now() < deadline) {
    signal?.throwIfAborted();
    await Bun.sleep(3000);
    const status = await readJson<{ taskId: string; state: string; result?: { code?: number; message?: string; data?: { path: string; mimeType: string; mediaType: string }[] | null } }[]>(
      await request(session, "/api/ai/media/tasks/status", { method: "POST", signal, body: { directory: root, taskIds: [taskId] } }));
    const task = Array.isArray(status) ? status.find(item => item?.taskId === taskId) ?? status[0] : undefined;
    if (!task) continue;
    if (task.state === "succeeded") {
      const remoteFiles = task.result?.data ?? [];
      if (!remoteFiles.length) throw new Error("平台主机未返回媒体产物");
      const generated: GeneratedMedia[] = [];
      for (const remote of remoteFiles) {
        const response = await request(session, `/api/workspaces/files/read?${new URLSearchParams({ directory: root, path: remote.path })}`, { signal, timeout: 120_000 });
        if (!response.ok) throw Object.assign(new Error(`下载平台模型产物失败（HTTP ${response.status}）`), { status: 502 });
        const bytes = new Uint8Array(await response.arrayBuffer());
        const name = remote.path.split("/").pop() || `${mediaType}-${taskId}`;
        const target = await resolveWorkspacePath(cwd, `assets/generated/${name}`, true);
        await mkdir(dirname(target.path), { recursive: true });
        await writeWorkspaceFile(target.path, bytes);
        generated.push({ path: `assets/generated/${name}`, mimeType: remote.mimeType, mediaType: remote.mediaType as "image" | "video" | "audio" });
      }
      return generated;
    }
    if (task.state === "failed" || task.state === "cancelled") {
      throw new Error(task.result?.message || `平台模型生成${task.state === "cancelled" ? "已取消" : "失败"}`);
    }
  }
  throw new Error("平台模型生成超时，请稍后重试");
}
