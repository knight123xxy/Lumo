import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

export default Router().post("/", validateFields(u.lyricMv.previewStartFields), u.lyricMv.previewStart);
