import { z } from "zod";
import type { Request, Response } from "express";
import { mkdir, readFile, writeAtomic } from "@lumo/file";
import { success } from "@/lib/responseFormat";
import { assertAppRequest } from "@/utils/mcp/control";
import { resolveWorkspace } from "@/utils/workspace";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { emptyWorkflow, workflowDocument, type WorkflowDocument } from "./model";

const projectFile = "filmWorkflow/project.json";
const directoryField = z.string().min(1).max(4096);

async function readDocument(workspace: string) {
  const { path } = await resolveWorkspacePath(workspace, projectFile, true);
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (text === null) return null;
  const parsed = workflowDocument.safeParse(JSON.parse(text));
  if (!parsed.success) throw Object.assign(new Error("知识讲解工程文件无效"), { status: 422 });
  return parsed.data;
}

async function writeDocument(workspace: string, document: WorkflowDocument) {
  const folder = await resolveWorkspacePath(workspace, "filmWorkflow", true);
  await mkdir(folder.path, { recursive: true });
  const { path } = await resolveWorkspacePath(workspace, projectFile);
  await writeAtomic(path, JSON.stringify({ ...document, updatedAt: new Date().toISOString() }, null, 2));
}

// 每个项目一份知识讲解工程，首次读取时按空工程初始化，不写入占位内容。
export const getFields = { directory: directoryField };
export const getSchema = z.strictObject(getFields);

export async function get(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory } = getSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = await readDocument(workspace);
  if (document) return res.set("Cache-Control", "no-store").json(success(document));
  res.set("Cache-Control", "no-store").json(success(emptyWorkflow()));
}

/** 保存用户已确认的阶段性产物。未给出的字段保持原值。 */
export const saveFields = {
  directory: directoryField,
  plan: workflowDocument.shape.plan,
  sources: workflowDocument.shape.sources,
  facts: workflowDocument.shape.facts,
  script: workflowDocument.shape.script,
  style: workflowDocument.shape.style,
  shots: workflowDocument.shape.shots,
};
const saveSchema = z.strictObject({
  directory: directoryField,
  plan: workflowDocument.shape.plan.optional(),
  sources: workflowDocument.shape.sources.optional(),
  facts: workflowDocument.shape.facts.optional(),
  script: workflowDocument.shape.script.optional(),
  style: workflowDocument.shape.style.optional(),
  shots: workflowDocument.shape.shots.optional(),
  stages: z.record(z.string(), z.enum(["empty", "draft", "confirmed", "failed"])).optional(),
});
export const saveSchemaFields = saveSchema.shape;

export async function save(req: Request, res: Response) {
  assertAppRequest(req);
  const input = saveSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  const previous = (await readDocument(workspace)) ?? emptyWorkflow();
  const next: WorkflowDocument = {
    ...previous,
    ...(input.plan ? { plan: input.plan } : {}),
    ...(input.sources ? { sources: input.sources } : {}),
    ...(input.facts ? { facts: input.facts } : {}),
    ...(input.script ? { script: input.script } : {}),
    ...(input.style ? { style: input.style } : {}),
    ...(input.shots ? { shots: input.shots } : {}),
    ...(input.stages ? { stages: { ...previous.stages, ...input.stages } as WorkflowDocument["stages"] } : {}),
  };
  workflowDocument.parse(next);
  await writeDocument(workspace, next);
  res.set("Cache-Control", "no-store").json(success(next));
}

// 选题：首版在未选题时给出一组候选，每项写明具体问题和一句画面讲法。
const topics = [
  { id: "lightning", title: "闪电离你有多远？", angle: "用数秒和除法把雷声延迟换算成距离", visuals: "纸城侧视，声波向观察者传播，两条距离尺并列", domain: "自然现象" },
  { id: "moon-distance", title: "月亮离我们到底多远？", angle: "用激光往返时间和光速换算地月距离", visuals: "地球与月球之间拉出一条激光线，时间读数同步跳动", domain: "天文" },
  { id: "ocean-pressure", title: "深海里为什么压不扁鱼？", angle: "用身体内外压力差解释深海生物的适应结构", visuals: "剖面下潜，压力数值随深度上升，鱼的体腔同步示意", domain: "生物" },
  { id: "sleep-debt", title: "熬夜欠下的觉能补回来吗？", angle: "用睡眠周期和数据说明补觉的边界", visuals: "一条逐日累积的欠账柱状图，旁边是第二天的状态曲线", domain: "健康" },
  { id: "money-inflation", title: "十年前的100块现在值多少？", angle: "用购买力变化解释通货膨胀", visuals: "同一篮商品在两个年份的价格牌并排变化", domain: "经济" },
  { id: "coffee-half-life", title: "一杯咖啡能撑多久？", angle: "用半衰期的思路理解咖啡因代谢", visuals: "体内咖啡因浓度曲线，每过一个半衰期折半", domain: "健康" },
];
export const proposeTopicsFields = { directory: directoryField, domain: z.string().trim().max(60).optional() };
const proposeTopicsSchema = z.strictObject(proposeTopicsFields);

export async function proposeTopics(req: Request, res: Response) {
  assertAppRequest(req);
  const { domain } = proposeTopicsSchema.parse(req.body);
  const matched = domain ? topics.filter(topic => topic.domain.includes(domain)) : [];
  const inDomain = matched.length >= 3;
  const picked = (inDomain ? matched : topics).slice(0, 3);
  res.set("Cache-Control", "no-store").json(success({ topics: picked, source: inDomain ? "domain" : "mixed" }));
}