import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { activateResource } from "@/utils/resources/registry";

export default Router().post("/", async (req, res) => {
  const { id, version } = req.body ?? {};
  if (typeof id !== "string" || !id.trim() || typeof version !== "string" || !version.trim()) {
    throw Object.assign(new Error("缺少资源 id 或版本"), { status: 400 });
  }
  res.json(success(await activateResource(id.trim(), version.trim())));
});
