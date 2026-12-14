import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { listWorkspaceProjects } from "@/utils/workspace/projects";

import type { ToolModule } from "../types";

export const toolModule: ToolModule = {
  id: "project",
  label: "工作区项目",
  create({ cwd: _cwd, canvas: _canvas, question: _question }) {
    const tools: ToolDefinition[] = [];
  // 只读工具：Agent 目前只有「改」没有「看」，这两个补上「我有哪些项目 / 我还剩多少算力」。
  const listProjectsInput = z.strictObject({
    limit: z.number().int().min(1).max(50).optional(),
  });
  tools.push({
    name: "listProjects", label: "列出工作区项目",
    description: "列出本机工作区里的项目（名称、最近修改时间、是否已有时间线）。"
      + "当用户问「我有哪些项目」「我之前做的那个片」「我上周做的工程」「我的项目在哪」时，先调用它再回答；"
      + "默认返回最近修改的 10 个，可用 limit 调整（1-50）。只读，不会修改任何项目。",
    parameters: z.toJSONSchema(listProjectsInput), executionMode: "sequential",
    async execute(_id, input) {
      const { limit = 10 } = listProjectsInput.parse(input);
      try {
        const projects = await listWorkspaceProjects(limit);
        const payload = {
          status: "ok" as const,
          count: projects.length,
          projects,
          hint: projects.length
            ? "按最近修改倒序；要看某个项目里的内容，用其它工具读它的时间线/素材。"
            : "工作区里还没有项目（可在 Lumo 首页新建项目）。",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const payload = { status: "unknown" as const, reason: `读取工作区项目失败：${reason}` };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      }
    },
  });

    return tools;
  },
};
