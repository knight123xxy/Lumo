import type { Request } from "express";
import type { ModelProvider, ModelRoute } from "@lumo/multi-tenant-models/config";
import type { BillingCredit } from "@lumo/multi-tenant-billing/config";
import { authorize, listUsers } from "./index";
import { requestIdentity } from "./runtime";
import { modelGateway } from "./gateway";
import { hosting } from "@/utils/channel";
import { expectedSubAccountQuota, quotaFromYuan, quotaPerCny, walletAvailableYuan } from "./alignment";
import { assertAppRequest } from "@/utils/mcp/control";

// 2 元体验额度为 142857，按同一比例换算人民币到上游 quota（quotaPerCny 定义在 alignment.ts）。

export async function getModelRouting(req: Request) {
  await authorize(req);
  return modelGateway.read();
}

export async function getAvailableModels(req: Request) {
  await authorize(req);
  return modelGateway.available();
}

export async function saveModelRouting(req: Request, input: ModelRoute[], expectedRevision: number) {
  await authorize(req);
  return modelGateway.save(input, expectedRevision);
}

export async function configureModelCloud(req: Request, token: string | undefined, expectedRevision: number, signal: AbortSignal) {
  await authorize(req);
  return modelGateway.configureCloud(token, expectedRevision, signal);
}

export async function getModelProviders(req: Request) {
  await authorize(req);
  return modelGateway.getProviders();
}

export async function saveModelProviders(req: Request, providers: ModelProvider[], expectedRevision: number) {
  await authorize(req);
  return modelGateway.saveProviders(providers, expectedRevision);
}

export async function inspectModelProvider(req: Request, kind: ModelProvider["kind"], source: string, config: ModelProvider["config"], models?: unknown) {
  await authorize(req);
  return modelGateway.inspectProvider(kind, source, config, models);
}

// ACT: 上游子账号额度与钱包同口径（1 元 = quotaPerCny quota）。读不到上游不影响后台操作，只标注原因。
async function upstreamQuota(userId: string) {
  try {
    // 管理端 token 接口读 remain_quota；/v1/dashboard/billing/subscription 的字段已漂移，不能依赖。
    const account = await hosting.getSubAccountQuota(userId);
    return { available: true as const, remainingQuota: account.remainQuota };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { available: false as const, reason };
  }
}

export async function getUserBilling(req: Request, userId: string, page?: number) {
  await authorize(req);
  const snapshot = await modelGateway.readBalance(userId, page);
  // 管理员要判断「够不够用」：同时给上游子账号剩余额度（只读）。
  return { ...snapshot, upstream: await upstreamQuota(userId) };
}

export async function creditUserBalance(req: Request, input: BillingCredit) {
  await authorize(req);
  const before = await modelGateway.readBalance(input.userId);
  const snapshot = await modelGateway.credit(input);
  const available = (balance: typeof before) => Number(balance.wallets.find(wallet => wallet.currency === "CNY")?.available ?? 0);
  const credited = Math.round((available(snapshot) - available(before)) * 1e6) / 1e6;
  // 重复 requestId 不会新增余额：不重复对齐上游，避免把额度加两次。
  if (credited <= 0) return { ...snapshot, credited: 0, upstreamAligned: false, upstreamError: "本次请求没有新增可用余额（可能已处理过）" };
  // ACT: 与卡密路径一致——钱包入账后按同一比例对齐上游子账号额度；
  // 上游失败不回滚钱包，但把结果标出来交给管理员对账。
  const quota = Math.floor(credited * quotaPerCny);
  try {
    await hosting.addSubAccountQuota(input.userId, quota);
    return { ...snapshot, credited, upstreamAligned: true, upstreamQuota: quota };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error("Lumo 上游额度对齐失败（钱包已入账，需对账）", reason);
    return { ...snapshot, credited, upstreamAligned: false, upstreamError: reason };
  }
}

export async function releaseUserReservation(req: Request, userId: string, requestId: string, reason: string) {
  await authorize(req);
  return modelGateway.releaseReservation(userId, requestId, { actorId: "admin", reason });
}

export async function readOwnBalance(req: Request, page?: number) {
  assertAppRequest(req);
  const user = requestIdentity(req);
  if (!user) throw Object.assign(new Error("请先登录 Lumo"), { status: 401 });
  if (user.role !== "user") return { wallets: [], transactions: [] };
  return modelGateway.readBalance(user.id, page);
}

export async function issueRechargeCard(req: Request, amount: string) {
  await authorize(req);
  return modelGateway.issueCard(amount);
}

export async function redeemRechargeCard(req: Request, code: string) {
  assertAppRequest(req);
  const user = requestIdentity(req);
  if (user?.role !== "user") throw Object.assign(new Error("请使用普通账号兑换充值卡"), { status: 403 });
  const before = await modelGateway.readBalance(user.id);
  const snapshot = await modelGateway.redeemCard(user.id, code);
  const available = (balance: typeof before) => Number(balance.wallets.find(wallet => wallet.currency === "CNY")?.available ?? 0);
  const credited = available(snapshot) - available(before);
  // ACT: 卡密同时对齐 Lumo 钱包和上游子额度；上游失败不回滚已入账的钱包，交由对账补齐。
  if (credited > 0) {
    try { await hosting.addSubAccountQuota(user.id, Math.floor(credited * quotaPerCny)); }
    catch (error) { console.error("Lumo 上游额度对齐失败", error instanceof Error ? error.message : String(error)); }
  }
  return snapshot;
}

// 对账：列出用户的「钱包可用 / 上游 remain / 差额」，供后台或脚本一键对齐。
export async function listUpstreamAlignment(req: Request, query: { search?: string; status?: "all" | "enabled" | "disabled"; page?: number; pageSize?: number }) {
  await authorize(req);
  const page = query.page ?? 1;
  const pageSize = Math.min(query.pageSize ?? 20, 100);
  const listing = await listUsers(req, { search: query.search ?? "", status: query.status ?? "all", page, pageSize });
  const users = (listing as { users?: { id: string; userName: string; disabled?: boolean }[] }).users ?? [];
  const rows: unknown[] = [];
  for (const user of users) {
    const balance = await modelGateway.readBalance(user.id);
    const walletYuan = walletAvailableYuan(balance);
    const targetQuota = quotaFromYuan(walletYuan);
    const upstream = await upstreamQuota(user.id);
    rows.push({
      userId: user.id, userName: user.userName, disabled: user.disabled === true,
      walletYuan, targetQuota,
      upstreamQuota: upstream.available ? upstream.remainingQuota : null,
      diff: upstream.available ? upstream.remainingQuota - targetQuota : null,
      ...(upstream.available ? {} : { upstreamError: upstream.reason }),
    });
  }
  return { ...listing, rows, quotaPerCny, page, pageSize };
}

async function alignOneUpstream(userId: string) {
  const targetQuota = await expectedSubAccountQuota(userId);
  const result = await hosting.alignSubAccountQuota(userId, targetQuota);
  return { userId, targetQuota, ...result };
}

// 单用户对齐：按钱包可用余额把上游 remain_quota 设为绝对值（幂等）。
export async function alignUserUpstream(req: Request, userId: string) {
  await authorize(req);
  return alignOneUpstream(userId);
}

// 全量对齐：分页遍历用户，按钱包值把上游额度设成绝对值（幂等；上限 5000 用户/次）。
export async function alignAllUpstream(req: Request) {
  await authorize(req);
  let page = 1;
  let checked = 0;
  let changed = 0;
  let failed = 0;
  const changedRows: unknown[] = [];
  const failedRows: unknown[] = [];
  while (page <= 50) {
    const listing = await listUsers(req, { search: "", status: "all", page, pageSize: 100 });
    const users = (listing as { users?: { id: string; userName: string }[] }).users ?? [];
    if (!users.length) break;
    for (const user of users) {
      checked += 1;
      try {
        const result = await alignOneUpstream(user.id);
        if (result.changed) {
          changed += 1;
          changedRows.push({ userId: user.id, userName: user.userName, before: result.before, after: result.after });
        }
      } catch (error) {
        failed += 1;
        failedRows.push({ userId: user.id, userName: user.userName, error: error instanceof Error ? error.message : String(error) });
      }
    }
    const total = Number((listing as { total?: number }).total ?? 0);
    if (total ? page * 100 >= total : users.length < 100) break;
    page += 1;
  }
  return { checked, changed, failed, changedRows, failedRows };
}

// 托管充值：Lumo 内支付成功后由服务端调用，调大该用户算力汇子账号 remain_quota。
// ACT: 支付网关尚不存在，此方法当前仅对超管开放；接入真实支付后由支付回调持服务端凭据调用，不能在用户端凭自报金额充值。
export async function rechargeUserSubAccount(req: Request, userId: string, quota: number) {
  await authorize(req);
  return { remainingQuota: await hosting.rechargeUserSubAccount(userId, quota) };
}
