import { Router } from "express";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields(u.mediaCallLog.callLogQuery.shape), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.mediaCallLog.queryCallLog(req.body)));
});
