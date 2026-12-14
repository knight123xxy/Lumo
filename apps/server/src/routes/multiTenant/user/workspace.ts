import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

// ACT(A′ 2026-12-14)：远程客户端（登录后的桌面端）需要知道自己的账号工作区根目录，
// 用于「官方模型」媒体生成落到主机账号工作区后再下载回本地。只读、仅登录用户可见。
export default Router().get("/", async (req, res) => {
  const user = u.multiTenant.requestIdentity(req);
  if (!user || user.role !== "user") throw Object.assign(new Error("请先登录 Lumo"), { status: 401 });
  const root = await u.workspace.getWorkspaceRoot(req);
  res.set("Cache-Control", "no-store").json(success({ root }));
});
