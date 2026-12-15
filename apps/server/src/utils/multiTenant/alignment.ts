import { modelGateway } from "./gateway";
import { hosting } from "@/utils/channel";
import { isEnabled } from "./mode";

// ACT(task-98)：钱包是账本真相，上游子账号 remain_quota 只是执行通道。历史上入账路径早于
// 「入账同步上游额度」的代码，或人工改库绕过了同步，导致上游额度低于钱包 → 网关 reserve 成功、
// 上游预检却 402/403，用户看到「余额不足」。这里在请求前按钱包可用余额自愈，失败只记日志不阻断。
export const quotaPerCny = 71429;
const checkLifetime = 60_000;
const nextCheck = new Map<string, number>();

export function walletAvailableYuan(balance: { wallets: { currency: string; available: string | number }[] }): number {
  const wallet = balance.wallets.find(item => item.currency === "CNY");
  const value = Number(wallet?.available ?? 0);
  return Number.isFinite(value) ? value : 0;
}

export function quotaFromYuan(yuan: number): number {
  return Math.max(0, Math.floor(yuan * quotaPerCny));
}

/** 按钱包可用余额计算子账号应有额度（绝对目标）。 */
export async function expectedSubAccountQuota(userId: string): Promise<number> {
  const balance = await modelGateway.readBalance(userId);
  return quotaFromYuan(walletAvailableYuan(balance));
}

/**
 * 发请求前自愈：上游额度低于钱包可用余额就补齐到钱包值。
 * 只上调不下调；每用户 60s 最多检查一次；任何失败都不阻断本次请求。
 */
export async function ensureUpstreamAligned(userId: string): Promise<void> {
  if (!isEnabled() || !userId) return;
  const now = Date.now();
  if ((nextCheck.get(userId) ?? 0) > now) return;
  nextCheck.set(userId, now + checkLifetime);
  try {
    const target = await expectedSubAccountQuota(userId);
    const account = await hosting.getUserSubAccount(userId);
    if (account.remainingQuota >= target) return;
    const result = await hosting.alignSubAccountQuota(userId, target);
    console.info("[billing] 上游额度已自愈", {
      user: userId.slice(0, 8), before: result.before, after: result.after, walletQuota: target,
    });
  } catch (error) {
    // 上游不可用/未建子账号时不阻断：本次请求照常发起，按钱包计费。
    console.warn("[billing] 上游额度自愈失败（不阻断请求）", error instanceof Error ? error.message : String(error));
  }
}
