import { t } from "@/lib/i18n";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { CanvasContext, QuestionContext } from "@lumo/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { createMcpAgentTools } from "@/utils/mcp/servers";
import { listNodeServerTools, loadNodeServerTool } from "@/utils/plugins/nodes";
import { listTools, loadTool, validateToolConfig } from "@/utils/plugins/tools";
import { createAgentToolContext } from "./context";
import type { AgentTextTransport } from "@/agent/runtime/types";

// ACT(task-83)：index 只做「收集 + 崩溃隔离 + 禁用开关」，工具实现按功能域在 catalog/*.ts。
// 新增能力 = 新建 catalog/xxx.ts（导出 toolModule）→ syncToolCatalog 自动登记，无需改本文件。
export { createAgentToolContext } from "./context";
export { matchMediaModel } from "./catalog/mediaGeneration";

export async function createAgentTools(cwd: string, canvas?: CanvasContext, question?: QuestionContext, includeMcp = true,
  textTransport?: AgentTextTransport): Promise<ToolDefinition[]> {
  const tools: ToolDefinition[] = [];
  const { loadToolModules, disabledToolModules } = await import("./loader");
  const { toolModules } = await import("./catalog/registry.generated");
  const moduleResult = await loadToolModules({
    modules: toolModules,
    context: { cwd, canvas, question },
    disabled: disabledToolModules(conf.get("settings", {})),
  });
  tools.push(...moduleResult.tools);

  // 节点插件 / 工具插件 / MCP 仍是外部贡献；任一项报错不应影响 catalog 工具，逐个 try/catch 隔离。
  const context = createAgentToolContext(cwd, {}, canvas, question);
  const names = new Set(tools.map(tool => tool.name));
  function appendTools(definitions: ToolDefinition[], prompt: string, label: string) {
    for (const tool of definitions) {
      if (!tool.name || typeof tool.execute !== "function") throw new Error(t`${label} 返回了无效的工具`);
      if (names.has(tool.name)) throw new Error(t`工具名称重复：${tool.name}`);
      names.add(tool.name);
      tools.push({ ...tool, promptGuidelines: [...(prompt ? [prompt] : []), ...(tool.promptGuidelines ?? [])] });
    }
  }
  const nodeServices = await listNodeServerTools();
  for (const item of nodeServices) {
    try {
      const { plugin, metadata, config } = await loadNodeServerTool(item.name);
      appendTools(await plugin.createTools({ ...context, config }), metadata.prompt ?? "", item.displayName);
    } catch (error) {
      console.warn(`[tools] 节点工具装载失败（已跳过）：${item.displayName}`, error instanceof Error ? error.message : error);
    }
  }
  for (const item of await listTools()) {
    if (nodeServices.some(node => node.name === item.name)) continue;
    if (!item.enabled) continue;
    try {
      if (item.loadError) throw new Error(item.loadError);
      const { plugin, metadata } = await loadTool(item.name);
      const config = validateToolConfig(plugin, item.config);
      appendTools(await plugin.createTools({ ...context, config }), metadata.prompt ?? "", item.displayName);
    } catch (error) {
      console.warn(`[tools] 工具插件装载失败（已跳过）：${item.displayName}`, error instanceof Error ? error.message : error);
    }
  }
  if (includeMcp) {
    try { appendTools(await createMcpAgentTools(), "", "MCP"); }
    catch (error) { console.warn("[tools] MCP 工具装载失败（已跳过）", error instanceof Error ? error.message : error); }
  }
  console.info(`[tools] 已装载 ${tools.length} 个工具（catalog 模块 ${moduleResult.loaded.length} 个，跳过 ${moduleResult.skipped.length} 个）`);
  return tools;
}
