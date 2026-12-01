import { Router } from "express";
import { z } from "zod";
import { billingPageSchema } from "@lumo/multi-tenant-billing/config";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().get("/", validateFields({ userId: z.uuid(), page: billingPageSchema }, "query"), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.getUserBilling(req, String(req.query.userId), req.query.page === undefined ? undefined : Number(req.query.page))));
});
