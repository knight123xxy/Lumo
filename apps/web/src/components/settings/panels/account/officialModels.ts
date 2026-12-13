import axios from "axios";
import { invalidateNodeModels } from "@lumo/nodes-scaffold/nodeAi";
import http from "@/lib/http";
import { lumoAccountToken, lumoProviderError, saveSettings, settings } from "@/stores/settings";

// 官方模型（免 Key 付费）走「账号供应商」：客户端只带用户自己的 Lumo 账号 token 调本机后端，
// 本机后端再代转到 https://app.lumoai.pro/api 取该账号可用的供应商配置。
// 生产必须保持这条代理链：总账号 access_token（LUMO_ACCESS_TOKEN）只在服务端使用，
// 绝不下发到客户端/页面，也不写进任何前端请求。
const officialModelsKey = "officialModels";

export function readOfficialModelsState() {
  return {
    loggedIn: !!lumoAccountToken.value,
    // 兼容旧数据：没有显式关闭（officialModels !== false）且已装好账号供应商，就视为开启。
    enabled: settings.value[officialModelsKey] !== false && !!settings.value.lumoProvider,
  };
}

// 官方模型服务没开放 / 接口不存在 / 网络不通时给同一句可执行的产品文案，不假装成别的失败原因。
export function officialModelsErrorMessage(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403) return "账号登录已失效，请重新登录后再开启官方模型";
  if (status === undefined || [404, 405, 410, 500, 501, 502, 503, 504].includes(status)) {
    return "官方模型服务尚未开放，请使用自己的渠道 Key";
  }
  return error instanceof Error && error.message ? error.message : "开启官方模型失败，请稍后重试";
}

type ProviderSources = { language: string; media: string };

// 与 stores/settings.ts 的 refreshLumoProvider 同一请求链，但把失败原因抛给调用方以便给出明确文案。
async function installAccountProvider(token: string, signal?: AbortSignal) {
  const sources = await http<ProviderSources>({
    method: "GET", url: "/api/channel/provider/getSource", signal,
    headers: { Authorization: `Bearer ${token}` },
  });
  const response = await axios.post<{ code: number; data?: { provider?: unknown }; message?: string }>(
    "/api/providers/account/install", { sources, token },
    { signal, timeout: 45000, headers: { "x-lumo-workspace": "1", Authorization: `Bearer ${token}` } },
  );
  const provider = response.data?.data?.provider;
  if (response.data?.code !== 200 || !provider) throw Object.assign(new Error(response.data?.message || "安装账号供应商失败"), { status: response.data?.code });
  return provider;
}

export async function enableOfficialModels(signal?: AbortSignal) {
  const token = lumoAccountToken.value;
  if (!token) throw Object.assign(new Error("请先登录 Lumo 账号"), { status: 401 });
  try {
    const provider = await installAccountProvider(token, signal);
    signal?.throwIfAborted();
    if (!(await saveSettings(() => ({ lumoProvider: provider, [officialModelsKey]: true }), signal))) throw new Error("保存官方模型设置失败");
  } catch (error) {
    // 把上游 404/5xx 统一成「尚未开放」文案；lumoProviderError 只用于兼容面板里已有的错误展示。
    throw Object.assign(new Error(officialModelsErrorMessage(error)), { cause: error });
  } finally {
    // 账号供应商的安装链与 stores 里的刷新共用同一个错误位，成功后清空，避免残留旧报错。
    if (readOfficialModelsState().enabled) lumoProviderError.value = "";
  }
  invalidateNodeModels("media");
  invalidateNodeModels("language");
}

// ACT: 关闭只切回本地渠道，不删账号 token（余额/账单要用）；本机 lumo.ts 保留，模型目录靠
// settings.lumoProvider 是否为空来隐藏账号模型，避免误删用户可再开启的账号供应商。
export async function disableOfficialModels(signal?: AbortSignal) {
  if (!(await saveSettings(() => ({ lumoProvider: null, [officialModelsKey]: false }), signal))) throw new Error("保存官方模型设置失败");
  invalidateNodeModels("media");
  invalidateNodeModels("language");
}
