import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { createSkillContext } from "@/agent/skills";
import { searchPluginMarket } from "@/lib/pluginMarket";

import type { ToolModule } from "../types";

export const toolModule: ToolModule = {
  id: "canvasInsight",
  label: "画布/技能检索",
  create({ cwd, canvas, question: _question }) {
    const tools: ToolDefinition[] = [];
  // 只读工具：画布全量节点（此前 Agent 只拿到本轮被带上的当前节点，回答不了「画布上有什么」）。
  const listCanvasNodesInput = z.strictObject({
    type: z.string().trim().min(1).max(100).optional().describe("只列该类型的节点，例如 image、video、text"),
    query: z.string().trim().max(200).optional().describe("按节点 ID 或名称过滤"),
    limit: z.number().int().min(1).max(50).optional().describe("本页最多返回多少条，默认 20"),
    cursor: z.string().max(4096).optional().describe("续页：把上一次返回的 nextCursor 原样传入"),
  });
  tools.push({
    name: "listCanvasNodes", label: "列出画布节点",
    description: "只读列出当前画布的全部节点（ID、类型、名称、是否选中），支持按类型/关键词过滤与分页。"
      + "当用户问「画布上有什么」「有哪些节点」「这个画布里的素材/分镜都有哪些」时先调用它，不要凭记忆或只按本轮带上的节点回答。"
      + "默认一页 20 条；返回 hasMore=true 时把 nextCursor 原样传回 cursor 继续。不返回节点正文与函数定义，需要细节再用其它画布工具按 ID 读。",
    parameters: z.toJSONSchema(listCanvasNodesInput), executionMode: "sequential",
    async execute(_id, input, signal) {
      const args = listCanvasNodesInput.parse(input);
      const unknown = (reason: string) => {
        const payload = { status: "unknown" as const, reason };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      };
      if (!canvas) return unknown("当前对话未连接画布，无法列出节点；请在画布项目里重新发送消息");
      try {
        const result = await canvas.call({ name: "findCanvasNodes", args: {
          limit: args.limit ?? 20,
          ...(args.type ? { types: [args.type] } : {}),
          ...(args.query ? { query: args.query } : {}),
          ...(args.cursor ? { cursor: args.cursor } : {}),
        } }, signal) as { canvasId?: string; nodes?: { id: string; type?: string; label?: string; selected?: boolean }[]; hasMore?: boolean; nextCursor?: string | null; totalNodes?: number } | undefined;
        const payload = {
          status: "ok" as const,
          canvasId: result?.canvasId,
          totalNodes: result?.totalNodes,
          count: result?.nodes?.length ?? 0,
          nodes: (result?.nodes ?? []).map(node => ({ id: node.id, type: node.type, title: node.label, ...(node.selected ? { selected: true } : {}) })),
          hasMore: !!result?.hasMore,
          ...(result?.nextCursor ? { nextCursor: result.nextCursor } : {}),
          hint: "totalNodes 是画布节点总数而非命中数；hasMore 为 true 时用 nextCursor 续页。",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      } catch (error) {
        return unknown(`读取画布节点失败：${error instanceof Error ? error.message : String(error)}`);
      }
    },
  });
  // 只读工具：技能搜索（本地已安装 + 技能市场），补 available_skills 目录「无法按关键词找」的缺口。
  const searchSkillsInput = z.strictObject({
    query: z.string().trim().min(1).max(100).describe("关键词，匹配技能名称与描述"),
    limit: z.number().int().min(1).max(20).optional().describe("每类最多返回多少条，默认 8"),
  });
  tools.push({
    name: "searchSkills", label: "搜索技能",
    description: "按关键词搜索本机已安装技能与 Lumo 技能市场，返回名称、描述、是否可用与路径。"
      + "当用户问「有没有 XXX 技能」「能不能做 XXX」「有没有现成流程」时先调用它，再决定用 read 打开哪个 SKILL.md；"
      + "available=true 表示本机已安装可直接用，false 时 reason 说明原因（未安装 / 未登录查不到市场）。只读，不安装任何东西。",
    parameters: z.toJSONSchema(searchSkillsInput), executionMode: "sequential",
    async execute(_id, input, signal) {
      const { query, limit = 8 } = searchSkillsInput.parse(input);
      const keyword = query.toLocaleLowerCase();
      const matches = (value: string | undefined) => typeof value === "string" && value.toLocaleLowerCase().includes(keyword);
      // ACT: 没有工作区时技能目录不可用，静默降级为只查市场（workdir 由会话提供）。
      let localSkills: ReturnType<ReturnType<typeof createSkillContext>["list"]> = [];
      try { localSkills = createSkillContext(cwd).list(); } catch { localSkills = []; }
      const local = localSkills.filter(skill => matches(skill.name) || matches(skill.description)).slice(0, limit).map(skill => ({
        name: skill.name, description: (skill.description ?? "").slice(0, 300), available: true, path: skill.filePath,
        source: "local" as const, ...(skill.disableModelInvocation ? { note: "该技能需用户手动触发" } : {}),
      }));
      const market: { name: string; description?: string; available: boolean; reason?: string; source: "market"; id: number; version?: string }[] = [];
      let marketNote: string | undefined;
      try {
        const result = await searchPluginMarket({ searchKeyword: query, type: "skill", page: 1, limit }, signal);
        const installed = new Set(localSkills.map(skill => skill.name.toLocaleLowerCase()));
        for (const item of result.list) {
          const isInstalled = installed.has(item.name.toLocaleLowerCase());
          market.push({ name: item.name, description: item.desc, available: isInstalled, ...(isInstalled ? {} : { reason: "未安装" }), source: "market", id: item.id, version: item.version });
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        // 渠道层未登录时会回英文；统一成产品文案，本地技能结果不受影响。
        marketNote = /login|登录|not logged/i.test(detail) ? "技能市场需要登录 Lumo 账号才能搜索；本地技能仍可用" : `技能市场暂不可用：${detail}`;
      }
      const payload = {
        status: "ok" as const,
        query,
        localCount: local.length,
        local,
        marketCount: market.length,
        market,
        ...(marketNote ? { marketNote } : {}),
        hint: local.length || market.length ? "先看 available=true 的本地技能，用 read 打开它的 SKILL.md 再执行；市场技能需用户确认后才能安装。" : "没有匹配的技能；可以换更短的关键词，或直接用现有工具完成任务。",
      };
      return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
    },
  });

    return tools;
  },
};
