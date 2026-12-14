import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { startResourceDownload } from "@/utils/resources/downloader";

export default Router().post("/", async (req, res) => {
  const { id, version } = req.body ?? {};
  if (typeof id !== "string" || !id.trim()) throw Object.assign(new Error("缺少资源 id"), { status: 400 });
  res.json(success(await startResourceDownload(id.trim(), typeof version === "string" ? version.trim() : undefined)));
});
