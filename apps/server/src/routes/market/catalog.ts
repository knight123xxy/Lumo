import u from "@/utils";
import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { marketCatalog, marketCatalogRevision } from "@/lib/marketCatalog";

export default Router().get("/", (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const revision = marketCatalogRevision();
  res.set("Cache-Control", "no-store");
  res.set("ETag", `"${revision}"`);
  // ACT: 阶段 1 只远程化清单，媒体仍随包；客户端带 If-None-Match 命中时直接 304，不重绘列表。
  if (req.get("if-none-match") === `"${revision}"`) return res.status(304).end();
  res.json(success({ revision, cases: marketCatalog() }));
});
