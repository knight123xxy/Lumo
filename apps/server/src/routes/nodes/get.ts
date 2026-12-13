import u from "@/utils";
import { readdir } from "@lumo/file";
import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { translateMessage } from "@/lib/i18n";

const router = Router();

export default router.get("/", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const canConfigure = u.workspace.isLocalWorkspaceRequest(req);
  // ACT(task-70)：补一次归档（启动时已做过，这里兜底旧进程/手工放回的情况）。
  await u.nodePlugins.archiveRetiredNodes().catch((error: unknown) => console.warn("[nodes] 退役节点归档失败", error));
  const files = await readdir(u.nodePlugins.nodesDirectory, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const nodes = await Promise.all(files
    .filter((file) => file.isFile() && /^[a-z][a-zA-Z0-9]*\.umd\.js$/.test(file.name) && !u.nodePlugins.isRetiredNode(file.name.slice(0, -7)))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map(async (file) => {
      const name = file.name.slice(0, -7);
      const metadata = await u.nodePlugins.readNode(name).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return null;
        return { name, displayName: name, version: "", author: "", readme: "", github: "", configRules: [], installedAt: u.conf.get("pluginInstalledAt", {})[`node:${name}`] ?? 0, loadError: translateMessage(err instanceof Error ? err.message : "节点文件无法读取") };
      });
      if (metadata === null) return null;
      return {
        loadError: "",
        ...metadata,
        marketIdentifiers: u.pluginInstall.getMarketIdentifiers("node", name),
        builtin: req.app.locals.builtinPlugins.node.has(name),
        url: `/api/nodes/files?name=${name}`,
        enabled: !files.some((entry) => entry.name === `${name}.disabled`),
        config: canConfigure ? u.nodePlugins.getNodeConfig(metadata) : {},
        canConfigure,
      };
    }));
  res.json(success(nodes.filter((node) => node !== null)));
});
