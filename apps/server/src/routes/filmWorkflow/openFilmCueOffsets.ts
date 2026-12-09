import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

export default Router().post("/", validateFields(u.filmWorkflow.openFilmCueOffsetsFields), u.filmWorkflow.saveOpenFilmCueOffsets);
