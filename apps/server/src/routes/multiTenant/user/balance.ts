import { Router } from "express";
import { billingPageSchema } from "@lumo/multi-tenant-billing/config";
import { validateFields } from "@/lib/middleware";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

export default Router().get("/", validateFields({ page: billingPageSchema }, "query"), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.multiTenant.readOwnBalance(req, req.query.page === undefined ? undefined : Number(req.query.page))));
});
