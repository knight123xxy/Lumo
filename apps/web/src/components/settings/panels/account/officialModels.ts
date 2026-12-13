import { invalidateNodeModels } from "@lumo/nodes-scaffold/nodeAi";
import { lumoAccountToken, lumoProviderError, refreshLumoProvider, saveSettings, settings } from "@/stores/settings";

// 官方模型（免 Key 付费）走「账号供应商」：客户端只带用户自己的 Lumo 账号 token 调本机后端，
// 本机后端再代转到 https://app.lumoai.pro/api 取该账号可用的供应商配置。
// 总账号 access_token（LUMO_ACCESS_TOKEN）只在服务端使用，绝不下发到客户端/页面。
const officialModelsKey = "officialModels";

export function readOfficialModelsState() {
  return {
    loggedIn: !!lumoAccountToken.value,
    // 兼容旧数据：没有显式关闭（officialModels !== false）且已装好账号供应商，就视为开启。
    enabled: settings.value[officialModelsKey] !== false && !!settings.value.lumoProvider,
  };
}

export async function enableOfficialModels() {
  if (!lumoAccountToken.value) throw Object.assign(new Error("请先登录 Lumo 账号"), { status: 401 });
  await saveSettings(() => ({ [officialModelsKey]: true }));
  await refreshLumoProvider();
  if (!readOfficialModelsState().enabled) throw new Error(lumoProviderError.value || "开启官方模型失败，请稍后重试");
  invalidateNodeModels("media");
  invalidateNodeModels("language");
}

// ACT: 关闭只切回本地渠道，不删账号 token（余额/账单要用）；本机 lumo.ts 保留，模型目录靠
// settings.lumoProvider 是否为空来隐藏账号模型，用户可再开启。
export async function disableOfficialModels() {
  if (!(await saveSettings(() => ({ lumoProvider: null, [officialModelsKey]: false })))) throw new Error("保存官方模型设置失败");
  invalidateNodeModels("media");
  invalidateNodeModels("language");
}
