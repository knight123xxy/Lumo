import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { getChannel } from "@/utils/channel";
import { hosting } from "@/utils/channel/hosting";
import { getAccountToken } from "@/utils/ai/provider";
import { modelGateway } from "@/utils/multiTenant/gateway";
import { currentIdentity } from "@/utils/multiTenant/context";

import type { ToolModule } from "../types";

export const toolModule: ToolModule = {
  id: "account",
  label: "账号与余额",
  create({ cwd: _cwd, canvas: _canvas, question: _question }) {
    const tools: ToolDefinition[] = [];
  tools.push({
    name: "readAccountBalance", label: "查询账号余额",
    description: "查询当前 Lumo 账号的剩余算力/积分与今日消耗。"
      + "当用户问「我还剩多少算力」「我的额度/积分还剩多少」「今天用了多少」时调用；"
      + "未登录或接口不可达时返回 status=unknown 与原因，绝不编造数字。只读，不消耗算力。",
    parameters: z.toJSONSchema(z.strictObject({})), executionMode: "sequential",
    async execute() {
      const unknown = (reason: string) => {
        const payload = { status: "unknown" as const, reason };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      };
      const token = getAccountToken();
      if (!token) return unknown("未登录 Lumo 账号，无法查询余额；可在「设置 → 账号」登录后重试");
      try {
        const preview = await getChannel().getPreviewData({ token });
        const today = preview.daily?.at(-1);
        // 平台模式：再补一条托管子账号余额（查不到就注明 unknown，不影响账号余额返回）。
        let platform: { balance: number } | { unknown: string } | undefined;
        if (modelGateway.enabled()) {
          const actor = currentIdentity();
          if (actor?.role === "user") {
            platform = await hosting.getUserSubAccountKey(actor.id)
              .then(key => hosting.getBalance(key))
              .then(balance => ({ balance }))
              .catch(error => ({ unknown: error instanceof Error ? error.message : String(error) }));
          } else {
            platform = { unknown: "当前不是子账号身份，无法查询平台子账号余额" };
          }
        }
        const payload = {
          status: "ok" as const,
          balance: {
            totalPoints: preview.totalPoints,
            bonusBalance: preview.bonusBalance,
            totalConsumption: preview.totalConsumption,
          },
          ...(today ? { today: { date: today.date, total: today.total } } : {}),
          ...(platform ? { platform } : {}),
          unit: "算力点数（Lumo 账号口径）",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      } catch (error) {
        return unknown(`查询账号余额失败：${error instanceof Error ? error.message : String(error)}`);
      }
    },
  });

    return tools;
  },
};
