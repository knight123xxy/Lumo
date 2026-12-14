import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { getResourceDownloadStatus } from "@/utils/resources/downloader";

export default Router().get("/", async (req, res) => {
  const taskId = typeof req.query.taskId === "string" ? req.query.taskId : "";
  if (!taskId) throw Object.assign(new Error("缺少 taskId"), { status: 400 });
  const status = getResourceDownloadStatus(taskId);
  if (!status) throw Object.assign(new Error("下载任务不存在或已结束（已安装的资源请看列表）"), { status: 404 });
  res.json(success(status));
});
