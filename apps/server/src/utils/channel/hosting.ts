import { z } from "zod";

// Lumo 账号托管（算力汇 new-api）：Lumo 服务端持总账号 access_token 静默管理子账号（归属 user 1，见下）。
// 总账号 token 只从环境变量读取，绝不落代码或明文仓库；子账号明文 key 只用于请求，不写日志。
const hostingBaseUrl = "https://api.ideamine.cn";
// ACT: 2026-12-14 复测：算力汇已撤掉 lumo 分组的渠道（`/api/user/self/groups` 中 lumo 仍存在，但按 group
// 过滤渠道数 = 0，令牌设成 lumo 会直接 `no route matches the key's groups for this model`）。
// default 分组渠道齐全，且 ratio 0.9 与 lumo 同为 9 折，所以子账号分组默认用 default，可用 LUMO_HOSTED_GROUP 覆盖。
const hostedGroup = process.env.LUMO_HOSTED_GROUP?.trim() || "default";
// ACT: New-Api-User 是「算力汇管理员（总账号）的 user_id」，不是固定值：子账号归属哪个管理员
// 由建号时决定，写死会在归属别的管理员时回 `record not found`（表现为「凭据暂不可用」）。
// 解析顺序：LUMO_MASTER_USER_ID 环境变量 → 自动探测（用候选 id 列 lumo-* 令牌，回读其 user_id）→ 1。
const configuredMasterUserId = (() => {
  const parsed = Number.parseInt(process.env.LUMO_MASTER_USER_ID?.trim() ?? "", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
})();
let resolvedMasterUserId: number | undefined;
const trialRemainQuota = 142857;
const requestTimeoutMs = 20000;
const hostedKeyLifetime = 5 * 60 * 1000;
const hostedKeyCache = new Map<string, { key: string; expiresAt: number }>();

export type HostedSubAccount = { id: number; key: string };
export type HostedTokenSummary = { id: number; name: string };
export type HostedUserAccount = { id: number; key: string; remainingQuota: number };

const hostedTokenId = z.number().int().positive();

function fail(message: string, status = 502): never {
  throw Object.assign(new Error(message), { status });
}

function masterToken() {
  const token = process.env.LUMO_ACCESS_TOKEN?.trim();
  if (!token) fail("未配置 Lumo 总账号 access_token（LUMO_ACCESS_TOKEN）", 503);
  return token;
}

// ACT: 管理端走 new-api 的 { success, data, message } 包装；余额接口是 OpenAI 兼容直出，单独解析。
function unwrap(body: unknown, signal?: AbortSignal): unknown {
  if (signal?.aborted) fail("请求已取消", 499);
  const record = body as { success?: unknown; message?: unknown; data?: unknown } | null;
  if (!record || typeof record !== "object" || Array.isArray(record)) fail("算力汇 响应格式不正确", 502);
  if (record.success === false) {
    let message = typeof record.message === "string" && record.message.trim() ? record.message : "算力汇 请求失败";
    message = message.replace(/(Bearer\s+)[^\s"'<>]+/gi, "$1••••••").slice(0, 1000);
    fail(message, 502);
  }
  return record.data;
}

async function request(params: {
  path: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  data?: unknown;
  token?: string;
  // true=用解析出的管理员身份；数字=探测时显式指定候选 id。
  newApiUser?: boolean | number;
  signal?: AbortSignal;
}): Promise<{ body: unknown; ok: boolean; status: number }> {
  const newApiUserHeader = params.newApiUser === undefined || params.newApiUser === false
    ? undefined : typeof params.newApiUser === "number" ? params.newApiUser : await masterUserId();
  const timeout = AbortSignal.timeout(requestTimeoutMs);
  const signal = params.signal ? AbortSignal.any([params.signal, timeout]) : timeout;
  const token = params.token ?? masterToken();
  let response: Response | undefined;
  let body: unknown;
  try {
    response = await fetch(hostingBaseUrl + params.path, {
      method: params.method ?? "GET",
      signal,
      redirect: "error",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + token,
        ...(newApiUserHeader !== undefined ? { "New-Api-User": String(newApiUserHeader) } : {}),
        ...(params.data !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(params.data !== undefined ? { body: JSON.stringify(params.data) } : {}),
    });
    body = await response.json();
  } catch (error) {
    if (params.signal?.aborted) fail("请求已取消", 499);
    if (timeout.aborted) fail("算力汇 请求超时，请重试", 504);
    fail(response ? "算力汇 响应格式不正确" : "算力汇 请求失败，请检查网络连接", 502);
  }
  if (params.signal?.aborted) fail("请求已取消", 499);
  return { body, ok: response.ok, status: response.status };
}

function sanitizeMessage(value: unknown): string {
  let message = typeof value === "string" && value.trim() ? value : "算力汇 请求失败";
  message = message.replace(/(Bearer\s+)[^\s"'<>]+/gi, "$1••••••").slice(0, 1000);
  return message;
}

// 用候选管理员身份列 lumo-* 令牌，命中后回读该令牌的 user_id 作为权威归属。
async function probeMasterUserId(candidate: number): Promise<number | undefined> {
  try {
    const result = await request({ path: "/api/token/search?keyword=lumo-", newApiUser: candidate });
    if (!result.ok) return undefined;
    const data = unwrap(result.body);
    const list = Array.isArray(data) ? data : (data as { items?: unknown } | null)?.items;
    if (!Array.isArray(list)) return undefined;
    const account = list.find(item => typeof (item as { name?: unknown } | null)?.name === "string"
      && ((item as { name: string }).name.startsWith("lumo-")));
    const id = (account as { id?: unknown } | null)?.id;
    if (!hostedTokenId.safeParse(id).success) return undefined;
    const detail = await request({ path: `/api/token/${id}`, newApiUser: candidate });
    if (!detail.ok) return undefined;
    const owner = (unwrap(detail.body) as { user_id?: unknown } | null)?.user_id;
    return typeof owner === "number" && Number.isSafeInteger(owner) && owner > 0 ? owner : undefined;
  } catch {
    return undefined;
  }
}

async function masterUserId(): Promise<number> {
  if (configuredMasterUserId) return configuredMasterUserId;
  if (resolvedMasterUserId) return resolvedMasterUserId;
  for (const candidate of [1, 78]) {
    const owner = await probeMasterUserId(candidate);
    if (owner) {
      resolvedMasterUserId = owner;
      console.info(`[hosting] 已自动识别算力汇管理员 user_id=${owner}（New-Api-User）`);
      return owner;
    }
  }
  // ACT: 探测失败（令牌无效/网络问题）时不再猜 78：留 1 并把原因写日志，等环境变量显式指定。
  console.warn("[hosting] 未能自动识别算力汇管理员 user_id，暂用 1；请设置 LUMO_MASTER_USER_ID");
  resolvedMasterUserId = 1;
  return resolvedMasterUserId;
}

export const hosting = {
  // 建子账号并取明文 key（name=lumo-<uid> 即映射；分组用 hostedGroup=default，渠道齐全且 9 折）。
  async createSubAccount(userId: string, remainQuota = trialRemainQuota, signal?: AbortSignal): Promise<HostedSubAccount> {
    if (typeof userId !== "string" || !userId.trim() || userId.trim().length > 64) fail("用户 ID 无效", 400);
    if (!Number.isFinite(remainQuota) || remainQuota < 0) fail("体验额度无效", 400);
    const name = `lumo-${userId.trim()}`;
    const result = await request({
      method: "POST", path: "/api/token/", newApiUser: true, signal,
      data: { name, remain_quota: remainQuota, expired_time: -1, unlimited_quota: false, model_limits_enabled: false, group: hostedGroup },
    });
    if (!result.ok) fail(sanitizeMessage((result.body as { message?: unknown })?.message), result.status >= 400 && result.status <= 599 ? result.status : 502);
    const data = unwrap(result.body, signal);
    const id = (data as { id?: unknown } | null)?.id;
    if (!hostedTokenId.safeParse(id).success) fail("算力汇 建子账号响应格式不正确", 502);
    return { id: id as number, key: await this.getSubAccountKey(id as number, signal) };
  },

  // 列表/搜索接口里的 key 是打码的，明文只能走这个 POST。
  async getSubAccountKey(tokenId: number, signal?: AbortSignal): Promise<string> {
    if (!hostedTokenId.safeParse(tokenId).success) fail("子账号 ID 无效", 400);
    const result = await request({ method: "POST", path: `/api/token/${tokenId}/key`, newApiUser: true, signal });
    if (!result.ok) fail(sanitizeMessage((result.body as { message?: unknown })?.message), result.status >= 400 && result.status <= 599 ? result.status : 502);
    const data = unwrap(result.body, signal);
    const key = typeof data === "string" ? data : (data as { key?: unknown } | null)?.key;
    if (typeof key !== "string" || !key.trim()) fail("算力汇 明文 key 响应格式不正确", 502);
    return key.trim();
  },

  // ACT: new-api 的 PUT 会整体覆盖令牌，必须回传已有字段，否则 name 等会被清空。
  async updateSubAccount(tokenId: number, changes: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    const current = await request({ path: `/api/token/${tokenId}`, newApiUser: true, signal });
    const data = unwrap(current.body, signal) as Record<string, unknown> | null;
    if (!data || typeof data !== "object") fail("算力汇 子账号响应格式不正确", 502);
    const editable = ["name", "expired_time", "remain_quota", "unlimited_quota", "model_limits_enabled", "model_limits", "allow_ips", "status", "group"];
    const payload: Record<string, unknown> = { id: tokenId };
    for (const key of editable) if (data[key] !== undefined) payload[key] = data[key];
    Object.assign(payload, changes);
    // ACT: 分组为空会让令牌在 /v1 鉴权时报 Invalid token，必须落回可用分组。
    if (!payload.group) payload.group = hostedGroup;
    const result = await request({ method: "PUT", path: "/api/token/", newApiUser: true, signal, data: payload });
    if (!result.ok) fail(sanitizeMessage((result.body as { message?: unknown })?.message), result.status >= 400 && result.status <= 599 ? result.status : 502);
    unwrap(result.body, signal);
  },

  // 充值：调大 remain_quota。Lumo 内支付成功后由服务端调用（S2 接入支付流）。
  async rechargeSubAccount(tokenId: number, remainQuota: number, signal?: AbortSignal): Promise<void> {
    if (!hostedTokenId.safeParse(tokenId).success) fail("子账号 ID 无效", 400);
    if (!Number.isFinite(remainQuota) || remainQuota < 0) fail("充值额度无效", 400);
    await this.updateSubAccount(tokenId, { remain_quota: remainQuota }, signal);
  },

  // 封停：status=2。欠费或人工封停时使用（S2 余额拦截联动）。
  async suspendSubAccount(tokenId: number, signal?: AbortSignal): Promise<void> {
    if (!hostedTokenId.safeParse(tokenId).success) fail("子账号 ID 无效", 400);
    await this.updateSubAccount(tokenId, { status: 2 }, signal);
  },

  // 余额：子账号维度，用子账号 key 当 Bearer（OpenAI 兼容直出）。
  async getBalance(key: string, signal?: AbortSignal): Promise<number> {
    if (typeof key !== "string" || !key.trim()) fail("子账号 key 无效", 400);
    const result = await request({ path: "/v1/dashboard/billing/subscription", token: key.trim(), signal });
    if (!result.ok) fail(sanitizeMessage((result.body as { message?: unknown })?.message), result.status >= 400 && result.status <= 599 ? result.status : 502);
    const remainingQuota = (result.body as { remaining_quota?: unknown } | null)?.remaining_quota;
    if (typeof remainingQuota !== "number" || !Number.isFinite(remainingQuota)) fail("算力汇 余额响应格式不正确", 502);
    return remainingQuota;
  },

  // 把已存在的子账号分组对齐到 hostedGroup（default）：历史上可能建成 lumo 或空，前者已无渠道。
  async alignSubAccountGroup(userId: string, signal?: AbortSignal): Promise<{ id: number; group: string; changed: boolean }> {
    if (typeof userId !== "string" || !userId.trim() || userId.trim().length > 64) fail("用户 ID 无效", 400);
    const name = `lumo-${userId.trim()}`;
    const matches = await this.searchSubAccounts(name, signal);
    const account = matches.find(item => item.name === name);
    if (!account) fail("你的算力汇子账号未创建，请联系管理员开通", 404);
    const current = await request({ path: `/api/token/${account.id}`, newApiUser: true, signal });
    const data = unwrap(current.body, signal) as { group?: unknown } | null;
    const group = typeof data?.group === "string" ? data.group : "";
    if (group === hostedGroup) return { id: account.id, group, changed: false };
    await this.updateSubAccount(account.id, { group: hostedGroup }, signal);
    console.info(`[hosting] 子账号 ${account.id} 分组 ${group || "空"} → ${hostedGroup}`);
    return { id: account.id, group: hostedGroup, changed: true };
  },

  // 批量对齐（运维用）：列出 lumo-* 令牌，逐个把 group 修正到 hostedGroup，失败不中断。
  async alignSubAccountGroups(signal?: AbortSignal): Promise<{ scanned: number; changed: number; failed: number }> {
    const matches = await this.searchSubAccounts("lumo-", signal);
    let changed = 0, failed = 0;
    for (const account of matches) {
      if (!account.name.startsWith("lumo-")) continue;
      const userId = account.name.slice("lumo-".length);
      try { if ((await this.alignSubAccountGroup(userId, signal)).changed) changed += 1; }
      catch (error) {
        failed += 1;
        console.error(`[hosting] 子账号 ${account.id} 分组对齐失败：`, error instanceof Error ? error.message : String(error));
      }
    }
    return { scanned: matches.length, changed, failed };
  },

  // 反查映射：keyword=lumo-<uid>。返回 token 摘要，供对账/补齐子账号用。
  async searchSubAccounts(keyword: string, signal?: AbortSignal): Promise<HostedTokenSummary[]> {
    if (typeof keyword !== "string" || !keyword.trim() || keyword.trim().length > 200) fail("反查关键词无效", 400);
    const query = new URLSearchParams({ keyword: keyword.trim() });
    const result = await request({ path: "/api/token/search?" + query, newApiUser: true, signal });
    if (!result.ok) fail(sanitizeMessage((result.body as { message?: unknown })?.message), result.status >= 400 && result.status <= 599 ? result.status : 502);
    const data = unwrap(result.body, signal);
    const list = Array.isArray(data) ? data : (data as { items?: unknown } | null)?.items;
    if (!Array.isArray(list)) return [];
    return list.flatMap(item => {
      const record = item as { id?: unknown; name?: unknown } | null;
      if (!record || typeof record !== "object" || !hostedTokenId.safeParse(record.id).success || typeof record.name !== "string") return [];
      return [{ id: record.id as number, name: record.name }];
    });
  },

  // 文本只需子账号 Key；上游余额接口格式变动不能阻断取 Key。
  async getUserSubAccountKey(userId: string, signal?: AbortSignal): Promise<string> {
    if (typeof userId !== "string" || !userId.trim() || userId.trim().length > 64) fail("用户 ID 无效", 400);
    const id = userId.trim();
    const cached = hostedKeyCache.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.key;
    const service = this;
    async function resolve() {
      const name = `lumo-${id}`;
      const matches = await service.searchSubAccounts(name, signal);
      const account = matches.find((item: HostedTokenSummary) => item.name === name);
      if (!account) fail("你的算力汇子账号未创建，请联系管理员开通", 404);
      return service.getSubAccountKey(account.id, signal);
    }
    let key: string;
    try {
      key = await resolve();
    } catch (error) {
      if ((error as { status?: number }).status === 404 || signal?.aborted) throw error;
      key = await resolve();
    }
    hostedKeyCache.set(id, { key, expiresAt: Date.now() + hostedKeyLifetime });
    return key;
  },

  // 按 Lumo 用户 ID 反查子账号（name=lumo-<uid>）并取明文 key + 余额。明文 key 仅用于本次请求，不落日志、不持久化。
  async getUserSubAccount(userId: string, signal?: AbortSignal): Promise<HostedUserAccount> {
    if (typeof userId !== "string" || !userId.trim() || userId.trim().length > 64) fail("用户 ID 无效", 400);
    const name = `lumo-${userId.trim()}`;
    const matches = await this.searchSubAccounts(name, signal);
    const account = matches.find(item => item.name === name);
    if (!account) fail("你的算力汇子账号未创建，请联系管理员开通", 404);
    const key = await this.getSubAccountKey(account.id, signal);
    const remainingQuota = await this.getBalance(key, signal);
    return { id: account.id, key, remainingQuota };
  },

  // 按用户增量调高子账号额度；上游余额接口不参与，避免格式变动阻断充值对齐。
  async addSubAccountQuota(userId: string, quotaDelta: number, signal?: AbortSignal): Promise<void> {
    if (!Number.isSafeInteger(quotaDelta) || quotaDelta <= 0) fail("充值额度无效", 400);
    const name = `lumo-${userId.trim()}`;
    const matches = await this.searchSubAccounts(name, signal);
    const account = matches.find(item => item.name === name);
    if (!account) fail("你的算力汇子账号未创建，请联系管理员开通", 404);
    const current = await request({ path: `/api/token/${account.id}`, newApiUser: true, signal });
    const data = unwrap(current.body, signal) as { remain_quota?: unknown } | null;
    const remain = typeof data?.remain_quota === "number" ? data.remain_quota : 0;
    await this.rechargeSubAccount(account.id, remain + quotaDelta, signal);
  },

  // 读子账号 remain_quota：走管理端 token 接口（/v1/dashboard/billing/subscription 字段已变，不能依赖）。
  async getSubAccountQuota(userId: string, signal?: AbortSignal): Promise<{ id: number; remainQuota: number }> {
    const name = `lumo-${userId.trim()}`;
    const matches = await this.searchSubAccounts(name, signal);
    const account = matches.find(item => item.name === name);
    if (!account) fail("你的算力汇子账号未创建，请联系管理员开通", 404);
    const current = await request({ path: `/api/token/${account.id}`, newApiUser: true, signal });
    const data = unwrap(current.body, signal) as { remain_quota?: unknown } | null;
    const remainQuota = typeof data?.remain_quota === "number" ? data.remain_quota : 0;
    return { id: account.id, remainQuota };
  },

  // 绝对对齐：把子账号 remain_quota 设为指定值（钱包是账本真相，上游只是执行通道；幂等）。
  async alignSubAccountQuota(userId: string, targetQuota: number, signal?: AbortSignal): Promise<{ tokenId: number; before: number; after: number; changed: boolean }> {
    if (!Number.isSafeInteger(targetQuota) || targetQuota < 0) fail("对齐额度无效", 400);
    const account = await this.getSubAccountQuota(userId, signal);
    if (account.remainQuota === targetQuota) return { tokenId: account.id, before: account.remainQuota, after: targetQuota, changed: false };
    await this.rechargeSubAccount(account.id, targetQuota, signal);
    return { tokenId: account.id, before: account.remainQuota, after: targetQuota, changed: true };
  },

  // 充值：先查当前余额，再按增量调大 remain_quota（PUT 的 remain_quota 为绝对值）。
  async rechargeUserSubAccount(userId: string, quotaDelta: number, signal?: AbortSignal): Promise<number> {
    if (!Number.isSafeInteger(quotaDelta) || quotaDelta <= 0) fail("充值额度无效", 400);
    const account = await this.getUserSubAccount(userId, signal);
    const next = account.remainingQuota + quotaDelta;
    if (!Number.isSafeInteger(next)) fail("充值额度超出范围", 400);
    await this.rechargeSubAccount(account.id, next, signal);
    return next;
  },
};
