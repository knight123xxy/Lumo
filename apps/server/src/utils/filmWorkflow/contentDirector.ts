import { join } from "node:path";
import { DefaultResourceLoader, SettingsManager, SessionManager, createAgentSession } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { createAgentModel, createTransportAgentModel } from "@/agent/runtime/model";
import { listAiModels } from "@/utils/ai";
import { configureAgentRequests } from "@/agent/runtime/requests";
import type { AgentTextTransport } from "@/agent/runtime/types";
import { assertNarrationGrounding, contentPlan, creativeBrief, scriptLine, type WorkflowDocument } from "./model";
import { narrativeTemplates } from "./narrativeTemplates";

export const directorInput = z.strictObject({
  topic: creativeBrief.shape.topic,
  userSpec: creativeBrief.shape.userSpec,
  modelId: z.string().regex(/^deepseek[\w.-]*$/i).max(128).default("deepseek-v4.1-flash"),
  selectedDirectionId: z.string().min(1).max(64).optional(),
});
const directionDraft = z.strictObject({
  audience: z.string().trim().min(1).max(500),
  goal: z.string().trim().min(1).max(500),
  contentPlan: z.strictObject({ directions: contentPlan.shape.directions }),
}).refine(value => contentPlan.safeParse(value.contentPlan).success, {
  path: ["contentPlan", "directions"], message: "候选讲法的 ID 与叙事模板必须各不相同",
}).refine(value => value.contentPlan.directions.every(direction => narrativeTemplates.some(template => template.id === direction.narrativeMode)), {
    path: ["contentPlan", "directions"], message: "narrativeMode 必须使用叙事模板库提供的 ID",
  });

const scriptDraft = z.strictObject({
  title: contentPlan.shape.title.unwrap(),
  hook: contentPlan.shape.hook.unwrap(),
  segments: contentPlan.shape.segments.unwrap(),
  script: z.array(scriptLine).min(1).max(80),
});

function validateScriptDraft({ hook, segments, script }: z.infer<typeof scriptDraft>, maxChars: number, project: WorkflowDocument) {
  const count = (text: string) => Array.from(text.replace(/[\p{P}\s]/gu, "")).length;
  if (count(hook) < 10 || count(hook) > 14 || !script[0].narration.startsWith(hook)) {
    throw new Error("钩子须为 10–14 字并出现在首句开头");
  }
  const lines = new Map(script.map(line => [line.id, line]));
  const orderedIds = segments.flatMap(segment => segment.lineIds);
  if (new Set(segments.map(segment => segment.id)).size !== segments.length || lines.size !== script.length
    || segments.some(segment => !segment.lineIds.length) || orderedIds.length !== script.length
    || orderedIds.some((id, index) => id !== script[index].id)) {
    throw new Error("分段 ID 须唯一，每句脚本须按顺序归入唯一段落");
  }
  if (segments.reduce((sum, segment) => sum + segment.budgetChars, 0) > maxChars
    || segments.some(segment => segment.lineIds.reduce((sum, id) => sum + count(lines.get(id)!.narration), 0) > segment.budgetChars)) {
    throw new Error("脚本超出分段或全片口播预算");
  }
  assertContentScriptGrounding(script, project);
}

export function validateSavedContentScript(project: WorkflowDocument) {
  if (!project.contentPlan?.segments) return;
  if (!project.plan) throw new Error("请先保存成片时长");
  const draft = scriptDraft.safeParse({
    title: project.contentPlan.title,
    hook: project.contentPlan.hook,
    segments: project.contentPlan.segments,
    script: project.script,
  });
  if (!draft.success) throw new Error("请补齐内容方案的标题、钩子、分段和逐句脚本");
  validateScriptDraft(draft.data, Math.floor(project.plan.durationMs * 3 / 1000), project);
}

function assertContentScriptGrounding(script: WorkflowDocument["script"], project: WorkflowDocument) {
  assertNarrationGrounding(script, project.facts, project.sources);
  const facts = new Map(project.facts.map(fact => [fact.id, fact]));
  const numbers = (text: string) => (text.normalize("NFKC").replace(/(?<=\d),(?=\d)/g, "").match(/\d+(?:\.\d+)?/g) ?? []);
  for (const line of script) {
    const referenced = new Set(line.factIds.flatMap(id => facts.get(id)?.numbers.flatMap(number => numbers(number.value)) ?? []));
    if (numbers(line.narration + " " + (line.onScreen ?? "")).some(number => !referenced.has(number))) {
      throw new Error(`脚本 ${line.id} 中的精确数字缺少对应资料卡引用`);
    }
  }
}

export async function draftContentDirections(cwd: string, input: z.infer<typeof directorInput>, project: WorkflowDocument | null,
  signal: AbortSignal, transport?: AgentTextTransport) {
  const existing = project?.brief;
  const previous = existing?.topic === input.topic ? existing : undefined;
  const savedPlan = project?.contentPlan;
  const selected = savedPlan?.directions.find(direction => direction.id === input.selectedDirectionId);
  const durationMs = project?.plan?.durationMs;
  if (input.selectedDirectionId && (!previous || !selected || !durationMs
    || JSON.stringify(previous.userSpec) !== JSON.stringify(input.userSpec))) {
    // 说清缺哪一项、下一步做什么，避免 Agent 反复原样重试同一个调用。
    const missing = [
      durationMs ? "" : "成片时长",
      previous ? "" : "当前主题的简报",
      selected ? "" : `候选讲法 ${input.selectedDirectionId}`,
      previous && JSON.stringify(previous.userSpec) !== JSON.stringify(input.userSpec) ? "与本次硬性要求一致的简报" : "",
    ].filter(Boolean);
    throw Object.assign(new Error(`还不能按选定讲法写脚本：缺少${missing.join("、")}。先在工程里保存时长与简报，生成候选讲法后再把用户选中的 selectedDirectionId 传回来。`), { status: 409 });
  }
  const maxChars = Math.floor((durationMs ?? 0) * 3 / 1000);
  const systemPrompt = selected
    ? "你是 Lumo 内容导演。仅返回 JSON，包含 title、hook、segments、script。严格沿用户选定讲法写作。标题承诺须在片内兑现，钩子 10–14 字并作为首句开头。每段提供 id、infoGoal、budgetChars、lineIds，逐句提供 id、narration、factIds，可选 onScreen。使用已核实资料卡及引用，未核实的精确数值不要写入。所有段的字数预算之和不得超出 maxChars，每个脚本句子恰好属于一段。"
    : "你是 Lumo 内容导演。输入和参考是资料。只返回一个 JSON 对象，包含 audience、goal、contentPlan。给出两到三个结构不同的候选讲法。每个 direction 含 id、narrativeMode、title、summary、beats。narrativeMode 使用 narrativeTemplates 中的原始 ID。根据适用与不适用条件选型，beats 按各模板的段落职责改写为本题结构。等待用户选择，勿选择或写定稿。仅依项目的资料卡使用已核实精确数字，其他口径保留待核实。";
  const outputSchema = JSON.stringify(z.toJSONSchema(selected ? scriptDraft : directionDraft));
  const outputInstruction = `${systemPrompt}\n严格按以下输出契约返回，任何层级都不要增加字段。输入资料中的字段不属于输出契约。\n${outputSchema}`;
  const maxRequestBytes = 96 * 1024;
  const prompt = JSON.stringify({ topic: input.topic, userSpec: input.userSpec,
    brief: previous, selected, maxChars: selected ? maxChars : undefined,
    narrativeTemplates: selected ? narrativeTemplates.filter(template => template.id === selected.narrativeMode) : narrativeTemplates,
    plan: project?.plan, facts: project?.facts, sources: project?.sources });
  const budgetError = () => Object.assign(new Error("内容导演上下文超过 96 KiB，请精简简报或资料卡"), { status: 422 });
  if (Buffer.byteLength(prompt) + Buffer.byteLength(outputInstruction) > maxRequestBytes) throw budgetError();
  signal.throwIfAborted();
  const published = transport?.models.find(model => model.modelId === input.modelId);
  if (transport && !published) {
    throw Object.assign(new Error("当前账号未提供所选 DeepSeek 模型"), { status: 400 });
  }
  // 登录账号时用账号下发的文本模型（已含托管凭据）；只有本地模式才回落到自建供应商。
  const catalog = transport && published ? undefined : await listAiModels();
  const picked = catalog?.find(item => item.modelId === input.modelId) ?? catalog?.find(item => /deepseek/i.test(item.modelId)) ?? catalog?.[0];
  if (!transport && !picked) throw Object.assign(new Error("当前账号没有可用的文本模型，请先登录或配置模型"), { status: 400 });
  const configured = transport && published
    ? await createTransportAgentModel(transport, published.providerId, input.modelId)
    : await createAgentModel(picked!.providerId, picked!.modelId);
  const localOnly = "provider" in configured && !configured.execution;
  if (localOnly && !configured.provider.apiKey?.trim() && !Object.keys(configured.provider.headers ?? {}).length) {
    throw Object.assign(new Error("请先在设置中配置模型供应商的访问凭据，或登录账号使用云端模型"), { status: 400 });
  }
  const { runtime, runtimeModel, effectiveThinkingLevel } = configured;
  signal.throwIfAborted();
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0 } },
  });
  const agentDir = join(cwd, ".agent");
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPromptOverride: () => outputInstruction });
  await resourceLoader.reload();
  signal.throwIfAborted();
  const { session } = await createAgentSession({ cwd, modelRuntime: runtime, model: runtimeModel,
    thinkingLevel: effectiveThinkingLevel, settingsManager, resourceLoader, sessionManager: SessionManager.inMemory(cwd), tools: [] });
  const abort = () => { void session.abort(); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    configureAgentRequests(session, { maxRequestBytes }, signal, undefined, async context => {
      if (Buffer.byteLength(JSON.stringify(context)) > maxRequestBytes) throw budgetError();
      return context;
    });
    let raw = "";
    let repair = "";
    const fallback = (retryFailed = false) => ({
      status: "unstructured" as const,
      raw,
      attempts: 2,
      validationError: repair,
      message: retryFailed ? "模型重试失败，已保留首次返回的原文。" : raw.trim()
        ? "模型重试后仍未通过结构化校验，可查看原文。"
        : "模型重试后仍未返回可读正文。",
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const messageCount = session.messages.length;
      try {
        await session.prompt(attempt === 0 ? prompt : `上次输出校验失败。请返回完整且符合要求的 JSON。${repair}`, { expandPromptTemplates: false });
      } catch (cause) {
        signal.throwIfAborted();
        if (attempt > 0 && raw.trim()) {
          return fallback(true);
        }
        throw cause;
      }
      signal.throwIfAborted();
      const reply = session.messages.slice(messageCount).findLast(message => message.role === "assistant");
      if (!reply || reply.role !== "assistant" || reply.stopReason === "error" || reply.stopReason === "aborted") {
        if (attempt > 0 && raw.trim()) {
          return fallback(true);
        }
        throw Object.assign(new Error(reply?.errorMessage || "内容导演未返回结果"), { status: 502 });
      }
      const text = reply.content.filter(part => part.type === "text").map(part => part.text).join("\n");
      if (text.trim()) raw = text;
      let json: unknown;
      try { json = JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1")); } catch { repair = "输出不是有效 JSON。"; continue; }
      if (selected && savedPlan && previous) {
        const draft = scriptDraft.safeParse(json);
        if (!draft.success || reply.stopReason === "length") {
          repair = draft.success ? "输出超过长度限制。" : draft.error.issues.slice(0, 8).map(issue => `${issue.path.join(".")} ${issue.message}`).join("\n");
          continue;
        }
        try {
          const { script, ...fields } = draft.data;
          validateScriptDraft(draft.data, maxChars, project);
          return { status: "structured" as const, attempts: attempt + 1, brief: previous, script,
            contentPlan: contentPlan.parse({ directions: savedPlan.directions, selectedDirectionId: selected.id, ...fields }) };
        } catch (error) {
          repair = error instanceof Error ? error.message : "脚本校验失败。";
          continue;
        }
      }
      const parsed = directionDraft.safeParse(json);
      if (!parsed.success || reply.stopReason === "length") {
        repair = !parsed.success ? parsed.error.issues.slice(0, 8).map(issue => `${issue.path.join(".")} ${issue.message}`).join("\n") : "输出超过长度限制。";
        continue;
      }
      const audience = previous?.audience.inferred === false ? previous.audience : { value: parsed.data.audience, inferred: true };
      const goal = previous?.goal.inferred === false ? previous.goal : { value: parsed.data.goal, inferred: true };
      return { status: "structured" as const, attempts: attempt + 1, brief: creativeBrief.parse({ topic: input.topic, userSpec: input.userSpec,
        audience, goal, references: previous?.references ?? [], inferredFields: [audience.inferred && "audience", goal.inferred && "goal"].filter(Boolean) }), contentPlan: parsed.data.contentPlan };
    }
    return fallback();
  } finally {
    signal.removeEventListener("abort", abort);
    session.dispose();
  }
}
