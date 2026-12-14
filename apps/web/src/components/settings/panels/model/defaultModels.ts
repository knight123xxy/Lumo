import { findNodeModel, getNodeModelKey } from "@lumo/nodes-scaffold/nodeAi";
import { desktopAccountUser } from "@/lib/lumoAccountService";
import { publicWeb } from "@/stores/multiTenant";
import { settings, settingsStorage } from "@/stores/settings";

export type DefaultModelType = "text" | "image" | "video" | "audio";

const settingsKey = "lumo.defaultModels";
type DefaultModels = Partial<Record<"official" | "local", Partial<Record<DefaultModelType, string>>>>;

type DefaultPreset = {
  /** 精确/前缀/包含软匹配用的模型标识（modelId 或 label 片段）；只按 providerId 锁定时可省略 */
  match?: string;
  /** 需要锁定的供应商（如音频只认本地豆包） */
  providerId?: string;
};

/**
 * 产品拍板的默认模型清单（逐个实测过）。
 * ACT: 以前这里只有「官方文本」一条硬编码，其余全是 `?? models[0]`（取目录第一个），
 * 目录顺序一变默认模型就变。现在四类 × 本地/官方都给显式清单，匹配用前缀/包含软匹配，
 * 因为平台发布的模型 id 可能带后缀（deepseek-v4.1-flash-1017）或 label 是「Seedance 2.0 mini」。
 */
const defaultModelPresets: Record<"local" | "official", Record<DefaultModelType, DefaultPreset[]>> = {
  local: {
    text: [{ match: "deepseek-v4.1-flash" }, { match: "deepseek" }],
    image: [{ match: "gpt-image-2.5" }, { match: "gpt-image" }],
    video: [{ match: "seedance-2.0-mini" }, { match: "seedance-2.0" }, { match: "seedance" }],
    audio: [{ providerId: "doubaoAudio" }, { match: "doubao-seed-tts" }, { match: "豆包" }],
  },
  official: {
    // 官方模式的模型 providerId 是 multiTenant（平台路由），默认清单与本地一致，靠软匹配命中
    text: [{ match: "deepseek-v4.1-flash" }, { match: "deepseek" }],
    image: [{ match: "gpt-image-2.5" }, { match: "gpt-image" }],
    video: [{ match: "seedance-2.0-mini" }, { match: "seedance" }],
    // 平台没有 TTS → 回退本地豆包（与 task-40 的目录回退一致）
    audio: [{ providerId: "doubaoAudio" }, { match: "豆包" }, { match: "doubao" }],
  },
};

export type DefaultModelSource = "saved" | "preset" | "fallback";

function readDefaultModels(stores: unknown): DefaultModels {
  if (!stores || typeof stores !== "object" || Array.isArray(stores)) return {};
  const defaults = (stores as Record<string, unknown>)[settingsKey];
  return defaults && typeof defaults === "object" && !Array.isArray(defaults) ? defaults as DefaultModels : {};
}

/** 当前是否官方模式（网页官方 / 桌面已登录账号）。设置页与生成器共用同一判定。 */
export function isOfficialModelMode() {
  return publicWeb.value || !!desktopAccountUser.value;
}

function modelFromKey(key: string): ModelLike | undefined {
  try {
    const parsed: unknown = JSON.parse(key);
    if (Array.isArray(parsed) && parsed.length >= 2 && typeof parsed[0] === "string" && typeof parsed[1] === "string") {
      return { providerId: parsed[0], modelId: parsed[1], label: "" };
    }
  } catch { /* 非 JSON 键交给目录软匹配 */ }
  return undefined;
}

export function readDefaultModel(type: DefaultModelType, official = isOfficialModelMode()) {
  const key = readDefaultModels(settings.value.stores)[official ? "official" : "local"]?.[type];
  if (typeof key !== "string" || !key) return "";
  // ACT(task-90)：平台模式关闭后，保存的 multiTenant 默认模型不可用，直接当作未设置走本地预设。
  if (!official && modelFromKey(key)?.providerId === "multiTenant") return "";
  return key;
}

/**
 * ACT(task-90)：清理保存的默认模型里「当前模式下不存在」的项（平台模式关闭后的 multiTenant、
 * 已被归档的旧 provider id 等）。只在目录加载后调用，避免把会必然失败的模型继续当默认发出去。
 */
export function pruneUnavailableDefaultModels(models: readonly ModelLike[]) {
  if (!models.length) return [];
  const official = isOfficialModelMode();
  const mode = official ? "official" : "local";
  const defaults = readDefaultModels(settings.value.stores);
  const current = defaults[mode];
  if (!current) return [];
  const available = (model: ModelLike) => models.some(item => item.providerId === model.providerId && item.modelId === model.modelId);
  const next: Partial<Record<DefaultModelType, string>> = {};
  const dropped: string[] = [];
  for (const [type, key] of Object.entries(current)) {
    if (typeof key !== "string" || !key) continue;
    const model = modelFromKey(key);
    if (!model) { next[type as DefaultModelType] = key; continue; }
    if (!official && model.providerId === "multiTenant") { dropped.push(`${type}:${key}`); continue; }
    if (!available(model)) { dropped.push(`${type}:${key}`); continue; }
    next[type as DefaultModelType] = key;
  }
  if (!dropped.length) return [];
  settingsStorage.setItem(settingsKey, JSON.stringify({ ...defaults, [mode]: next }));
  console.warn(`[defaultModel] 已清理当前模式不可用的默认模型：${dropped.join("、")}`);
  return dropped;
}

/** 发送前校验：模型必须存在于当前目录且模式匹配，返回不可用原因（undefined 表示可用）。 */
export function modelUnavailableReason(model: ModelLike | undefined, models: readonly ModelLike[]) {
  if (!model) return "请先选择模型";
  if (!isOfficialModelMode() && model.providerId === "multiTenant") return "平台模式已关闭，请在模型选择器里选择本地模型";
  if (models.length && !models.some(item => item.providerId === model.providerId && item.modelId === model.modelId)) {
    return `当前模型不可用（${model.providerId}/${model.modelId}），请在模型选择器里重新选择`;
  }
  return undefined;
}

export function saveDefaultModel(type: DefaultModelType, key: string, official = isOfficialModelMode()) {
  const mode = official ? "official" : "local";
  const defaults = readDefaultModels(settings.value.stores);
  settingsStorage.setItem(settingsKey, JSON.stringify({ ...defaults, [mode]: { ...defaults[mode], [type]: key } }));
}

function normalizeModelText(value: string) {
  return value.toLowerCase().replace(/[\s_\-·（）()]+/g, "");
}

type ModelLike = { providerId: string; modelId: string; label: string };

function matchesPreset(model: ModelLike, preset: DefaultPreset) {
  if (preset.providerId && model.providerId === preset.providerId) return true;
  const match = normalizeModelText(preset.match ?? "");
  if (!match) return false;
  return [model.modelId, model.label].some(value => {
    const text = normalizeModelText(value);
    return text === match || text.startsWith(match) || text.includes(match);
  });
}

/**
 * 解析某类型当前应选中的默认模型：
 * 1) 用户保存过的默认（精确命中）；
 * 2) 产品清单的预设（前缀/包含软匹配，兼容平台 route 后缀）；
 * 3) 都未命中 → 回退目录第一个，并打日志（便于发现清单与目录漂移）。
 */
export function resolveDefaultModel<T extends ModelLike>(
  type: DefaultModelType,
  models: readonly T[],
  official = isOfficialModelMode(),
): { model?: T; source: DefaultModelSource; preset?: string } {
  const saved = readDefaultModel(type, official);
  if (saved) {
    const savedModel = findNodeModel(models as never, saved) as T | undefined;
    if (savedModel) return { model: savedModel, source: "saved" };
  }
  const presets = defaultModelPresets[official ? "official" : "local"][type] ?? [];
  const hit = models.find(model => presets.some(preset => matchesPreset(model, preset)));
  if (hit) return { model: hit, source: "preset" };
  if (models.length) {
    console.warn(`[defaultModel] 默认模型未命中，回退首个：type=${type} mode=${official ? "official" : "local"} first=${models[0].providerId}/${models[0].modelId}`);
    return { model: models[0], source: "fallback" };
  }
  return { source: "fallback" };
}

export function getDefaultModelKey(type: DefaultModelType, models: Parameters<typeof findNodeModel>[0]) {
  const list = (models ?? []) as unknown as ModelLike[];
  const { model } = resolveDefaultModel(type, list);
  return model ? getNodeModelKey(model as never) : "";
}
