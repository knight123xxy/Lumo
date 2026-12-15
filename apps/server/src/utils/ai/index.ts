import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import type { AssistantMessage, Context, Model, Tool } from "@earendil-works/pi-ai";
import { z } from "zod";
import { readReference } from "@/utils/media/generation";
import { createFileTransport, getUnsupportedFileText, type FileProvider } from "@/utils/ai/files";
import { getRequestFiles } from "@/utils/ai/requestFiles";
import { readFile, stat } from "@lumo/file";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { getReadableFileMimeType } from "@/lib/documentFormats";
import { readDocument } from "@/utils/documents";
import { getConfiguredProviders, getModelLimits, getModelReasoning, getProviderBaseUrl, providerSchema } from "@/utils/ai/provider";
import { modelGateway, requireDirectModelAccess } from "@/utils/multiTenant/gateway";
import { createBillingUsageTracker } from "@/utils/ai/billingUsage";
import { hosting } from "@/utils/channel";
import { currentIdentity } from "@/utils/multiTenant/context";
import { ensureUpstreamAligned } from "@/utils/multiTenant/alignment";
import { readOfficialTextModels } from "@/utils/remoteHost";

// ACT: 平台文本线路复用用户托管子账号额度，用户侧仍只扣 Lumo 钱包。
const hostedTextProviderId = "ideamineText";

export { fetchProviderModels } from "@/utils/ai/models";
export { accountProviderSchema, getAccountProvider, getAccountToken, getConfiguredProviders, getModelLimits, getModelReasoning, providerSchema, reasoningEffortsSchema } from "@/utils/ai/provider";

// task-85：内置算力汇文本供应商里支持图片输入的模型（2026-12-14 用用户自己的 key 实测 200）。
// 平台模式（multiTenant 子账号 default 组）上游没有这些模型的路由，暂不接入；详见 task-85 说明。
const ideamineVisionModelIds = new Set(["gemini-3.8-flash", "claude-fable-5-2"]);
// ACT：平台官方视觉模型（产品指定，实测可看图）；只对这个 modelId 生效，不扩到其它 deepseek 模型。
const platformVisionModelIds = new Set(["deepseek-v4-flash-vision-exp"]);

/**
 * 解析模型的输入能力：优先用模型自带 input 声明；内置算力汇文本供应商按 id 白名单兜底
 * （老安装的 settings.customProviders 里模型对象没有 input，合并时 existing 会覆盖 seed 字段）。
 * 其它自定义供应商未声明时保持历史行为 ["text","image"]。
 */
export function resolveModelInput(model: { id: string; input?: ("text" | "image")[] }, providerId: string): ("text" | "image")[] {
  if (model.input?.length) return model.input;
  if (providerId === "multiTenant") return platformVisionModelIds.has(model.id) ? ["text", "image"] : ["text"];
  if (providerId === "ideamineText") return ideamineVisionModelIds.has(model.id) ? ["text", "image"] : ["text"];
  return ["text", "image"];
}

export async function getConfiguredModel(providerId: string, modelId: string) {
  // 只有网关模型（multiTenant）才解析平台路由；本地 provider 仍读本地配置。
  const execution = modelGateway.enabled() && providerId === "multiTenant" ? await modelGateway.resolve("text", providerId, modelId) : undefined;
  const resolved = execution?.upstream;
  const parsed = providerSchema.safeParse(resolved?.provider ?? getConfiguredProviders().find(item => item?.id === providerId));
  if (!parsed.success) {
    const official = providerId.toLowerCase() === "lumo";
    throw Object.assign(new Error(official ? "请先登录 算力汇 账号并刷新供应商" : "请先在设置中配置模型供应商"), { status: official ? 401 : 400 });
  }
  const provider = parsed.data;
  const actor = currentIdentity();
  if (execution && actor?.role === "user" && execution.route.providerId === hostedTextProviderId) {
    try {
      provider.apiKey = await hosting.getUserSubAccountKey(actor.id);
      // ACT(task-98)：上游额度低于钱包时先自愈（失败不阻断；内部 60s 缓存，避免每次请求都打上游）。
      await ensureUpstreamAligned(actor.id);
    } catch (error) {
      // ACT: 托管凭据不可用时允许管理员配置的平台 Key 兜底；两者都没有才拒绝。
      // 错误按原因分开说，用户能判断该找谁；上游原始信息只进日志，不暴露给用户。
      if (!provider.apiKey.trim()) {
        const status = (error as { status?: number } | null)?.status;
        console.error("Lumo 上游算力凭据获取失败：", error instanceof Error ? error.message : String(error));
        throw Object.assign(new Error(status === 404
          ? "你的算力汇子账号未创建，请联系管理员开通"
          : status === 401 || status === 403
            ? "平台凭据配置异常（管理员权限不匹配），请联系管理员"
            : "Lumo 上游算力凭据暂不可用，请稍后重试"), { status: 503 });
      }
    }
  }
  const model = resolved?.model ?? provider.models.find(item => item.id === modelId);
  if (!model) throw Object.assign(new Error("所选模型不存在，请重新选择"), { status: 400 });
  const baseUrl = getProviderBaseUrl(provider.apiUrl, provider.protocol);
  const upstreamProviderId = execution?.route.providerId ?? providerId;
  const limits = getModelLimits(upstreamProviderId, model);
  return {
    provider,
    model: { ...model, label: execution?.route.label ?? model.label, ...getModelReasoning(upstreamProviderId, model, provider.protocol), contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens },
    baseUrl, execution, route: execution?.route, revision: execution?.revision, publicProviderId: providerId, publicModelId: modelId,
  };
}

export type ConfiguredModel = Awaited<ReturnType<typeof getConfiguredModel>>;

export async function listAiModels() {
  // ACT: 与媒体目录同一问题——以前登录后直接 return 网关目录，本地文本 provider（ideamineText 等）被整体替代。
  // 现在网关优先 + 本地补齐（本地模型 id 与平台路由 id 不冲突）。
  const gateway = modelGateway.enabled() ? await modelGateway.catalog(["text"]).catch(() => []) : [];
  const local = readLocalAiModels();
  // ACT(task-90 A′)：桌面端登录 Lumo 后，官方文本模型从平台主机拉取；本地内置「算力汇（文本）」不再展示。
  const official = gateway.length ? [] : await readOfficialTextModels().catch(() => []);
  if (official.length) return [...official, ...local.filter(model => !["ideamineText", "lumo", "multiTenant"].includes(model.providerId))];
  if (!gateway.length) return local;
  const seen = new Set(gateway.map(model => `${model.providerId}/${model.modelId}`));
  // ACT(product 2026-12-14)：平台目录存在时不再暴露本地内置「算力汇（文本）」，只保留用户自己添加的渠道。
  const builtinLocal = new Set(["ideamineText", "ideamine", "lumo"]);
  // ACT(task-90)：网关目录补 input 能力（路由 schema 没有能力字段），客户端据此决定能否附图。
  return [...gateway.map(model => ({ ...model, providerLabel: "Lumo", input: resolveModelInput({ id: model.modelId }, "multiTenant") })),
    ...local.filter(model => !seen.has(`${model.providerId}/${model.modelId}`) && !builtinLocal.has(model.providerId))];
}

function readLocalAiModels() {
  return getConfiguredProviders().flatMap(item => {
    const parsed = providerSchema.extend({ id: z.string().min(1), label: z.string() }).safeParse(item);
    if (!parsed.success) return [];
    const provider = parsed.data;
    return provider.models.filter(model => model.id.trim()).map(model => {
      const limits = getModelLimits(provider.id, model);
      return {
        providerId: provider.id, providerLabel: provider.label, protocol: provider.protocol, modelId: model.id, label: model.label,
        contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens,
        reasoningLevels: getModelReasoning(provider.id, model, provider.protocol).reasoningLevels,
      };
    });
  });
}

/**
 * ACT(task-90)：以前所有模型失败都被压成「模型请求失败，请稍后重试」，用户和我们都没法排查。
 * 这里按上游错误特征给出可操作文案；原始 message 只写日志（截断、脱敏），不直接展示给用户。
 */
export function describeModelFailure(raw: string | undefined): string {
  const message = typeof raw === "string" ? raw.trim() : "";
  if (!message) return "模型请求失败，请稍后重试";
  const match = (pattern: RegExp) => pattern.test(message);
  if (match(/invalid (?:x-)?api[-_ ]?key|invalid token|incorrect api key|unauthorized|401\b|authentication|凭据|未配置.*(?:api ?key|令牌)|登录已失效/i)) {
    return "上游凭据无效或未配置，请在设置里检查 API Key";
  }
  if (match(/insufficient|quota|402\b|余额不足|额度不足|exceeded your current quota/i)) {
    return "上游额度不足，请充值后重试";
  }
  if (match(/forbidden|403\b|permission denied|access denied|no permission|not allowed|无权限|未授权|权限不足/i)) {
    return "上游拒绝访问（Key 权限或分组不正确）";
  }
  if (match(/model[^.]*not (?:found|exist)|404\b|does not exist|model_not_found|模型不存在|不提供此模型|模型已停用|路由.*(?:不存在|停用)|平台模型不存在/i)) {
    return "模型不存在，或该供应商不提供此模型";
  }
  if (match(/rate\s*limit|429\b|too many requests|限流|频率限制|请求过于频繁/i)) return "上游限流，请稍后重试";
  if (match(/no available channel|无可用渠道|暂无可用渠道|渠道不可用|503\b|service unavailable|bad gateway|502\b|gateway timeout|504\b/i)) {
    return "该模型上游暂无可用渠道，请稍后重试或换模型";
  }
  if (match(/context[^.]*(?:length|window)|maximum context/i)) return "内容超出模型上下文长度，请精简后重试";
  if (match(/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket hang up/i)) {
    return "无法连接上游，请检查网络或供应商地址";
  }
  if (match(/timeout|timed out|aborted/i)) return "请求上游超时，请稍后重试";
  return "模型请求失败，请稍后重试";
}

function logModelFailure(raw: string) {
  const sanitized = raw.replace(/(Bearer\s+)[^\s"'<>]+/gi, "$1••••••").slice(0, 500);
  console.warn(`[model] 请求失败（原始原因）：${sanitized}`);
}

export function publicAiMessage(configured: ConfiguredModel, message: AssistantMessage, usageKnown = true) {
  if (!configured.route) return message;
  if (message.errorMessage) logModelFailure(message.errorMessage);
  const priceQuote = usageKnown && configured.execution ? modelGateway.quote(configured.execution, message.usage) : undefined;
  return {
    role: message.role, content: message.content, api: message.api,
    provider: configured.publicProviderId, model: configured.publicModelId,
    usage: {
      input: message.usage.input, output: message.usage.output, cacheRead: message.usage.cacheRead,
      cacheWrite: message.usage.cacheWrite, totalTokens: message.usage.totalTokens,
      // ACT: SDK cost 默认按美元解释；平台报价单独携带币种和精确金额，不将它伪装成上游 cost 或结算记录。
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: message.stopReason, timestamp: message.timestamp,
    ...(message.providerThinkingLevel === undefined ? {} : { providerThinkingLevel: message.providerThinkingLevel }),
    usageKnown,
    modelRouteRevision: configured.revision,
    ...(message.errorMessage ? { errorMessage: describeModelFailure(message.errorMessage) } : {}),
    ...(priceQuote ? { priceQuote: { ...priceQuote, routeRevision: configured.revision } } : {}),
  };
}

const aiApis = {
  "openai-completions": openAICompletionsApi(),
  "openai-responses": openAIResponsesApi(),
  "anthropic-messages": anthropicMessagesApi(),
};

export const aiReferenceSchema = z.discriminatedUnion("dataType", [
  z.object({ dataType: z.literal("STRING"), value: z.string().max(1000000) }),
  z.object({ dataType: z.literal("IMAGE"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().startsWith("image/") }) }),
  z.object({ dataType: z.literal("VIDEO"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().startsWith("video/") }) }),
  z.object({ dataType: z.literal("FILE"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().min(1).max(128) }) }),
]);

export async function readAiReferences(
  directory: string | undefined,
  references: z.infer<typeof aiReferenceSchema>[],
  signal?: AbortSignal,
  provider?: FileProvider,
) {
  return Promise.all(references.map(async (item) => {
    signal?.throwIfAborted();
    if (item.dataType === "STRING") return { dataType: item.dataType, value: item.value };
    if (!directory) throw Object.assign(new Error("文件参考需要工作目录"), { status: 400 });
    if (item.dataType === "FILE") {
      if (!getReadableFileMimeType(item.value.url, item.value.mimeType)) throw Object.assign(new Error("不支持此参考文件格式"), { status: 400 });
      const { path } = await resolveWorkspacePath(directory, item.value.url);
      const info = await stat(path);
      if (!info.isFile() || info.size > 100 * 1024 * 1024) throw Object.assign(new Error("参考文档须为不超过 100 MB 的文件"), { status: 400 });
      const content = await readDocument(item.value.url, await readFile(path, { signal }), item.value.mimeType);
      signal?.throwIfAborted();
      return { dataType: "STRING" as const, value: `参考文档：${item.value.url}\n${content.toString("utf8")}` };
    }
    const unsupported = provider && getUnsupportedFileText(provider, { path: item.value.url, mimeType: item.value.mimeType });
    if (unsupported) return { dataType: "STRING" as const, value: unsupported };
    const media = await readReference(directory, { path: item.value.url, mimeType: item.value.mimeType }, item.dataType.toLowerCase(), signal);
    return { dataType: item.dataType, value: `data:${media.mimeType};base64,${media.data}` };
  }));
}

export function referenceContent(protocol: string, prompt: string, references: Awaited<ReturnType<typeof readAiReferences>>, referenceOffset = 0) {
  const textPart = (text: string) => ({ type: protocol === "openai-responses" ? "input_text" : "text", text });
  const content: object[] = [textPart(prompt)];
  references.forEach((item, index) => {
    content.push(textPart(`{{ref ${referenceOffset + index + 1}}}${item.dataType === "STRING" ? `\n${item.value}` : ""}`));
    if (item.dataType === "STRING") return;
    if (protocol === "openai-completions") {
      content.push(item.dataType === "IMAGE"
        ? { type: "image_url", image_url: { url: item.value } }
        : { type: "video_url", video_url: { url: item.value } });
    } else if (protocol === "openai-responses") {
      const extension = item.value.slice(11, item.value.indexOf(";")).replace("quicktime", "mov");
      content.push(item.dataType === "IMAGE"
        ? { type: "input_image", image_url: item.value, detail: "auto" }
        : { type: "input_file", filename: `reference${referenceOffset + index + 1}.${extension}`, file_data: item.value });
    } else {
      const separator = item.value.indexOf(",");
      content.push({
        type: item.dataType === "IMAGE" ? "image" : "document",
        source: { type: "base64", media_type: item.value.slice(5, item.value.indexOf(";")), data: item.value.slice(separator + 1) },
      });
    }
  });
  return content;
}

const jsonValueSchema = JSON.stringify({ anyOf: [
  { type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" },
  { type: "array", items: {} }, { type: "object", propertyNames: { type: "string" }, additionalProperties: {} },
] });

function stripRefs(value: unknown, refs: Set<unknown>): unknown {
  if (Array.isArray(value)) return value.map(item => stripRefs(item, refs));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (key === "$ref" && refs.has(item)) return [];
    const next = stripRefs(item, refs);
    // draft-07 带说明的引用写成 allOf:[{$ref}]，去掉引用后整项等价于任意值。
    return key === "allOf" && JSON.stringify(next) === "[{}]" ? [] : [[key, next]];
  }));
}

// ACT: z.json() 生成递归 $ref，部分本地引擎（如 LM Studio 的 llama.cpp）按参数拆分 schema 后无法解析根定义。
// 仅把与 z.json() 输出逐字一致的“任意 JSON 值”定义替换为等价的 {}；其他递归结构保持原样，Zod 输出格式变化时不再匹配并原样发送。
export function portableTools(tools?: Tool[]) {
  return tools?.map(tool => {
    const refs = new Set<string>();
    for (const key of ["$defs", "definitions"]) {
      const definitions = (tool.parameters as Record<string, unknown>)[key];
      if (typeof definitions !== "object" || definitions === null) continue;
      for (const [name, definition] of Object.entries(definitions)) {
        const ref = `#/${key}/${name}`;
        if (JSON.stringify(stripRefs(definition, new Set([ref]))) === jsonValueSchema) refs.add(ref);
      }
    }
    if (!refs.size) return tool;
    const parameters = stripRefs(tool.parameters, refs) as Record<string, Record<string, unknown> | undefined>;
    for (const key of ["$defs", "definitions"]) {
      const definitions = parameters[key];
      if (!definitions) continue;
      for (const name of Object.keys(definitions)) if (refs.has(`#/${key}/${name}`)) delete definitions[name];
      if (!Object.keys(definitions).length) delete parameters[key];
    }
    return { ...tool, parameters: parameters as unknown as Tool["parameters"] };
  });
}

export function streamAi(
  configured: ConfiguredModel,
  context: Context,
  signal: AbortSignal,
  references: Awaited<ReturnType<typeof readAiReferences>> = [],
) {
  const { provider, model: configuredModel, baseUrl } = configured;
  const model: Model<typeof provider.protocol> = {
    id: configuredModel.id, name: configuredModel.label, provider: "lumo", api: provider.protocol, baseUrl,
    // ACT(task-90)：平台模式按路由白名单声明视觉能力（目前只有产品指定的视觉模型），其余平台模型仍按文本；
    // 本地模式按模型真实能力。白名单之外的平台模型不会把图片发给上游。
    reasoning: false, input: resolveModelInput(configuredModel, configured.publicProviderId),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: configuredModel.contextWindow,
    maxTokens: configuredModel.maxOutputTokens,
  };
  const usageTracker = createBillingUsageTracker(provider.protocol);
  const files = createFileTransport({ ...provider, apiUrl: baseUrl }, {
    signal, ...(configured.route ? { fetch: usageTracker.fetch(globalThis.fetch) } : {}),
  });
  const requestContext = configured.route ? {
    ...context,
    messages: context.messages.map(message => message.role === "assistant"
      && message.provider === configured.publicProviderId && message.model === configured.publicModelId
      && (message as AssistantMessage & { modelRouteRevision?: unknown }).modelRouteRevision === configured.revision
      // ACT: 对外只留逻辑身份；同一路由版本进入 SDK 时恢复内部身份，避免工具循环误判跨模型而丢弃推理签名。
      ? { ...message, provider: model.provider, model: model.id } : message),
  } : context;
  const stream = aiApis[provider.protocol].streamSimple(model, { ...requestContext, tools: portableTools(context.tools) }, {
    apiKey: provider.apiKey,
    headers: provider.headers,
    signal,
    ...(configured.route ? { maxTokens: configuredModel.maxOutputTokens } : {}),
    // 此入口没有 AgentSession，仅重试尚未交付响应的请求，已输出的流不能直接拼接重放。
    maxRetries: configured.route ? 0 : 3,
    fetch: Object.assign((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (!configured.execution) requireDirectModelAccess();
      return files.fetch(input, init);
    }, files.fetch),
    onPayload: async (payload) => {
      let body = payload as Record<string, unknown>;
      if (references.length) {
        const field = provider.protocol === "openai-responses" ? "input" : "messages";
        const messages = body[field] as { role: string; content: unknown }[];
        // ACT: 后续 Anthropic 工具结果也使用 user 角色，附件只补充到最初的输入。
        const firstUser = messages.findIndex(message => message.role === "user");
        const attachmentContent = referenceContent(provider.protocol, "", references).slice(1);
        body = { ...body, [field]: messages.map((message, index) => index === firstUser
          ? { ...message, content: [
            ...(Array.isArray(message.content) ? message.content : referenceContent(provider.protocol, String(message.content ?? ""), [])),
            ...attachmentContent,
          ] }
          : message) };
      }
      await files.prepare(body);
      const imageBytes = getRequestFiles(body).filter(file => file.mimeType.toLowerCase().startsWith("image/")).reduce((sum, file) => sum + file.inlineBytes, 0);
      if (imageBytes > (provider.maxRequestImageBytes ?? 20 * 1024 * 1024)
        || Buffer.byteLength(JSON.stringify(body), "utf8") > (provider.maxRequestBytes ?? 32 * 1024 * 1024)) {
        throw new Error("模型请求超过附件或请求体字节预算，请减少附件或上下文后重试");
      }
      return body;
    },
  });
  return Object.assign(stream, {
    billingUsage: usageTracker.usage,
    upstreamSubmitted: usageTracker.submitted,
    upstreamRejected: usageTracker.rejected,
  });
}
