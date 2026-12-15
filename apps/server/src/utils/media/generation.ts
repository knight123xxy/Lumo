import { t, translateMessage } from "@/lib/i18n";
import { mkdir, readFile, realpath, stat, unlink } from "@lumo/file";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import type { Provider, ProviderTaskData } from "@lumo/providers";
import type { GeneratedMedia, MediaGenerationRequest, MediaModel, MediaReference } from "@lumo/tools-scaffold/runtime";
import { ideamineProviderSource } from "@/utils/media/builtin/builtinProviderSources";
import conf from "@/utils/conf";
import { getAccountProvider } from "@/utils/ai/provider";
import { getMediaProvider, listMediaProviders, loadMediaProviderSource } from "@/utils/media/provider";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { beginGeneration, getProviderPrice } from "@/utils/media/billing";
import { detectMimeType, readPriceReference } from "@/utils/media/priceReference";
import { hosting } from "@/utils/channel";
import { modelGateway } from "@/utils/multiTenant/gateway";
import { generateMediaOnRemoteHost, readOfficialMediaModels, remoteHostSession } from "@/utils/remoteHost";
import { ensureUpstreamAligned } from "@/utils/multiTenant/alignment";

const maxMediaSize = 100 * 1024 * 1024;
export type MediaGenerationCheckpoint = {
  providerData?: ProviderTaskData;
  assets?: Extract<MediaAsset, { type: "url" }>[];
  assetCount?: number;
  files?: (GeneratedMedia & { index: number; hash: string })[];
};

type MediaGenerationTask = {
  taskId: string;
  resume: boolean;
  checkpoint: MediaGenerationCheckpoint;
  modelRouteCipher?: string;
  ownerUserId?: string;
  save: (patch: Partial<MediaGenerationCheckpoint>) => Promise<void>;
};
const notSubmittedFailures = new WeakSet<object>();
// 托管模式下按用户子账号 key 作为上游 Bearer 的算力汇媒体供应商。
const hostedMediaProviderId = "ideamine";

export function isMediaNotSubmitted(cause: unknown) {
  return !!cause && typeof cause === "object" && notSubmittedFailures.has(cause);
}
const mediaExtensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "image/avif": "avif", "image/bmp": "bmp", "image/tiff": "tiff",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/webm": "webm",
  "audio/flac": "flac", "audio/aac": "aac", "audio/mp4": "m4a", "audio/opus": "opus", "audio/pcm": "pcm",
};

function invalid(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

function requireGenerationMode(task?: MediaGenerationTask) {
  // ACT: 只有网关路由（modelRouteCipher）必须走平台持久任务；本地 provider 生成不需要。
  if (!modelGateway.enabled() && task?.modelRouteCipher) {
    throw Object.assign(new Error("多租户模型路由尚未开启"), { status: 403 });
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function imageOptions(value: unknown, pattern: RegExp) {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length <= 64 && item === item.trim() && pattern.test(item)))] : undefined;
}

/** 网关目录里的模型 providerId 固定为 multiTenant（平台发布的路由）。 */
const gatewayMediaProviderId = "multiTenant";

/**
 * 合并「平台网关目录」与「本地 provider 目录」。
 * ACT: 以前登录后这里直接 return 网关目录，导致本地 provider（13 个图片模型、豆包音频、
 * 以及 v6.10~v6.14 的能力修复）整体失效。现在两者合并：同 providerId+modelId 时网关优先
 * （平台计价/折扣），网关没发布的模型用本地补齐。
 */
export function mergeMediaCatalog(gateway: MediaModel[], local: MediaModel[]): MediaModel[] {
  if (!gateway.length) return local;
  const seen = new Set(gateway.map(model => `${model.providerId}/${model.modelId}`));
  return [...gateway, ...local.filter(model => !seen.has(`${model.providerId}/${model.modelId}`))];
}

/**
 * ACT(task-60)：平台（lumoCloud）目录只下发 id/label/type，**不带能力元数据**（imageRatios / imageSizes /
 * durationResolutionMap），导致平台模式参数面板显示 1/8，而本地模式同模型是 3/8。
 * 这里用本地 provider 的实测声明按 modelId 补全平台模型的缺失能力（只补空字段，不覆盖云端已有声明）。
 */
export function enrichGatewayCapabilities(gateway: MediaModel[], local: MediaModel[]): MediaModel[] {
  const byModelId = new Map<string, MediaModel>();
  for (const model of local) {
    if (!byModelId.has(model.modelId)) byModelId.set(model.modelId, model);
  }
  return gateway.map(model => {
    const localMatch = byModelId.get(model.modelId);
    if (!localMatch) return model;
    if (model.type === "image") {
      const hasRatios = !!model.imageRatios?.length;
      const hasSizes = !!model.imageSizes?.length;
      if (hasRatios && hasSizes) return model;
      return {
        ...model,
        ...(hasRatios ? {} : localMatch.imageRatios?.length ? { imageRatios: localMatch.imageRatios } : {}),
        ...(hasSizes ? {} : localMatch.imageSizes?.length ? { imageSizes: localMatch.imageSizes } : {}),
      };
    }
    if (model.type === "video") {
      if (model.durationResolutionMap?.length || !localMatch.durationResolutionMap?.length) return model;
      return { ...model, durationResolutionMap: localMatch.durationResolutionMap };
    }
    return model;
  });
}

const mediaTypes = ["image", "video", "audio"] as const;

/**
 * 按类型合并平台（official）与本地（local）目录。
 * ACT(product 2026-12-14)：不再提供「只显示官方模型」开关，也**不再按 modelId 去重**——
 * 同名模型两条都保留（用 providerId/source 区分），由用户按来源选择；账随所选模型的 provider 走。
 * 平台模型排在前面，本地模型全部追加（含同名），避免「本地模型的入口被藏掉」。
 */
export function mergeByTypePolicy(gateway: MediaModel[], local: MediaModel[]): MediaModel[] {
  if (!gateway.length) return local;
  const result: MediaModel[] = [];
  for (const type of mediaTypes) {
    const platform = gateway.filter(model => model.type === type).map(model => ({ ...model, source: "official" as const }));
    const localOfType = local.filter(model => model.type === type);
    // 平台该类型为 0（如音频：算力汇没有 TTS）→ 自动全用本地。
    if (!platform.length) { result.push(...localOfType); continue; }
    // ACT(product 2026-12-14)：官方目录存在时不再列出本地内置「算力汇」（ideamine/lumo），
    // 只保留用户自己添加的渠道；本地模式（无平台模型）仍完整返回本地目录。
    result.push(...platform, ...localOfType.filter(model => !["ideamine", "lumo", "multiTenant"].includes(model.providerId)));
  }
  // 未知类型（防御）：平台优先保留，避免新类型被静默丢弃。
  const known = new Set<string>(mediaTypes);
  result.push(...gateway.filter(model => !known.has(model.type)).map(model => ({ ...model, source: "official" as const })));
  return result;
}

/** 只读本地已安装 provider 的模型目录（不请求在线预设；旧源码需更新后才能获得新增能力）。 */
export async function readLocalMediaModels(): Promise<MediaModel[]> {
  const installedProviders = await listMediaProviders();
  installedProviders.sort((left, right) => Number(right.id === "lumo") - Number(left.id === "lumo"));
  return installedProviders.filter(provider => provider.id !== "lumo" || !!getAccountProvider()).flatMap(provider => provider.models.flatMap(model => {
    if (model.type !== "image" && model.type !== "video" && model.type !== "audio") return [];
    return [{
      providerId: provider.id, providerLabel: provider.label, modelId: model.id, label: model.label, type: model.type,
      source: provider.id === "lumo" ? "official" as const : "local" as const,
      supportsPrice: "supportsPrice" in provider && provider.supportsPrice === true,
      rules: model.rules,
      mode: model.mode, durationResolutionMap: model.durationResolutionMap, audio: model.audio,
      ...(model.type === "audio" ? { voices: model.voices, audioFormats: model.audioFormats, audioSampleRates: model.audioSampleRates } : {}),
      ...(model.type === "image" ? {
        imageSizes: imageOptions(model.imageSizes, /^[^\u0000-\u001f\u007f]+$/),
        imageRatios: imageOptions(model.imageRatios, /^[1-9]\d{0,3}:[1-9]\d{0,3}$/),
      } : {}),
    } as MediaModel];
  }));
}

/**
 * 模型目录合并策略（产品拍板，task-52 反转）：
 * - 未登录 → 只显示本地 provider 模型
 * - 登录态（默认）→ **平台优先 + 本地补齐**：平台模型（算力汇标签、官方计费）在前，
 *   平台未发布的模型用本地补（用户自己的 Key），同 modelId 去重且平台优先
 * - 该类型平台为 0（如音频无 TTS）→ 自动全用本地
 * - 高级开关「只显示官方模型」（默认关）→ 只显示平台模型（平台为 0 的类型仍回退本地）
 * 生成路由按 providerId 分流（multiTenant → 网关任务，其余 → 本地适配器），与展示一致。
 */
export async function listMediaModels(): Promise<MediaModel[]> {
  // 网关目录失败（未登录/接口异常）不能拖垮本地目录。
  const enabled = modelGateway.enabled();
  let gateway: MediaModel[] = [];
  let gatewayError = "";
  if (enabled) {
    gateway = await modelGateway.catalog(["image", "video", "audio"]).catch(cause => {
      gatewayError = cause instanceof Error ? cause.message : String(cause);
      return [] as MediaModel[];
    });
  }
  const local = await readLocalMediaModels();
  // 平台目录缺少能力元数据时，用本地实测声明补全（否则平台模式参数面板只剩 1/8）。
  if (enabled) gateway = enrichGatewayCapabilities(gateway, local);
  // ACT(task-90 A′)：桌面端登录 Lumo 后，官方模型从平台主机拉取（本地网关未启用时也可见/可用）。
  // 官方模型在前、source=official；不再展示本地内置「算力汇」（产品决定：Lumo 已内置算力汇）。
  const official = enabled ? [] : await readOfficialMediaModels().catch(() => []);
  const merged = enabled ? mergeByTypePolicy(gateway, local)
    : official.length ? [...official, ...local.filter(model => !["ideamine", "lumo", "multiTenant"].includes(model.providerId))]
      : local;
  // 证据埋点：登录态排查「模型列表只剩平台几个」时，这行能直接看出各分支命中情况。
  console.info("[models] media", {
    gatewayEnabled: enabled,
    official: official.length,
    gateway: gateway.length,
    local: local.length,
    total: merged.length,
    byType: {
      image: merged.filter(item => item.type === "image").length,
      video: merged.filter(item => item.type === "video").length,
      audio: merged.filter(item => item.type === "audio").length,
    },
    ...(gatewayError ? { gatewayError } : {}),
  });
  return merged;
}

export async function readReference(cwd: string, reference: MediaReference, mediaType: string, signal?: AbortSignal): Promise<Extract<MediaInput, { type: "base64" }>> {
  signal?.throwIfAborted();
  const { path } = await resolveWorkspacePath(cwd, reference.path);
  const info = await stat(path);
  if (!info.isFile() || info.size > maxMediaSize) invalid("参考媒体须为不超过 100 MB 的文件");
  const bytes = await readFile(path, { signal });
  if (!bytes.length || bytes.length > maxMediaSize) invalid("参考媒体为空或超过 100 MB");
  const mimeType = detectMimeType(bytes, reference.mimeType);
  if (!mimeType.startsWith(`${mediaType}/`)) invalid(t`参考媒体类型须为 ${mediaType}`);
  return { type: "base64", data: bytes.toString("base64"), mimeType, name: reference.path };
}

async function downloadAsset(url: string, signal?: AbortSignal) {
  if (!/^https?:\/\//i.test(url)) invalid("生成结果必须使用 HTTP 或 HTTPS 地址");
  const response = await fetch(url, { signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(t`下载生成结果失败（HTTP ${response.status}）`), {
      code: [401, 403, 404, 410].includes(response.status) ? "MEDIA_ASSET_URL_EXPIRED" : "MEDIA_ASSET_DOWNLOAD_FAILED",
    });
  }
  if (Number(response.headers.get("content-length")) > maxMediaSize) {
    await response.body?.cancel();
    invalid("生成文件不能超过 100 MB");
  }
  const reader = response.body?.getReader();
  if (!reader) invalid("生成结果为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxMediaSize) invalid("生成文件不能超过 100 MB");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return { bytes: Buffer.concat(chunks, size), mimeType: response.headers.get("content-type") ?? "" };
}

async function assetBytes(asset: MediaAsset, mediaType: "image" | "video" | "audio", signal?: AbortSignal) {
  if (!asset || asset.mediaType !== mediaType) invalid("供应商返回的媒体类型不正确");
  let bytes: Uint8Array;
  let mimeType = asset.mimeType ?? "";
  if (asset.type === "url") {
    const result = await downloadAsset(asset.url, signal);
    bytes = result.bytes;
    const responseMimeType = result.mimeType.split(";")[0].trim().toLowerCase();
    mimeType = responseMimeType && responseMimeType !== "application/octet-stream" ? result.mimeType : mimeType;
  } else if (asset.type === "base64") {
    const data = /^data:([^;,]+);base64,([\s\S]+)$/.exec(asset.data);
    const content = (data?.[2] ?? asset.data).replace(/\s/g, "");
    if (content.length > Math.ceil(maxMediaSize / 3) * 4 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(content) || content.length % 4 === 1) invalid("生成结果的 base64 内容无效或超过 100 MB");
    bytes = Buffer.from(content, "base64");
    mimeType = data?.[1] ?? mimeType;
  } else if (asset.type === "binary" && ArrayBuffer.isView(asset.data) && asset.data.BYTES_PER_ELEMENT === 1) {
    bytes = asset.data;
  } else { return invalid("供应商返回了无效的媒体结果"); }
  if (!bytes.byteLength || bytes.byteLength > maxMediaSize) invalid("生成文件为空或超过 100 MB");
  mimeType = detectMimeType(bytes, mimeType);
  if (!mimeType.startsWith(`${mediaType}/`) || !mediaExtensions[mimeType]) invalid("生成结果不是支持的图片、视频或音频格式");
  return { bytes, mimeType };
}

function resumableAssets(assets: MediaAsset[], mediaType: "image" | "video" | "audio") {
  for (const asset of assets) {
    if (!asset || asset.mediaType !== mediaType || !["url", "base64", "binary"].includes(asset.type)) invalid("供应商返回的媒体类型不正确");
    if (asset.type === "url" && (typeof asset.url !== "string" || !/^https?:\/\//i.test(asset.url))) invalid("生成结果必须使用 HTTP 或 HTTPS 地址");
  }
  return assets.every(asset => asset.type === "url") ? assets.map(asset => {
    const value = asset as Extract<MediaAsset, { type: "url" }>;
    return { type: "url" as const, mediaType, url: value.url, ...(typeof value.mimeType === "string" ? { mimeType: value.mimeType } : {}) };
  }) : undefined;
}

async function prepareRequest<T>(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest,
  read: (cwd: string, reference: MediaReference, type: string, signal?: AbortSignal) => Promise<T>, signal?: AbortSignal) {
  // ACT: 仅向已适配引用映射的内置供应商传递，其他第三方适配器仍接收原有公共参数。
  const referenceOrder = mediaType === "video" && ["lumo", "apiMart", "metaso", "compshare"].includes(request.providerId) ? request.referenceOrder : undefined;
  if (referenceOrder) {
    const media = { image: request.images, video: request.videos, audio: request.audios };
    for (const [index, reference] of referenceOrder.entries()) {
      const available = reference.type === "text" || ("index" in reference
        ? Number.isSafeInteger(reference.index) && reference.index >= 0 && !!media[reference.type]?.[reference.index]
        : !!request[reference.type]);
      if (!available) invalid(`参考 ${index + 1} 指向的素材不存在，请重新选择引用`);
    }
    for (const match of request.prompt.matchAll(/\{\{ref (\d+)\}\}/g)) {
      if (!referenceOrder[Number(match[1]) - 1]) invalid(`引用标记 ${match[0]} 没有对应素材，请重新选择引用`);
    }
  }
  const references = async (items: MediaReference[] | undefined, type: string) => {
    if (!items?.length) return items ? [] : undefined;
    if (!directory) invalid("参考媒体需要工作目录");
    // ACT: 单次请求顺序处理引用，避免数十个参考媒体同时启动探测进程。
    const result: T[] = [];
    for (const item of items) result.push(await read(directory, item, type, signal));
    return result;
  };
  const images = await references(request.images, "image");
  if (mediaType === "audio") return {
    type: "audio" as const, model: request.modelId, text: request.prompt, images, audios: await references(request.audios, "audio"), other: request.other,
    voice: request.voice, speed: request.speed, volume: request.volume, pitch: request.pitch, language: request.language, format: request.format, sampleRate: request.sampleRate,
  };
  if (mediaType === "image") return { type: "image" as const, model: request.modelId, prompt: request.prompt, images, ratio: request.ratio, size: request.size, other: request.other };
  return {
    type: "video" as const, model: request.modelId, prompt: request.prompt, images, other: request.other,
    ...(referenceOrder ? { referenceOrder } : {}),
    videos: await references(request.videos, "video"), audios: await references(request.audios, "audio"),
    firstFrame: (await references(request.firstFrame ? [request.firstFrame] : undefined, "image"))?.[0],
    lastFrame: (await references(request.lastFrame ? [request.lastFrame] : undefined, "image"))?.[0],
    ratio: request.ratio, resolution: request.resolution, duration: request.duration, generateAudio: request.generateAudio, mode: request.mode,
  };
}

async function configuredProvider(request: MediaGenerationRequest, mediaType: "image" | "video" | "audio", signal?: AbortSignal, directory?: string,
  saveTaskData?: (data: ProviderTaskData) => Promise<void>, resume = false, modelRouteCipher?: string, ownerUserId?: string) {
  if (modelRouteCipher || (modelGateway.enabled() && request.providerId === gatewayMediaProviderId)) {
    const { route, upstream } = await modelGateway.resolve(mediaType, request.providerId, request.modelId, modelRouteCipher, request);
    let config = upstream.config;
    if (ownerUserId && route.providerId === hostedMediaProviderId) {
      const trustedUrl = typeof config.apiUrl === "string" && config.apiUrl.trim() ? config.apiUrl.trim().replace(/\/+$/, "") : "https://api.ideamine.cn/v1";
      if (upstream.source !== ideamineProviderSource || trustedUrl !== "https://api.ideamine.cn/v1") {
        throw Object.assign(new Error("算力汇托管路由须使用内置适配器及官方地址"), { status: 503 });
      }
      // 媒体同样只取子账号 Key；上游余额接口格式变动不阻断生成。
      config = { ...config, apiUrl: trustedUrl, apiKey: await hosting.getUserSubAccountKey(ownerUserId, signal) };
      // ACT(task-98)：媒体任务同样先按钱包自愈上游额度（失败不阻断，内部 60s 缓存）。
      await ensureUpstreamAligned(ownerUserId);
    }
    const provider = await loadMediaProviderSource(upstream.source, config, signal, undefined, directory, saveTaskData, upstream.cloud);
    return { provider, request: { ...request, providerId: provider.id, modelId: upstream.upstreamModelId }, usesBuiltinIdeamine: upstream.source === ideamineProviderSource };
  }
  const info = await getMediaProvider(request.providerId);
  if (!resume && !info.models.some(model => model.id === request.modelId && model.type === mediaType)) invalid("所选媒体模型不存在或类型不匹配，请重新选择");
  const configurations = record(conf.get("settings", {}).mediaProviderConfigs);
  const base = record(configurations[info.id]);
  const provider = await loadMediaProviderSource(info.source, base, signal, undefined, directory, saveTaskData);
  return { provider, request, usesBuiltinIdeamine: info.source === ideamineProviderSource };
}

async function preparePriceRequest(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(5000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const prepared = await prepareRequest(directory, mediaType, request, readPriceReference, combined);
    if (prepared.type === "video") delete prepared.referenceOrder;
    return prepared;
  }
  catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error("读取参考媒体信息超时，请稍后重试");
    throw error;
  }
}

export async function getMediaPrice(directory: string | undefined, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (modelGateway.enabled() && request.providerId === gatewayMediaProviderId) {
    const quote = await modelGateway.quoteRequest(mediaType, request.providerId, request.modelId, request);
    return { ...quote, price: `${quote.amount} ${quote.currency}`, tips: translateMessage("平台售价，按实际用量结算") };
  }
  const { provider } = await configuredProvider(request, mediaType, signal, directory);
  if (!provider.getPrice) return null;
  const prepared = await preparePriceRequest(directory, mediaType, request, signal);
  signal?.throwIfAborted();
  return getProviderPrice(provider, prepared);
}

export async function generateMedia(
  cwd: string,
  mediaType: "image" | "video" | "audio",
  request: MediaGenerationRequest,
  signal?: AbortSignal,
  task?: MediaGenerationTask,
): Promise<GeneratedMedia[]> {
  requireGenerationMode(task);
  // ACT(task-90 A′)：官方模型（providerId=multiTenant）在桌面 A′ 模式下转发到平台主机生成并取回本地；
  // 本地 provider（用户自己的 Key）完全不受影响，也不产生 Lumo 账本。
  if (!task && !modelGateway.enabled() && request.providerId === "multiTenant" && remoteHostSession()) {
    return generateMediaOnRemoteHost({ cwd, mediaType, request, signal });
  }
  const checkpoint = task?.checkpoint;
  let submitted = task?.resume === true || !!checkpoint?.providerData || checkpoint?.assetCount !== undefined || !!checkpoint?.files?.length;
  try {
    return await executeMedia(cwd, mediaType, request, signal, task, () => { submitted = true; });
  } catch (cause) {
    // ACT: 仅宿主确认尚未调用供应商的异常证明未提交；供应商错误码不能伪造此证据。
    if (submitted) throw cause;
    const failure = cause instanceof Error ? cause : new Error(String(cause));
    notSubmittedFailures.add(failure);
    throw failure;
  }
}

async function executeMedia(
  cwd: string,
  mediaType: "image" | "video" | "audio",
  request: MediaGenerationRequest,
  signal: AbortSignal | undefined,
  task: MediaGenerationTask | undefined,
  markSubmitted: () => void,
): Promise<GeneratedMedia[]> {
  signal?.throwIfAborted();
  if (!request.prompt.trim()) invalid("请输入生成提示词");
  const modelRouteCipher = task?.modelRouteCipher;
  const directory = await realpath(cwd);
  const outputDirectory = request.outputDirectory ?? "assets/generated";
  await resolveWorkspacePath(directory, outputDirectory, true);
  const checkpoint = task?.checkpoint;
  const saved = new Map<number, GeneratedMedia>();
  for (const file of checkpoint?.files ?? []) {
    const expected = join(outputDirectory, `${mediaType}${task!.taskId.replaceAll("-", "")}${file.index}.${mediaExtensions[file.mimeType]}`).replace(/\\/g, "/");
    if (file.path !== expected || file.mediaType !== mediaType) invalid("任务结果文件记录与原生成请求不匹配");
    const { path } = await resolveWorkspacePath(directory, file.path);
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size > maxMediaSize) invalid("任务结果文件已被修改，不能覆盖");
      const bytes = await readFile(path, { signal });
      if (createHash("sha256").update(bytes).digest("hex") !== file.hash) invalid("任务结果文件已被修改，不能覆盖");
      saved.set(file.index, { path: file.path, mimeType: file.mimeType, mediaType });
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  if (checkpoint?.assetCount && saved.size === checkpoint.assetCount && [...saved.keys()].every(index => index >= 0 && index < checkpoint.assetCount!)) {
    return Array.from({ length: checkpoint.assetCount }, (_, index) => saved.get(index)!);
  }
  let finish = () => {};
  const resumeAssets = async () => {
    const { provider } = await configuredProvider(request, mediaType, signal, directory, data => task!.save({ providerData: data }), true, modelRouteCipher, task?.ownerUserId);
    if (!checkpoint?.providerData || !provider.resumeTask) invalid("该任务没有可恢复的供应商凭据，不能重新提交生成");
    requireGenerationMode(task);
    finish();
    if (!modelRouteCipher) finish = beginGeneration(provider);
    // 恢复只使用已保存的凭据，不重新读取参考文件、预处理或提交生成。
    return provider.resumeTask(checkpoint.providerData);
  };
  const written: string[] = [];
  const result: GeneratedMedia[] = [];
  try {
    signal?.throwIfAborted();
    let assets: MediaAsset[] | undefined;
    if (task?.resume) {
      assets = checkpoint?.assets ?? await resumeAssets();
    } else {
      const { provider, request: upstreamRequest, usesBuiltinIdeamine } = await configuredProvider(request, mediaType, signal, directory,
        task ? data => task.save({ providerData: data }) : undefined, false, modelRouteCipher, task?.ownerUserId);
      const generate = mediaType === "image" ? provider.generateImage : mediaType === "video" ? provider.generateVideo : provider.generateAudio;
      if (typeof generate !== "function") invalid(t`此供应商不支持${translateMessage({ image: "图片", video: "视频", audio: "音频" }[mediaType])}生成`);
      const rules = Array.isArray(provider.rules) ? provider.rules : [];
      if (provider.id !== "lumo" && rules.some(rule => rule.field === "apiKey")
        && (typeof provider.config.apiKey !== "string" || !provider.config.apiKey.trim())) {
        // ACT(product 2026-12-14)：账随模型来源走——选的是本地模型就必须用用户自己的 Key，
        // 文案要说清「自己的 Key」并给出切官方模型的出路，不能只说「请配置 API Key」。
        invalid(`当前使用的是你自己的渠道模型（${provider.label}），需要你自己的 API Key：请到 设置 → 模型 → ${provider.label} 填写；或改用官方模型（消耗 Lumo 余额）。`);
      }
      if (mediaType === "video" && usesBuiltinIdeamine && (upstreamRequest.images?.length || upstreamRequest.videos?.length
        || upstreamRequest.audios?.length || upstreamRequest.firstFrame || upstreamRequest.lastFrame)) {
        invalid("当前算力汇视频适配器尚未接通本地参考素材，请选择支持参考素材的模型");
      }
      const { type, ...parameters } = await prepareRequest(directory, mediaType, upstreamRequest, readReference, signal);
      signal?.throwIfAborted();
      requireGenerationMode(task);
      if (!modelRouteCipher) finish = beginGeneration(provider);
      markSubmitted();
      assets = type === "audio" ? await provider.generateAudio!(parameters as AudioRequest)
        : type === "image" ? await provider.generateImage!(parameters as ImageRequest) : await provider.generateVideo!(parameters as VideoRequest);
    }
    if (!Array.isArray(assets) || !assets.length) invalid("供应商未返回生成结果");
    if (checkpoint?.assetCount !== undefined && checkpoint.assetCount !== assets.length) invalid("恢复任务的结果数量发生变化");
    // ACT: 只持久化下载地址；二进制直接落盘，避免把大媒体复制进任务 JSON。未落盘部分由 resumeTask 重新取回。
    await task?.save({ assetCount: assets.length, assets: resumableAssets(assets, mediaType) });
    let refreshed = false;
    for (let index = 0; index < assets.length; index++) {
      signal?.throwIfAborted();
      const existing = saved.get(index);
      if (existing) { result.push(existing); continue; }
      let content: Awaited<ReturnType<typeof assetBytes>>;
      try { content = await assetBytes(assets[index]!, mediaType, signal); }
      catch (cause) {
        if (refreshed || !checkpoint?.providerData || (cause as { code?: string } | null)?.code !== "MEDIA_ASSET_URL_EXPIRED") throw cause;
        // 下载地址过期时只重新查询原任务一次，不重提生成，也不无限重试同一失效地址。
        assets = await resumeAssets();
        refreshed = true;
        if (!Array.isArray(assets) || assets.length !== checkpoint.assetCount) invalid("恢复任务的结果数量发生变化");
        await task!.save({ assets: resumableAssets(assets, mediaType) });
        content = await assetBytes(assets[index]!, mediaType, signal);
      }
      const { bytes, mimeType } = content;
      signal?.throwIfAborted();
      const output = await resolveWorkspacePath(directory, outputDirectory, true);
      const release = lockWorkspaceFiles([output.path]);
      try {
        await mkdir(output.path, { recursive: true });
        const file = join(outputDirectory, `${mediaType}${task ? `${task.taskId.replaceAll("-", "")}${index}` : crypto.randomUUID()}.${mediaExtensions[mimeType]}`);
        const { path } = await resolveWorkspacePath(directory, file);
        const outputFile = { path: relative(directory, path).replace(/\\/g, "/"), mimeType, mediaType };
        if (task) {
          const fileRecord = { ...outputFile, index, hash: createHash("sha256").update(bytes).digest("hex") };
          await task.save({ files: [...(checkpoint?.files ?? []).filter(item => item.index !== index), fileRecord] });
        }
        signal?.throwIfAborted();
        await writeWorkspaceFile(path, bytes, true);
        written.push(path);
        result.push(outputFile);
      } finally { release(); }
    }
    signal?.throwIfAborted();
    return result;
  } catch (err) {
    // ACT: 只回滚本次创建的文件，保留目录中已有的节点资源。
    if (!task && !modelRouteCipher) await Promise.all(written.map(path => unlink(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; })));
    throw err;
  } finally { finish(); }
}
