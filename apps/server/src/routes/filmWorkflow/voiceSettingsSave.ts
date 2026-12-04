import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";

export default Router().post("/", validateFields(u.filmWorkflow.saveVoiceSettingsFields), u.filmWorkflow.writeVoiceSettings);
