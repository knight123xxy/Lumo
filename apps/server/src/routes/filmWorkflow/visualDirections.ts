import { Router } from "express";
import u from "@/utils";

export default Router().post("/", u.filmWorkflow.listVisualDirections);
