import type { ToolPlugin } from "@lumo/tools-scaffold/runtime";

// 本插件只提供确认卡片：歌词 MV 的工具与确认流程都在服务端 Agent 中，
// 这里不注册任何新工具，只让界面有组件可渲染。
const plugin: ToolPlugin = {
  validateConfig(config) {
    if (Object.keys(config).length) throw new Error("歌词 MV 确认工具没有配置项");
    return {};
  },
  createTools() {
    return [];
  },
};

export default plugin;
