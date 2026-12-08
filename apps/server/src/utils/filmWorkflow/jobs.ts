import { z } from "zod";
import type { Request, Response } from "express";
import { assertAppRequest } from "@/utils/mcp/control";
import { success } from "@/lib/responseFormat";

// ACT: 工作台在 WebKit 里发请求，单请求超过约 60 秒会被判成 Load failed；而逐镜渲染、
// 内容导演、AI 审片都可能超过这个时长。这里把它们改成「领任务 → 轮询结果」，
// 由服务端自己再发一次内部请求真正执行，页面只做短请求。
type Job = { status: "running" | "done" | "error"; result?: unknown; message?: string; expiringAt: number };
const jobs = new Map<string, Job>();
const jobTtl = 15 * 60_000;

/** 允许通过任务方式执行的重接口；白名单避免把任意路由变成内部调用。 */
const heavyActions = ["renderShot", "draftContent", "review"] as const;

const directoryField = z.string().min(1).max(4096);
const jobStartSchema = z.strictObject({
  directory: directoryField,
  action: z.enum(heavyActions),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export const jobStartFields = jobStartSchema.shape;

function sweep() {
  const now = Date.now();
  for (const [id, job] of jobs) if (job.expiringAt <= now) jobs.delete(id);
}

export async function jobStart(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, action, payload } = jobStartSchema.parse(req.body);
  sweep();
  const jobId = crypto.randomUUID();
  const job: Job = { status: "running", expiringAt: Date.now() + jobTtl };
  jobs.set(jobId, job);
  const host = req.get("host");
  if (!host) throw Object.assign(new Error("缺少服务地址"), { status: 400 });
  const origin = `http://${host}`;
  void (async () => {
    try {
      const response = await fetch(`${origin}/api/filmWorkflow/${action}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          host,
          "x-lumo-workspace": "1",
        },
        body: JSON.stringify({ directory, ...payload }),
      });
      const body = await response.json() as { code?: number; data?: unknown; message?: string };
      if (body?.code === 200) Object.assign(job, { status: "done", result: body.data });
      else Object.assign(job, { status: "error", message: body?.message || `HTTP ${response.status}` });
    } catch (error) {
      Object.assign(job, { status: "error", message: error instanceof Error ? error.message : "任务执行失败" });
    } finally {
      job.expiringAt = Date.now() + jobTtl;
    }
  })();
  res.set("Cache-Control", "no-store").json(success({ jobId, status: job.status }));
}

const jobStatusSchema = z.strictObject({ directory: directoryField, jobId: z.uuid() });
export const jobStatusFields = jobStatusSchema.shape;

export function jobStatus(req: Request, res: Response) {
  assertAppRequest(req);
  const { jobId } = jobStatusSchema.parse(req.body);
  sweep();
  const job = jobs.get(jobId);
  if (!job) throw Object.assign(new Error("任务已过期，请重新发起"), { status: 404 });
  res.set("Cache-Control", "no-store").json(success({ status: job.status, result: job.result, message: job.message }));
}
