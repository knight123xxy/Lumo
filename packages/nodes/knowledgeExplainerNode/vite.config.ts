import { createNodeConfig } from "@lumo/nodes-scaffold";

// 输出到本工作树的构建目录，避免与共享脚手架默认路径（其他工作树）冲突。
export default createNodeConfig({
  name: "knowledgeExplainerNode",
  displayName: "知识讲解",
  author: "Lumo",
  github: "https://github.com/HBAI-Ltd/Toonflow-app",
}, import.meta.url, { outDir: "../../../build/nodes" });