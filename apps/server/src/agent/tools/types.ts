import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { CanvasContext, QuestionContext } from "@lumo/tools-scaffold/runtime";

/** 模块创建工具时可用的上下文（与 createAgentTools 的参数对应）。 */
export type ToolModuleContext = {
  cwd: string;
  canvas?: CanvasContext;
  question?: QuestionContext;
};

/**
 * 一个功能域的工具贡献者（catalog/*.ts 的默认导出形状）。
 * ACT(task-83)：工具按业务边界拆成独立模块，模块之间禁止互相 import 业务实现；
 * create() 抛错由 loader 隔离，只丢本模块工具，其余功能照常。
 */
export type ToolModule = {
  /** 稳定 id，用于启用开关（settings.agent.disabledToolModules / LUMO_DISABLED_TOOL_MODULES）与日志 */
  readonly id: string;
  /** 人类可读名（日志用） */
  readonly label: string;
  create(context: ToolModuleContext): ToolDefinition[] | Promise<ToolDefinition[]>;
};
