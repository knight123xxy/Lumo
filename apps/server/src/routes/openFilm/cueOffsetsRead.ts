import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

export default Router().post("/", validateFields(u.openFilm.openFilmProbeFields), u.openFilm.readOpenFilmCueOffsetsHandler);
