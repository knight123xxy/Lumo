import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ userId: z.uuid().optional() }), async (req, res) => {
  const userId = (req.body as { userId?: string }).userId;
  const result = userId ? await u.multiTenant.alignUserUpstream(req, userId) : await u.multiTenant.alignAllUpstream(req);
  res.set("Cache-Control", "no-store").json(success(result));
});
