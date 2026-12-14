import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { cancelResourceDownload } from "@/utils/resources/downloader";

export default Router().post("/", async (req, res) => {
  const { taskId } = req.body ?? {};
  if (typeof taskId !== "string" || !taskId.trim()) throw Object.assign(new Error("缺少 taskId"), { status: 400 });
  res.json(success({ cancelled: cancelResourceDownload(taskId.trim()) }));
});
