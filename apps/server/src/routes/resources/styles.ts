import { Router } from "express";
import { success } from "@/lib/responseFormat";
import { listStyleIndex } from "@/utils/resources/styleIndex";

export default Router().get("/", async (_req, res) => {
  res.json(success(await listStyleIndex()));
});
