import { Router } from "express";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", async (_req, res) => {
  res.set("Cache-Control", "no-store").json(success({ dates: await u.mediaCallLog.listCallLogDates() }));
});
