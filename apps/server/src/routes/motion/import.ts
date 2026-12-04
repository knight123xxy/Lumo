import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const runtime = z.object({
  python: z.string().optional(),
  node: z.string().optional(),
  chrome: z.string().optional(),
  ffmpegDir: z.string().optional(),
  packageManager: z.enum(["npm", "bun"]).optional(),
}).optional();

// 渲染 .motion 模板并把成片登记成工作区素材，之后可由渲染计划按相对路径引用。
export default Router().post("/", validateFields({
  pkgPath: z.string().min(1).max(4096).refine((value) => value.toLowerCase().endsWith(".motion"), "仅支持 .motion 包"),
  params: z.record(z.string(), z.unknown()),
  name: z.string().trim().min(1).max(64).optional(),
  directory: z.string().min(1).max(4096),
  runtime,
}, "body"), async (req, res) => {
  const body = req.body as {
    pkgPath: string; params: Record<string, unknown>; name?: string; directory: string;
    runtime?: { python?: string; node?: string; chrome?: string; ffmpegDir?: string; packageManager?: "npm" | "bun" };
  };
  const workspace = await u.workspace.resolveWorkspace(req, body.directory);
  res.json(success(await u.motion.renderMotionAsset(workspace, body)));
});
