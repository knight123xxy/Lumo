import { z } from "zod";
import { modelAmountSchema } from "@lumo/multi-tenant-models/config";

export const billingCurrencySchema = z.enum(["CNY", "USD"]);
export const billingCreditSchema = z.strictObject({
  userId: z.uuid(),
  currency: billingCurrencySchema,
  amount: modelAmountSchema.refine(value => /[1-9]/.test(value), "充值金额必须大于 0"),
  requestId: z.uuid(),
  note: z.string().trim().max(256).optional(),
});
const tokenCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const billingUsageSchema = z.strictObject({
  input: tokenCount.optional(),
  output: tokenCount.optional(),
  cacheRead: tokenCount.optional(),
  cacheWrite: tokenCount.optional(),
  requests: tokenCount.optional(),
  seconds: z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
});

export type BillingCurrency = z.infer<typeof billingCurrencySchema>;
export type BillingCredit = z.infer<typeof billingCreditSchema>;
export type BillingUsage = z.infer<typeof billingUsageSchema>;
export type BillingWallet = { currency: BillingCurrency; balance: string; reserved: string; available: string };
export const billingPageSchema = z.string().regex(/^[1-9][0-9]{0,8}$/).optional();
export const billingTokenUsageSchema = billingUsageSchema.pick({ input: true, output: true, cacheRead: true, cacheWrite: true }).strip();
export type BillingTransaction = {
  id: string;
  kind: "credit" | "model";
  status: "reserved" | "settled" | "released";
  amount: string;
  currency: BillingCurrency;
  createdAt: number;
  label: string;
  note: string;
  usage?: z.infer<typeof billingTokenUsageSchema>;
};
export type BillingSnapshot = { wallets: BillingWallet[]; transactions: BillingTransaction[]; hasMore?: boolean };

/** 账目 Token 列：只显示实际记录的字段，未记录返回「未记录」，0 也是有效值。 */
export function formatBillingTokens(usage: BillingTransaction["usage"], missing = "未记录") {
  if (!usage) return missing;
  return [["input", "入"], ["output", "出"], ["cacheRead", "读缓存"], ["cacheWrite", "写缓存"]]
    .flatMap(([key, label]) => typeof usage[key as keyof typeof usage] === "number" ? [`${label} ${usage[key as keyof typeof usage]}`] : [])
    .join(" · ") || missing;
}
export type BillingChargeReceipt = { status: "reserved" | "settled" | "released"; amount: string; currency: BillingCurrency };
export type BillingReleaseMetadata = { actorId: string; reason: string };
export type BillingSettlement = { amount: string; currency: BillingCurrency; capped: boolean; status: "settled" | "released" };
