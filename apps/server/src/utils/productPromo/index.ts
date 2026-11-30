import { cp, lstat, mkdir, readFile, rename, unlink } from "@lumo/file";
import { join } from "node:path";
import { z } from "zod";
import type { Request, Response } from "express";
import { assertAppRequest } from "@/utils/mcp/control";
import { resolveWorkspace } from "@/utils/workspace";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { renderProductPromo } from "@/utils/productPromoRenderer";
import { success } from "@/lib/responseFormat";

const templateVersion = "62ace965-lumo.1";
const sourceName = `source-${templateVersion}`;
const projectFile = "productPromo/project.json";
const activeRenders = new Map<string, "preview" | "export">();
export const inputSchema = z.strictObject({
  title: z.string().trim().max(100),
  subtitle: z.string().trim().max(200),
  ending: z.string().trim().max(100),
  operationPath: z.string().trim().max(1024),
  resultPath: z.string().trim().max(1024),
});
const documentSchema = z.strictObject({
  templateVersion: z.literal(templateVersion), input: inputSchema,
  source: z.literal(`productPromo/${sourceName}`),
  preview: z.string().regex(/^productPromo\/preview-[a-f\d-]+\.png$/).optional(),
  output: z.string().regex(/^exports\/productPromo-[a-f\d-]+\.mp4$/).optional(),
});
type PromoDocument = z.infer<typeof documentSchema>;
const requestSchema = z.strictObject({ directory: z.string().min(1).max(4096), input: inputSchema.optional() });
export const requestFields = requestSchema.shape;

async function readProject(workspace: string) {
  const { path } = await resolveWorkspacePath(workspace, projectFile, true);
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!info) return;
  if (!info.isFile() || info.size > 64_000) throw Object.assign(new Error("动效工程文件无效"), { status: 400 });
  return documentSchema.parse(JSON.parse(await readFile(path, "utf8")));
}

async function validateInputs(workspace: string, input: PromoDocument["input"], render: boolean) {
  if (render && !input.title) throw Object.assign(new Error("请填写标题"), { status: 400 });
  for (const [label, path] of [["操作录屏", input.operationPath], ["结果录屏", input.resultPath]]) {
    if (!path && !render) continue;
    if (!/\.(mp4|mov|webm|m4v)$/i.test(path)) throw Object.assign(new Error(`${label}需要项目内的视频文件`), { status: 400 });
    const file = await resolveWorkspacePath(workspace, path, true);
    const info = await lstat(file.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!info?.isFile()) throw Object.assign(new Error(`${label}不存在，请重新选择素材`), { status: 400 });
  }
}

export async function handleProductPromo(req: Request, res: Response, action: "get" | "save" | "preview" | "export") {
  assertAppRequest(req);
  const { directory, input } = requestSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const respond = (document?: PromoDocument) => {
    const activeMode = activeRenders.get(workspace);
    if (!res.destroyed) res.set("Cache-Control", "no-store").json(success({ ...document, projectPath: document && projectFile,
      status: activeMode ? "rendering" : "idle", activeMode }));
  };
  if (action === "get") return respond(await readProject(workspace));
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  const { signal } = controller;
  let release: (() => void) | undefined;
  let staged: string | undefined;
  try {
    const folder = await resolveWorkspacePath(workspace, "productPromo", true);
    release = lockWorkspaceFiles([folder.path]);
    const previous = await readProject(workspace);
    const source = `productPromo/${sourceName}` as const;
    const currentInput = input ?? previous?.input ?? (action === "save" ? {
      title: "Lumo", subtitle: "用 Agent 生成配音、字幕和初剪", ending: "从一个想法，到一条成片。",
      operationPath: `${source}/media/operation.mp4`, resultPath: `${source}/media/result.mp4`,
    } : undefined);
    if (!currentInput) throw Object.assign(new Error("请先填写 Product Promo 工程素材和文案"), { status: 400 });
    signal.throwIfAborted();
    const sourceRoot = join(req.app.locals.webRoot, "cases", "productPromoSource");
    await mkdir(folder.path, { recursive: true });
    if (!previous) {
      const snapshot = await resolveWorkspacePath(workspace, source, true);
      // 仅执行随包模板。副本复制完整后才发布，失败时下次可重新复制。
      const exists = await lstat(snapshot.path).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
      if (!exists) {
        const pendingSource = await resolveWorkspacePath(workspace, `productPromo/sourcePending-${crypto.randomUUID()}`);
        await cp(sourceRoot, pendingSource.path, { recursive: true, force: false, errorOnExist: true });
        await rename(pendingSource.path, snapshot.path);
      }
    }
    await validateInputs(workspace, currentInput, action !== "save");
    signal.throwIfAborted();
    const document: PromoDocument = { ...previous, templateVersion, source, input: currentInput };
    const state = await resolveWorkspacePath(workspace, projectFile);
    await writeWorkspaceFile(state.path, JSON.stringify(document, null, 2));
    if (action === "save") return respond(document);
    const output = action === "preview" ? `productPromo/preview-${crypto.randomUUID()}.png` : `exports/productPromo-${crypto.randomUUID()}.mp4`;
    if (action === "export") await mkdir((await resolveWorkspacePath(workspace, "exports", true)).path, { recursive: true });
    staged = (await resolveWorkspacePath(workspace, `productPromo/render-${crypto.randomUUID()}.${action === "preview" ? "png" : "mp4"}`)).path;
    activeRenders.set(workspace, action);
    await renderProductPromo(sourceRoot, workspace, currentInput, staged, action, signal);
    signal.throwIfAborted();
    await rename(staged, (await resolveWorkspacePath(workspace, output)).path);
    staged = undefined;
    document[action === "preview" ? "preview" : "output"] = output;
    await writeWorkspaceFile(state.path, JSON.stringify(document, null, 2));
    activeRenders.delete(workspace);
    respond(document);
  } finally {
    if (release) activeRenders.delete(workspace);
    if (staged) await unlink(staged).catch(() => {});
    release?.();
    res.off("close", cancel);
  }
}
