import axios from "axios";
import { normalizeLocale } from "@lumo/i18n";
import { computed, nextTick, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { getNodeModelKey, invalidateNodeModels, readNodeModels, subscribeNodeModels } from "@lumo/nodes-scaffold/nodeAi";
import { pruneUnavailableDefaultModels } from "@/components/settings/panels/model/defaultModels";
import { canvasShortcutFields, defaultCanvasShortcuts, getShortcutBindings, isShortcutAllowed, normalizeShortcut, type CanvasShortcuts } from "@/lib/canvasShortcuts";
import { normalizeNodeMenu, type StoredNodeMenuItem } from "@lumo/server/nodeMenu";
import { nodeToolPermissionsSchema } from "@lumo/tool-canvas/runtime";
import type { ReasoningEfforts, ThinkingLevel } from "@lumo/server/modelReasoning";
import type { ProviderSources } from "@lumo/server/channel";
import http from "@/lib/http";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import "element-plus/es/components/message/style/css";

export const settings = ref<Record<string, unknown>>({});
export const agentNodeToolPermissions = computed(() => nodeToolPermissionsSchema.parse(settings.value.agentNodeTools ?? {}));
// ACT: 页面在 loadSettings 完成后才挂载，加载标记仅保留在设置初始化与自动保存内部。
let settingsReady = false;
let saveQueue = Promise.resolve();
let applyingSettings = false;
let multiTenantVersion = 0;
let settingsRevision: number | undefined;

export const multiTenantEnabled = computed(() => settings.value.multiTenantEnabled === true);

export function applyMultiTenantEnabled(enabled: boolean) {
  multiTenantVersion++;
  if (settings.value.multiTenantEnabled === enabled) return;
  const previous = applyingSettings;
  applyingSettings = true;
  try { settings.value = { ...settings.value, multiTenantEnabled: enabled }; }
  finally { applyingSettings = previous; }
}

export const settingsStorage = {
  getItem(key: string) {
    const stores = settings.value.stores as Record<string, unknown> | undefined;
    if (stores && Object.hasOwn(stores, key)) return JSON.stringify(stores[key]);
    if (publicWeb.value) return null;
    // ACT: 只迁移当前来源可读取的旧缓存，保留原值；不同端口的 localStorage 不能互读。
    const value = localStorage.getItem(key);
    if (value !== null) settingsStorage.setItem(key, value);
    return value;
  },
  setItem(key: string, value: string) {
    settings.value.stores = { ...(settings.value.stores as Record<string, unknown> | undefined), [key]: JSON.parse(value) };
  },
};

// 品牌主色为官网行动橙，圆角按品牌规范取 10px；用户已保存的外观设置优先。
export const defaultUiSettings = { theme: "light", language: "system", primaryColor: "#ffa630", fontScale: 100, mobileScale: 75, radius: 8, startupAnimation: true };
export const uiSettings = computed(() => {
  const raw = settings.value.ui;
  const ui = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    language: normalizeLocale(ui.language) ?? "system" as const,
    theme: ui.theme === "light" || ui.theme === "dark" || ui.theme === "system" ? ui.theme : defaultUiSettings.theme,
    primaryColor: typeof ui.primaryColor === "string" && /^#[\da-f]{6}$/i.test(ui.primaryColor) ? ui.primaryColor : defaultUiSettings.primaryColor,
    fontScale: typeof ui.fontScale === "number" && Number.isFinite(ui.fontScale) ? Math.min(125, Math.max(85, ui.fontScale)) : defaultUiSettings.fontScale,
    mobileScale: typeof ui.mobileScale === "number" && Number.isFinite(ui.mobileScale) ? Math.min(100, Math.max(50, ui.mobileScale)) : defaultUiSettings.mobileScale,
    radius: typeof ui.radius === "number" && Number.isFinite(ui.radius) ? Math.min(16, Math.max(0, ui.radius)) : defaultUiSettings.radius,
    startupAnimation: ui.startupAnimation !== false,
  };
});

export function updateUiSettings(patch: Partial<typeof defaultUiSettings>) {
  const current = settings.value.ui;
  settings.value = { ...settings.value, ui: { ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}), ...patch } };
}

export const generalSettings = computed(() => {
  const raw = settings.value.general;
  const general = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const shortcuts = general.canvasShortcuts && typeof general.canvasShortcuts === "object" && !Array.isArray(general.canvasShortcuts)
    ? general.canvasShortcuts as Record<string, unknown> : {};
  const savedBindings = new Map(canvasShortcutFields.flatMap(field => {
    const value = shortcuts[field.id];
    const binding = typeof value === "string" ? normalizeShortcut(value) : undefined;
    return binding !== undefined && isShortcutAllowed(field, binding) ? [[field.id, binding] as const] : [];
  }));
  return {
    nodeMenu: normalizeNodeMenu(general.nodeMenu),
    // ACT(task-52)：登录态默认「平台优先 + 本地补齐」，所以这个开关语义反转为「只显示官方模型」（默认关）。
    // 旧的 showLocalMediaProviders 字段保留读取但不再生效（老设置里为 true 等价于"显示本地"，即新默认）。
    officialModelsOnly: general.officialModelsOnly === true,
    // 高级开关：是否显示高价模型（图片 >¥0.5/张、视频 >¥2/次，默认隐藏）。
    showExpensiveModels: general.showExpensiveModels === true,
    agentNotificationsEnabled: general.agentNotificationsEnabled !== false,
    assetFoldersExpanded: general.assetFoldersExpanded === true,
    canvasCompositingEnabled: general.canvasCompositingEnabled === true,
    canvasEdgeAnimationEnabled: general.canvasEdgeAnimationEnabled !== false,
    canvasEdgeColorMode: general.canvasEdgeColorMode === "none" || general.canvasEdgeColorMode === "custom" ? general.canvasEdgeColorMode : "theme",
    canvasEdgeColor: typeof general.canvasEdgeColor === "string" && /^#[\da-f]{6}$/i.test(general.canvasEdgeColor) ? general.canvasEdgeColor : defaultUiSettings.primaryColor,
    canvasShortcuts: Object.fromEntries(canvasShortcutFields.map(field => {
      if (savedBindings.has(field.id)) return [field.id, savedBindings.get(field.id)];
      const binding = defaultCanvasShortcuts[field.id];
      const conflicts = canvasShortcutFields.some(other => other.gesture === field.gesture
        && getShortcutBindings(savedBindings.get(other.id) ?? "").some(value => getShortcutBindings(binding).includes(value)));
      return [field.id, conflicts ? "" : binding];
    })) as CanvasShortcuts,
  };
});

export function updateGeneralSettings(patch: Omit<Partial<typeof generalSettings.value>, "nodeMenu"> & { nodeMenu?: StoredNodeMenuItem[] }) {
  const current = settings.value.general;
  settings.value = { ...settings.value, general: { ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}), ...patch } };
}

export const privacySettings = computed(() => {
  const raw = settings.value.privacy;
  const privacy = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    dataCollectionEnabled: privacy.dataCollectionEnabled !== false,
    anonymousId: typeof privacy.anonymousId === "string" ? privacy.anonymousId : "",
  };
});

export type CustomProviderModel = { id: string; label: string; contextWindow?: number; maxOutputTokens?: number; reasoningEfforts?: ReasoningEfforts };
export type CustomProvider = { id: string; label: string; icon?: string; version?: string; apiUrl: string; apiKey: string; headers?: Record<string, string>; protocol: string; models: CustomProviderModel[] };
export const lumoAccountToken = computed(() => {
  const account = settings.value.lumoAccount as { token?: unknown } | null | undefined;
  return typeof account?.token === "string" ? account.token.trim() : "";
});
export const customProviders = computed<CustomProvider[]>(() => {
  const providers = Array.isArray(settings.value.customProviders) ? [...settings.value.customProviders] : [];
  const accountProvider = settings.value.lumoProvider as CustomProvider | null | undefined;
  if (lumoAccountToken.value && (accountProvider?.id === "Lumo" || accountProvider?.id === "lumo")) providers.unshift(accountProvider);
  return providers.filter((item): item is CustomProvider => !!item && typeof item.id === "string" && typeof item.label === "string" && Array.isArray(item.models)
    && item.models.every((model: CustomProviderModel) => !!model && typeof model.id === "string" && typeof model.label === "string"));
});

export const lumoProviderLoading = ref(false);
export const lumoProviderError = ref("");
let providerRequest: AbortController | undefined;

export async function refreshLumoProvider() {
  providerRequest?.abort();
  lumoProviderError.value = "";
  lumoProviderLoading.value = false;
  const token = lumoAccountToken.value;
  if (multiTenantEnabled.value || !token) { providerRequest = undefined; return; }
  const request = new AbortController();
  providerRequest = request;
  lumoProviderLoading.value = true;
  try {
    const sources = await http<ProviderSources>({
      method: "GET", url: "/api/channel/provider/getSource", signal: request.signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    request.signal.throwIfAborted();
    const { data } = await axios.post<{ code: number; data: { provider: CustomProvider }; message?: string }>(
      "/api/providers/account/install", { sources, token },
      { signal: request.signal, headers: { "x-lumo-workspace": "1", Authorization: `Bearer ${token}` }, timeout: 45000 },
    );
    const providerId = data.data?.provider?.id;
    if (data.code !== 200 || (providerId !== "Lumo" && providerId !== "lumo")) throw new Error(data.message || "安装账号供应商失败");
    await saveSettings(() => request.signal.aborted || multiTenantEnabled.value || lumoAccountToken.value !== token
      ? undefined : { lumoProvider: data.data.provider }, request.signal);
  } catch (error) {
    if (!request.signal.aborted && !multiTenantEnabled.value && lumoAccountToken.value === token) {
      lumoProviderError.value = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message || "安装账号供应商失败，请刷新重试"
        : error instanceof Error ? error.message : "安装账号供应商失败，请刷新重试";
    }
  } finally {
    if (providerRequest === request) { providerRequest = undefined; lumoProviderLoading.value = false; }
  }
}

type ResolvedAiModel = {
  providerId: string; providerLabel: string; modelId: string; routeId?: string; label: string;
  displayName?: string; priceLabel?: string; discountPercent?: number;
  contextWindow: number; reasoningLevels: ThinkingLevel[];
};
const availableModels = ref<ResolvedAiModel[]>([]);
export const modelChoices = computed(() => availableModels.value.map(model => ({ ...model, value: getNodeModelKey(model) })));

function applyModelReasoning(models: ResolvedAiModel[]) {
  availableModels.value = models;
}

export async function refreshModelChoices(fresh = false, signal?: AbortSignal) {
  const version = multiTenantVersion;
  const models = await readNodeModels<ResolvedAiModel>("language", signal, fresh);
  if (version !== multiTenantVersion) return;
  applyModelReasoning(models);
  // ACT(task-90)：目录变化后清理当前模式不可用的默认模型（平台关闭后的 multiTenant / 已退役 provider）。
  pruneUnavailableDefaultModels(models);
}

subscribeNodeModels(type => {
  if (type !== "language" || !settingsReady) return;
  void refreshModelChoices().catch(error => { ElMessage.error(error instanceof Error ? error.message : "读取模型推理等级失败"); });
});

export async function loadSettings() {
  if (settingsReady) return;
  const { data, headers } = await axios.get("/api/settings/get", { headers: { "Cache-Control": "no-cache", "x-lumo-workspace": "1" } });
  if (settingsReady) return;
  if (data.code !== 200 || !data.data || typeof data.data !== "object" || Array.isArray(data.data)) {
    throw new Error("读取设置失败");
  }
  settings.value = data.data;
  settingsRevision = headers["x-lumo-settings-revision"] === undefined ? undefined : Number(headers["x-lumo-settings-revision"]);
  await refreshModelChoices();
  // 等初始化引发的监听执行完，再允许自动保存。
  await nextTick();
  settingsReady = true;
  // ACT(task-92)：产品删除「只显示官方模型」开关——旧设置里为 true 的迁回 false，
  // 保证模型列表一律「全部显示（平台 + 本地渠道）」，不让历史值继续隐藏本地模型。
  if ((settings.value.general as Record<string, unknown> | undefined)?.officialModelsOnly === true) {
    updateGeneralSettings({ officialModelsOnly: false });
  }
  void refreshLumoProvider();
}

export function saveSettings(update?: (current: Record<string, unknown>) => Record<string, unknown> | undefined, signal?: AbortSignal) {
  // ACT: 队列内读取最新配置再计算变更，确认成功后发布；仅协调当前页面的保存。
  const saving = saveQueue.then(async () => {
    signal?.throwIfAborted();
    const patch = update?.(settings.value);
    if (update && !patch) return false;
    const requestedSettings = { ...settings.value, ...patch };
    const requestedMultiTenantVersion = multiTenantVersion;
    const providerFields = ["customProviders", "mediaProviderConfigs", "lumoProvider"] as const;
    const requestedProviders = providerFields.map(field => JSON.stringify(requestedSettings[field]));
    const requestedNodeMenu = JSON.stringify(((patch?.general ?? settings.value.general) as { nodeMenu?: unknown } | undefined)?.nodeMenu);
    const { data, headers } = await axios.put<{ code: number; data: { customProviders?: CustomProvider[]; mediaProviderConfigs?: Record<string, unknown>; lumoProvider?: CustomProvider | null; nodeMenu?: StoredNodeMenuItem[] | null; aiModels?: ResolvedAiModel[]; multiTenantEnabled?: boolean } | null }>(
      "/api/settings/save", { settings: requestedSettings, ...(settingsRevision === undefined ? {} : { expectedRevision: settingsRevision }) }, { signal, headers: { "x-lumo-workspace": "1" } },
    );
    signal?.throwIfAborted();
    if (data.code !== 200) throw new Error("保存设置失败");
    if (headers["x-lumo-settings-revision"] !== undefined) settingsRevision = Number(headers["x-lumo-settings-revision"]);
    if (typeof data.data?.multiTenantEnabled === "boolean" && requestedMultiTenantVersion === multiTenantVersion) {
      applyMultiTenantEnabled(data.data.multiTenantEnabled);
    }
    const savedPatch = { ...patch };
    delete savedPatch.multiTenantEnabled;
    providerFields.forEach((field, index) => {
      const value = data.data?.[field];
      const current = JSON.stringify(settings.value[field]);
      const changed = Object.hasOwn(savedPatch, field);
      if (value !== undefined && (changed || current === requestedProviders[index])
        && JSON.stringify(changed ? savedPatch[field] : settings.value[field]) !== JSON.stringify(value)) savedPatch[field] = value;
    });
    if (Object.keys(savedPatch).length) {
      applyingSettings = true;
      try { settings.value = { ...settings.value, ...savedPatch }; }
      finally { applyingSettings = false; }
    }
    if (data.data && Object.hasOwn(data.data, "nodeMenu")
      && requestedNodeMenu === JSON.stringify((settings.value.general as { nodeMenu?: unknown } | undefined)?.nodeMenu)
      && requestedNodeMenu !== JSON.stringify(data.data.nodeMenu ?? undefined)) {
      applyingSettings = true;
      try {
        const general = { ...(settings.value.general as Record<string, unknown> | undefined) };
        if (data.data.nodeMenu?.length) general.nodeMenu = data.data.nodeMenu;
        else delete general.nodeMenu;
        settings.value = { ...settings.value, general };
      } finally { applyingSettings = false; }
    }
    const accountChanged = Object.hasOwn(savedPatch, "lumoProvider") || Object.hasOwn(savedPatch, "lumoAccount");
    if (accountChanged || Object.hasOwn(savedPatch, "customProviders")) invalidateNodeModels("language");
    if (accountChanged) invalidateNodeModels("media");
    if (accountChanged || Object.hasOwn(savedPatch, "mediaProviderConfigs")) {
      window.dispatchEvent(new Event("lumo:provider-config-changed"));
    }
    return true;
  });
  saveQueue = saving.then(() => {}, () => {});
  return saving;
}

watch(settings, () => {
  if (!settingsReady || applyingSettings) return;
  void saveSettings().catch(error => {
    ElMessage.error(axios.isAxiosError(error) && error.response?.status === 409
      ? "设置已更新，请重新读取后保存" : "设置保存失败，请稍后重试");
  });
}, { deep: true, flush: "sync" });

watch([() => settings.value.lumoAccount, multiTenantEnabled], () => {
  if (settingsReady) void refreshLumoProvider();
}, { flush: "sync" });
