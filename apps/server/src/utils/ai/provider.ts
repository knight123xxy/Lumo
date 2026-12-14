import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { getSupportedThinkingLevels, type KnownApi, type Model, type ThinkingLevelMap } from "@earendil-works/pi-ai";
import { defaultThinkingLevels, thinkingLevels, type ThinkingLevel } from "@/lib/modelReasoning";
import conf from "@/utils/conf";
import { findModelContextLimits } from "@/utils/ai/modelContextLimits";
import { validateHeaderName, validateHeaderValue } from "node:http";
import { z } from "zod";

export const providerHeadersSchema = z.record(
  z.string().refine(name => {
    try { validateHeaderName(name); return true; } catch { return false; }
  }, "请求头名称无效"),
  z.string().refine(value => {
    try { validateHeaderValue("header", value); return true; } catch { return false; }
  }, "请求头值包含无效字符"),
).refine(headers => new Set(Object.keys(headers).map(name => name.toLowerCase())).size === Object.keys(headers).length,
  "请求头名称不能重复（不区分大小写）");

export function getProviderBaseUrl(apiUrl: string, protocol: string) {
  const url = new URL(apiUrl);
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  // Anthropic SDK 自带 /v1/messages；兼容旧配置中的 /v1，同时保留网关路径前缀。
  if (protocol === "anthropic-messages") url.pathname = url.pathname.replace(/\/v1$/, "") || "/";
  else if (url.pathname === "/") url.pathname = "/v1";
  return url.href.replace(/\/+$/, "");
}

export const reasoningEffortsSchema = z.union([
  z.literal(false),
  z.partialRecord(z.enum(thinkingLevels), z.string().min(1).refine(value => value.trim() === value, "接口值不能包含首尾空白").nullable())
    .refine(value => Object.entries(value).every(([level, wire]) => level === "off" || typeof wire === "string"), "仅关闭档位可省略接口值")
    .refine(value => Object.keys(value).some(level => level !== "off"), "请至少声明一个推理档位"),
]);

export const providerSchema = z.object({
  apiUrl: z.url({ protocol: /^https?$/ }),
  apiKey: z.string(),
  headers: providerHeadersSchema.optional(),
  protocol: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]),
  maxRequestImageBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  maxRequestBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  models: z.array(z.object({
    id: z.string(), label: z.string(),
    // ACT(task-85)：模型输入能力。声明 `["text"]` 的模型读到图片时由 SDK 给出明确提示（不把图片发给上游）；
    // 未声明时按历史行为放行（自定义供应商可能自带视觉模型），内置算力汇文本供应商按 id 白名单收敛。
    input: z.array(z.enum(["text", "image"])).min(1).optional(),
    contextWindow: z.number().int().positive().optional(),
    maxOutputTokens: z.number().int().positive().optional(),
    reasoningEfforts: reasoningEffortsSchema.optional(),
  })),
});

export const accountProviderSchema = providerSchema.extend({
  id: z.enum(["Lumo", "lumo"]), label: z.string().min(1), apiKey: z.literal(""),
  token: z.string().trim().min(1).max(16384).optional(),
  icon: z.string().optional(), version: z.string().optional(),
});

/**
 * ACT(task-74)：旧版文本 seed 曾用 id `ideamine` 写进 settings.customProviders（现为 `ideamineText`），
 * 同步只 upsert 不清理旧 id，导致设置页文本 tab 顶层出现一条「13 个模型但全无 type」的残留供应商。
 * 保守归档：仅当 `ideamineText` 存在、且该条模型**全部没有 type 字段**时，移到
 * settings.customProvidersRetired（保留可回溯），不动用户自建供应商。
 */
type StoredProvider = {
  id?: unknown; label?: unknown; apiKey?: unknown; apiUrl?: unknown; protocol?: unknown;
  models?: { type?: unknown }[];
};

function sameOrigin(left: unknown, right: unknown) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const origin = (value: string) => {
    try { return new URL(value).origin; } catch { return value.trim().replace(/\/+$/, ""); }
  };
  return origin(left) === origin(right);
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * ACT(task-90)：旧版文本供应商 id `ideamine` 被归档时，它的 apiKey 不会被新 id `ideamineText` 继承，
 * 升级用户会「有 Key 却没配上」→ 所有文本请求 401（表现是泛化的「模型请求失败」）。
 * 归档前把仍在使用的旧 provider 凭证（apiKey/apiUrl/protocol）继承给新 provider。
 */
function inheritCredential(current: StoredProvider | undefined, legacy: StoredProvider) {
  if (!current || text(current.apiKey) || !text(legacy.apiKey)) return false;
  if (!sameOrigin(current.apiUrl ?? "", legacy.apiUrl ?? "")) return false;
  current.apiKey = legacy.apiKey;
  if (!text(current.apiUrl) && text(legacy.apiUrl)) current.apiUrl = legacy.apiUrl;
  if (!text(current.protocol) && text(legacy.protocol)) current.protocol = legacy.protocol;
  return true;
}

export function archiveLegacyTextProvider(): boolean {
  try {
    const settings = conf.get("settings", {}) as Record<string, unknown> & { customProviders?: unknown[]; customProvidersRetired?: unknown[] };
    const providers = Array.isArray(settings.customProviders) ? settings.customProviders as StoredProvider[] : [];
    const current = providers.find(item => item?.id === "ideamineText");
    const legacy = providers.find(item => item?.id === "ideamine"
      && Array.isArray(item.models) && item.models.length > 0
      && item.models.every(model => !model || typeof model.type !== "string" || !model.type));
    if (!current || !legacy) return false;
    const inherited = inheritCredential(current, legacy);
    settings.customProviders = providers.filter(item => item !== legacy);
    settings.customProvidersRetired = [...(Array.isArray(settings.customProvidersRetired) ? settings.customProvidersRetired : []), legacy];
    conf.set("settings", settings);
    console.info(`[provider] 已归档旧版文本供应商残留 ideamine → settings.customProvidersRetired${inherited ? "（已把 API Key 继承给 ideamineText）" : ""}`);
    return true;
  } catch (error) {
    console.warn("[provider] 旧版文本供应商归档失败，保留用户设置", error);
    return false;
  }
}

/**
 * ACT(task-90)：升级用户的文本 Key 可能只留在 customProvidersRetired（历史归档）里，而 active 供应商 apiKey 为空。
 * 每次启动做一次自愈：active 文本 provider 缺 Key 时，从同源（apiUrl 同 origin）的 retired provider 恢复 Key。
 * 返回被恢复的 provider id，调用方负责记日志。
 */
export function healTextProviderCredentials(): string[] {
  try {
    const settings = conf.get("settings", {}) as Record<string, unknown> & { customProviders?: unknown[]; customProvidersRetired?: unknown[] };
    const providers = Array.isArray(settings.customProviders) ? settings.customProviders as StoredProvider[] : [];
    const retired = Array.isArray(settings.customProvidersRetired) ? settings.customProvidersRetired as StoredProvider[] : [];
    if (!providers.length || !retired.length) return [];
    const healed: string[] = [];
    for (const provider of providers) {
      if (text(provider.apiKey)) continue;
      const donor = retired.find(item => text(item.apiKey) && sameOrigin(provider.apiUrl ?? "", item.apiUrl ?? ""));
      if (!donor) continue;
      provider.apiKey = donor.apiKey;
      if (!text(provider.apiUrl) && text(donor.apiUrl)) provider.apiUrl = donor.apiUrl;
      if (!text(provider.protocol) && text(donor.protocol)) provider.protocol = donor.protocol;
      healed.push(text(provider.id) || "(unknown)");
    }
    if (healed.length) conf.set("settings", settings);
    return healed;
  } catch (error) {
    console.warn("[provider] 文本供应商 Key 自愈失败，保留用户设置", error);
    return [];
  }
}

export function getAccountToken() {
  const account = conf.get("settings", {}).lumoAccount as { token?: unknown } | null | undefined;
  return typeof account?.token === "string" ? account.token.trim() : "";
}

export function getAccountProvider() {
  const accountToken = getAccountToken();
  const parsed = accountProviderSchema.safeParse(conf.get("settings", {}).lumoProvider);
  return accountToken && parsed.success && parsed.data.token ? { ...parsed.data, apiKey: parsed.data.token } : undefined;
}

export function getConfiguredProviders() {
  const providers = conf.get("settings", {}).customProviders;
  const account = getAccountProvider();
  return [...(account ? [account] : []), ...(Array.isArray(providers) ? providers.filter(item => typeof item?.id !== "string" || item.id.toLowerCase() !== "lumo") : [])];
}

const builtinModels: Model<KnownApi>[] = getBuiltinProviders().flatMap(provider => getBuiltinModels(provider));

export function getModelReasoning(providerId: string, model: z.infer<typeof providerSchema>["models"][number], protocol: string) {
  const matches = builtinModels.filter(item => item.id === model.id);
  const base = matches.find(item => item.provider.toLowerCase() === providerId.toLowerCase() && item.api === protocol);
  const candidates = base ? [base] : matches;
  const efforts = model.reasoningEfforts;
  const supported = candidates.map(item => item.reasoning ? getSupportedThinkingLevels(item) : []);
  const wireValue = (item: Model<KnownApi>, level: ThinkingLevel) => item.thinkingLevelMap?.[level] ?? (level === "off" ? undefined : level);
  // ACT: 中转站仅继承同 ID 模型共同支持且接口值一致的档位，不猜别名或取能力全集。
  const inheritedLevels: ThinkingLevel[] = candidates.length
    ? thinkingLevels.filter(level => candidates.every((item, index) => supported[index]!.includes(level)
      && wireValue(item, level) === wireValue(candidates[0]!, level)))
    // ACT: 目录未知不等于禁用，保留旧版低中高；额外档位由模型显式声明。
    : [...defaultThinkingLevels];
  const reasoningLevels = efforts === false ? [] : efforts
    ? thinkingLevels.filter(level => Object.hasOwn(efforts, level))
    : inheritedLevels;
  const reasoning = reasoningLevels.length > 0;
  const thinkingLevelMap: ThinkingLevelMap = {};
  for (const level of thinkingLevels) {
    if (!reasoningLevels.includes(level)) { thinkingLevelMap[level] = null; continue; }
    const wire = efforts ? efforts[level] : candidates[0] ? wireValue(candidates[0], level) : level;
    if (wire != null) thinkingLevelMap[level] = wire;
  }
  // ACT: 显式接口值声明使用 Anthropic effort 协议，避免 SDK 将映射值改为 token 预算。
  const compat = protocol === "anthropic-messages" && efforts
    ? { ...base?.compat, forceAdaptiveThinking: true, supportsMidConvoEffort: false }
    : base?.compat;
  return { reasoning, thinkingLevelMap, reasoningLevels, compat };
}

export function getModelLimits(providerId: string, model: z.infer<typeof providerSchema>["models"][number]) {
  const limits = findModelContextLimits(model.id);
  if (limits) return { contextWindow: limits.contextWindow, maxTokens: limits.maxTokens };
  if (model.contextWindow != null && model.maxOutputTokens != null) {
    return { contextWindow: model.contextWindow, maxTokens: model.maxOutputTokens };
  }
  const matches = builtinModels.filter(item => item.id === model.id);
  const exact = matches.find(item => item.provider === providerId);
  const candidates = exact ? [exact] : matches;
  // ACT: 只精确匹配 ID；跨供应商同名参数逐项一致才采用，不猜别名。
  const contextWindow = candidates.every(item => item.contextWindow === candidates[0]?.contextWindow) ? candidates[0]?.contextWindow : undefined;
  const maxTokens = candidates.every(item => item.maxTokens === candidates[0]?.maxTokens) ? candidates[0]?.maxTokens : undefined;
  return {
    contextWindow: model.contextWindow ?? contextWindow ?? 262144,
    maxTokens: model.maxOutputTokens ?? maxTokens ?? 32768,
  };
}
