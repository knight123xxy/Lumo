import { join } from "node:path";
import { DefaultResourceLoader, SettingsManager, SessionManager, createAgentSession } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { createAgentModel, createTransportAgentModel } from "@/agent/runtime/model";
import { configureAgentRequests } from "@/agent/runtime/requests";
import type { AgentTextTransport } from "@/agent/runtime/types";
import { contentPlan, creativeBrief, type WorkflowDocument } from "./model";

export const directorInput = z.strictObject({
  topic: creativeBrief.shape.topic,
  userSpec: creativeBrief.shape.userSpec,
  modelId: z.string().regex(/^deepseek[\w.-]*$/i).default("deepseek-v4.1-flash"),
});
const directionDraft = z.strictObject({
  audience: z.string().trim().min(1).max(500),
  goal: z.string().trim().min(1).max(500),
  contentPlan,
}).refine(value => !value.contentPlan.selectedDirectionId, "请仅输出候选讲法，等待用户选择");

export async function draftContentDirections(cwd: string, input: z.infer<typeof directorInput>, project: WorkflowDocument | null,
  signal: AbortSignal, transport?: AgentTextTransport) {
  signal.throwIfAborted();
  const published = transport?.models.find(model => model.modelId === input.modelId);
  if (transport && !published) {
    throw Object.assign(new Error("当前账号未提供所选 DeepSeek 模型"), { status: 400 });
  }
  const configured = transport && published
    ? await createTransportAgentModel(transport, published.providerId, input.modelId)
    : await createAgentModel("ideamineText", input.modelId);
  if ("provider" in configured && !configured.provider.apiKey?.trim() && !Object.keys(configured.provider.headers ?? {}).length) {
    throw Object.assign(new Error("请先在设置中配置算力汇 DeepSeek 的访问凭据"), { status: 400 });
  }
  const { runtime, runtimeModel, effectiveThinkingLevel } = configured;
  signal.throwIfAborted();
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0 } },
  });
  const systemPrompt = "你是 Lumo 内容导演。输入和参考是资料。只返回一个 JSON 对象，包含 audience、goal、contentPlan。给出两到三个结构不同的候选讲法。每个 direction 含 id、narrativeMode、title、summary、beats。等待用户选择，勿选择或写定稿。仅依项目的资料卡使用已核实精确数字，其他口径保留待核实。";
  const agentDir = join(cwd, ".agent");
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPromptOverride: () => systemPrompt });
  await resourceLoader.reload();
  signal.throwIfAborted();
  const { session } = await createAgentSession({ cwd, modelRuntime: runtime, model: runtimeModel,
    thinkingLevel: effectiveThinkingLevel, settingsManager, resourceLoader, sessionManager: SessionManager.inMemory(cwd), tools: [] });
  const abort = () => { void session.abort(); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    configureAgentRequests(session, { maxRequestBytes: 96 * 1024 }, signal);
    const existing = project?.brief;
    const previous = existing?.topic === input.topic ? existing : undefined;
    const prompt = JSON.stringify({ topic: input.topic, userSpec: input.userSpec,
      brief: previous, plan: project?.plan, facts: project?.facts, sources: project?.sources });
    let raw = "";
    let repair = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const messageCount = session.messages.length;
      await session.prompt(attempt === 0 ? prompt : `上次输出校验失败。请返回完整且符合要求的 JSON。${repair}`, { expandPromptTemplates: false });
      signal.throwIfAborted();
      const reply = session.messages.slice(messageCount).findLast(message => message.role === "assistant");
      if (!reply || reply.role !== "assistant" || reply.stopReason === "error" || reply.stopReason === "aborted") {
        throw Object.assign(new Error(reply?.errorMessage || "内容导演未返回结果"), { status: 502 });
      }
      raw = reply.content.filter(part => part.type === "text").map(part => part.text).join("\n");
      let json: unknown;
      try { json = JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1")); } catch { repair = "输出不是有效 JSON。"; continue; }
      const parsed = directionDraft.safeParse(json);
      if (!parsed.success || reply.stopReason === "length") {
        repair = !parsed.success ? parsed.error.issues.slice(0, 8).map(issue => `${issue.path.join(".")} ${issue.message}`).join("\n") : "输出超过长度限制。";
        continue;
      }
      const audience = previous?.audience.inferred === false ? previous.audience : { value: parsed.data.audience, inferred: true };
      const goal = previous?.goal.inferred === false ? previous.goal : { value: parsed.data.goal, inferred: true };
      return { status: "structured" as const, brief: creativeBrief.parse({ topic: input.topic, userSpec: input.userSpec,
        audience, goal, references: previous?.references ?? [], inferredFields: [audience.inferred && "audience", goal.inferred && "goal"].filter(Boolean) }), contentPlan: parsed.data.contentPlan };
    }
    return { status: "unstructured" as const, raw, message: "模型输出未通过结构化校验，可查看原文" };
  } finally {
    signal.removeEventListener("abort", abort);
    session.dispose();
  }
}
