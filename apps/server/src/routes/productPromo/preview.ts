import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

export default Router().post("/", validateFields(u.productPromo.requestFields), (req, res) =>
  u.productPromo.handleProductPromo(req, res, "preview"));
