import { Router } from "express";
import { validateFields } from "@/lib/middleware";
import u from "@/utils";

export default Router().post("/", validateFields(u.filmWorkflow.transitionPreviewStatusFields, "body"), u.filmWorkflow.transitionPreviewStatus);
