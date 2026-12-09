import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

export default Router().post("/", validateFields(u.filmWorkflow.openFilmDraftFields), u.filmWorkflow.readOpenFilmCueOffsetsHandler);
