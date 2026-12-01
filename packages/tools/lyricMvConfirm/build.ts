import { createToolConfig } from "@lumo/tools-scaffold";

// 只提供交互组件：歌词 MV 的工具本身在服务端 Agent 里注册，
// 这里把它们的确认卡片挂到确认组件上，避免「该工具未提供可用的交互组件」。
await createToolConfig({
  name: "lyricMvConfirm",
  displayName: "歌词 MV 确认",
  description: "为歌词 MV 的预览、改词与导出提供确认卡片。",
  author: "Lumo",
  github: "https://github.com/HBAI-Ltd/Toonflow-app",
  prompt: "",
  configRules: [],
  components: {
    renderLyricMvPreview: "src/confirmCard.vue",
    editLyricMvScene: "src/confirmCard.vue",
    exportLyricMvSelection: "src/confirmCard.vue",
  },
}, import.meta.url);