import u from "@/utils";
import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { marketCatalog } from "@/lib/marketCatalog";

export default Router().get("/", async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  res.set("Cache-Control", "no-store");
  const { revision, cases, source } = await marketCatalog();
  res.set("ETag", `"${revision}"`);
  // ACT: 清单线上化后客户端按键缓存；命中则 304，不重绘列表。
  if (req.get("if-none-match") === `"${revision}"`) return res.status(304).end();
  res.json(success({ revision, cases, source }));
});
