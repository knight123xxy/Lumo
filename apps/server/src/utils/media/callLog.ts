import { appendFile, mkdir, readdir, readFile, stat } from "@lumo/file";
import { dirname, join } from "node:path";
import { z } from "zod";
import conf from "@/utils/conf";

/**
 * 调用日志：按渠道与任务查请求报文（批次 E）。
 * ACT: 只记录媒体生成入口的请求摘要，不新建日志框架；报文先脱敏再落盘，密钥与授权头一律不写。
 */
const logFolder = "callLog";
const maxBodyChars = 8_000;
const redactKeys = /^(api_?key|authorization|token|secret|password|access_?token)$/i;

export const callLogEntry = z.strictObject({
  at: z.string().datetime(),
  channel: z.string().min(1).max(120),
  mediaType: z.enum(["image", "video", "audio"]),
  modelId: z.string().min(1).max(200),
  taskId: z.string().min(1).max(120).optional(),
  nodeId: z.string().min(1).max(256).optional(),
  request: z.unknown(),
});
export type CallLogEntry = z.infer<typeof callLogEntry>;

/** 递归抹掉密钥类字段，并把超长报文截断，避免日志本身变成泄漏源。 */
export function redactRequest(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 64).map(item => redactRequest(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (redactKeys.test(key)) { out[key] = "[redacted]"; continue; }
      if (typeof item === "string" && item.length > 2000) { out[key] = `${item.slice(0, 2000)}…`; continue; }
      out[key] = redactRequest(item, depth + 1);
    }
    return out;
  }
  return value;
}

function logPath(date: string) {
  return join(dirname(conf.path), logFolder, `${date}.jsonl`);
}

/** 记录一次调用；写失败不影响生成，只吞掉这一条日志。 */
export async function recordCall(entry: Omit<CallLogEntry, "at">) {
  const at = new Date().toISOString();
  const body = JSON.stringify({ ...entry, request: redactRequest(entry.request), at });
  const path = logPath(at.slice(0, 10));
  try {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, `${body.length > maxBodyChars * 4 ? body.slice(0, maxBodyChars * 4) : body}\n`, "utf8");
  } catch {
    /* ACT: 日志是旁路能力，不能因为它写不进去就让生成失败。 */
  }
}

export const callLogQuery = z.strictObject({
  channel: z.string().trim().min(1).max(120).optional(),
  taskId: z.string().trim().min(1).max(120).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.number().int().min(1).max(200).default(50),
});

/** 按渠道与任务查最近的调用记录；日期缺省取今天，读不到就是空结果。 */
export async function queryCallLog(raw: unknown) {
  const input = callLogQuery.parse(raw);
  const date = input.date ?? new Date().toISOString().slice(0, 10);
  const path = logPath(date);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return { date, total: 0, entries: [] as CallLogEntry[] };
  const lines = (await readFile(path, "utf8")).split("\n").filter(Boolean);
  const entries: CallLogEntry[] = [];
  for (const line of lines.reverse()) {
    let parsed: CallLogEntry;
    try { parsed = callLogEntry.parse(JSON.parse(line)); } catch { continue; }
    if (input.channel && parsed.channel !== input.channel) continue;
    if (input.taskId && parsed.taskId !== input.taskId) continue;
    entries.push(parsed);
    if (entries.length >= input.limit) break;
  }
  return { date, total: entries.length, entries };
}

/** 列出有日志的日期，供界面按天翻查。 */
export async function listCallLogDates() {
  const folder = join(dirname(conf.path), logFolder);
  const info = await stat(folder).catch(() => null);
  if (!info?.isDirectory()) return [];
  return (await readdir(folder)).filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
    .map(name => name.replace(".jsonl", "")).sort().reverse().slice(0, 60);
}