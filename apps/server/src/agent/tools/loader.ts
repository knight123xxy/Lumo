import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { ToolModule, ToolModuleContext } from "./types";

export type ToolModuleSkip = { id: string; reason: string };
export type ToolModuleLoadResult = { tools: ToolDefinition[]; loaded: string[]; skipped: ToolModuleSkip[] };

/**
 * ACT(task-83)：模块化装载 + 崩溃隔离。
 * - 单个模块 create() 抛错 → 只丢该模块的工具，其余模块照常装载（打 warn）。
 * - disabled 可同时包含「模块 id」和「工具名」：模块 id 跳过整个模块，工具名在装载后过滤掉。
 */
export async function loadToolModules({ modules, context, disabled = [] }: {
  modules: readonly ToolModule[];
  context: ToolModuleContext;
  disabled?: readonly string[];
}): Promise<ToolModuleLoadResult> {
  const loaded: string[] = [];
  const skipped: ToolModuleSkip[] = [];
  const tools: ToolDefinition[] = [];
  const disabledSet = new Set(disabled);
  for (const module of modules) {
    if (disabledSet.has(module.id)) {
      skipped.push({ id: module.id, reason: "被设置禁用" });
      continue;
    }
    try {
      const contributed = await module.create(context);
      if (!Array.isArray(contributed)) throw new Error("模块未返回工具数组");
      tools.push(...contributed);
      loaded.push(module.id);
    } catch (error) {
      skipped.push({ id: module.id, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  const filtered = tools.filter(tool => !disabledSet.has(tool.name));
  const skippedCount = disabled.filter(id => !modules.some(module => module.id === id)).length;
  if (skipped.length) console.warn(`[tools] 跳过 ${skipped.length} 个模块：${skipped.map(item => `${item.id}（${item.reason}）`).join("；")}`);
  console.info(`[tools] 模块装载 ${loaded.length}/${modules.length}：${loaded.join("、") || "无"}${skippedCount ? `，禁用条目 ${skippedCount}` : ""}`);
  return { tools: filtered, loaded, skipped };
}

/** 读取禁用清单：settings.agent.disabledToolModules（数组） + env LUMO_DISABLED_TOOL_MODULES（逗号分隔）。 */
export function disabledToolModules(settings: unknown, env = process.env.LUMO_DISABLED_TOOL_MODULES): string[] {
  const ids = new Set<string>();
  const agent = (settings as { agent?: { disabledToolModules?: unknown } } | null | undefined)?.agent;
  if (Array.isArray(agent?.disabledToolModules)) {
    for (const value of agent.disabledToolModules) if (typeof value === "string" && value.trim()) ids.add(value.trim());
  }
  if (typeof env === "string") {
    for (const part of env.split(",")) if (part.trim()) ids.add(part.trim());
  }
  return [...ids];
}
