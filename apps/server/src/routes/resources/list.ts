import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { listResourceStates } from "@/utils/resources/registry";

export default Router().get("/", async (_req, res) => {
  res.json(success(await listResourceStates()));
});
