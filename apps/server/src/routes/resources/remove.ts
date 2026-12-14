import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { removeResource } from "@/utils/resources/registry";

export default Router().post("/", async (req, res) => {
  const { id, version, force } = req.body ?? {};
  if (typeof id !== "string" || !id.trim() || typeof version !== "string" || !version.trim()) {
    throw Object.assign(new Error("缺少资源 id 或版本"), { status: 400 });
  }
  await removeResource(id.trim(), version.trim(), force === true);
  res.json(success({ removed: true }));
});
