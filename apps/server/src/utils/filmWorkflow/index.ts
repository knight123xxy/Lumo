import { createHash } from "node:crypto";
import { z } from "zod";
import { dirname } from "node:path";
import type { Request, Response } from "express";
import { mkdir, readFile, rm, stat, writeAtomic } from "@lumo/file";
import { success } from "@/lib/responseFormat";
import { assertAppRequest } from "@/utils/mcp/control";
import { resolveWorkspace } from "@/utils/workspace";
import { assertDesignConfirmed, assertShotNarrative } from "./contracts";
import { isTransitionBlock, renderTransitionBlock, scanTransitionBlockCopy, transitionBlockIds, transitionBlockSeconds } from "./blocks";
import { assertHardBudget, commonRules, evaluateCommonRules, evaluateExemptions, measureCommonMetrics, ruleGate, rulesForCreation, rulesForReview } from "./rules";
import { getProduceProfile } from "./profiles";
import { lockWorkspaceFiles, resolveWorkspacePath } from "@/utils/workspace/files";
import { assertNarrationGrounding, emptyWorkflow, validateShots, workflowDocument, type ScriptLine, type Shot, type StyleSheet, type WorkflowDocument } from "./model";
import { stylePresets, styleToSheet } from "./styles";
import { assertSceneCapabilities, compileVisualDirection, visualOptions } from "./visualDirector";
import { renderShot } from "./render";
import { buildShotPlan, probeAudioFrames, shotDependencies, shotRevision } from "./shotPlan";
import { renderPlanSchema } from "./renderPlan";
import { executeRenderPlan } from "./renderExecution";
import { readFilmVersion, saveFilmVersion, readVersionReview, saveVersionReview } from "./version";
import { reviewRenderPlan } from "./review";
import { previewVoices, quoteVoiceScript, synthesizeVoiceScript, trimNarrationTo, voiceScriptInput } from "./narration";
import { renderShotCard, shotCardFields, shotCardRunnerStatus } from "./shotCardRunner";
import { listProduceProfiles } from "./profiles";
import { readGlobalVoice, readVoiceSettings as readVoiceSettingsFile, resolveVoice, saveGlobalVoice, saveVoiceSettings as saveVoiceSettingsFile, voiceSettings } from "./voiceSettings";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { jobStart, jobStartFields, jobStatus, jobStatusFields } from "./jobs";
import { generateMedia } from "@/utils/media/generation";
import { directorInput, draftContentDirections, validateSavedContentScript } from "./contentDirector";

const projectFile = "filmWorkflow/project.json";
const directoryField = z.string().min(1).max(4096);
const activeShots = new Map<string, Map<string, { revision: string; render: WorkflowDocument["renders"][number] }>>();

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
  const saved = { ...document, updatedAt: new Date().toISOString() };
  await writeAtomic(path, JSON.stringify(saved, null, 2));
  return saved;
}

async function updateDocument(workspace: string, change: (current: WorkflowDocument | null) => WorkflowDocument | Promise<WorkflowDocument>) {
  const { path } = await resolveWorkspacePath(workspace, projectFile, true);
  const release = lockWorkspaceFiles([path]);
  try {
    return await writeDocument(workspace, await change(await readDocument(workspace)));
  } finally {
    release();
  }
}

function assertCurrentDocument(current: WorkflowDocument | null, source: WorkflowDocument): asserts current is WorkflowDocument {
  if (!current || JSON.stringify(current) !== JSON.stringify(source)) {
    throw Object.assign(new Error("工程已更新，请重新读取后继续制作"), { status: 409 });
  }
}

function proposalRevision({ plan, sources, facts, script, style, shots, contentPlan }: WorkflowDocument) {
  // 保留旧工程的确认指纹。选案后已进入脚本阶段的内容方案也参与确认。
  const selectedContent = contentPlan?.segments ? contentPlan : undefined;
  return createHash("sha256").update(JSON.stringify({ plan, sources, facts, script, style, shots, contentPlan: selectedContent })).digest("hex");
}

export function describeProposal(document: WorkflowDocument) {
  return { ...document, proposalRevision: proposalRevision(document) };
}

function assertConfirmedProposal(document: WorkflowDocument | null): asserts document is WorkflowDocument {
  if (!document || document.confirmedProposal !== proposalRevision(document)) {
    throw Object.assign(new Error("请先审阅并确认当前创作方案"), { status: 409 });
  }
}

/** 总装前必须锁画，且锁画之后草稿不得有变化（319 §4）。 */
export function assertLockReady(document: WorkflowDocument) {
  if (!document.lock) {
    throw Object.assign(new Error("请先按 1× 看完首版成片并确认锁画，再进入总装"), { status: 409 });
  }
  if (document.lock.proposalRevision !== proposalRevision(document)) {
    throw Object.assign(new Error("锁画之后草稿有改动，请重新看一遍并确认新版本"), { status: 409 });
  }
}

export const confirmProposalFields = { directory: directoryField, proposalRevision: z.string().regex(/^[a-f0-9]{64}$/) };
const confirmProposalSchema = z.strictObject(confirmProposalFields);

export { jobStart, jobStartFields, jobStatus, jobStatusFields };

export async function confirmProposal(req: Request, res: Response) {
  assertAppRequest(req);
  const input = confirmProposalSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  const saved = await updateDocument(workspace, current => {
    if (!current?.plan || !current.style || !current.script.length || !current.shots.length || proposalRevision(current) !== input.proposalRevision) {
      throw Object.assign(new Error("请读取并审阅当前完整方案后再确认"), { status: 409 });
    }
    try {
      validateShots(current.shots, current.plan.durationMs, true);
      assertSceneCapabilities(current.shots, current.style);
      if (current.contentPlan?.segments) validateSavedContentScript(current);
      else assertNarrationGrounding(current.script, current.facts, current.sources);
      const lines = new Set(current.script.map(line => line.id));
      if (lines.size !== current.script.length || new Set(current.shots.map(shot => shot.id)).size !== current.shots.length) {
        throw new Error("镜头或脚本编号重复");
      }
      const usedLines = new Set<string>();
      for (const shot of current.shots) {
        for (const id of shot.lineIds) {
          if (!lines.has(id)) throw new Error(`镜头 ${shot.id} 引用了不存在的脚本 ${id}`);
          usedLines.add(id);
        }
      }
      const unused = current.script.find(line => !usedLines.has(line.id));
      if (unused) throw new Error(`脚本 ${unused.id} 尚未安排镜头`);
    } catch (cause) {
      throw Object.assign(new Error(cause instanceof Error ? cause.message : "创作方案无效", { cause }), { status: 422 });
    }
    return { ...current, confirmedProposal: input.proposalRevision };
  });
  res.set("Cache-Control", "no-store").json(success(describeProposal(saved)));
}

// 每个项目一份知识讲解工程，首次读取时按空工程初始化，不写入占位内容。
export const getFields = { directory: directoryField };
export const getSchema = z.strictObject(getFields);

export async function get(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory } = getSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = await readDocument(workspace);
  const current = document ?? emptyWorkflow();
  const revision = proposalRevision(current);
  const activeRenders = [...(activeShots.get(workspace)?.values() ?? [])]
    .filter(entry => entry.revision === revision).map(entry => entry.render);
  const latest = new Map([...current.renders, ...activeRenders].map(render => [render.shotId, render]));
  const renderPlan = buildShotPlan(current, revision, current.shots.map(shot => {
    const render = latest.get(shot.id);
    return { shot, render, narrationPath: current.narrations[shot.id] ?? render?.narration };
  }));
  res.set("Cache-Control", "no-store").json(success({
    ...describeProposal(current), activeRenders, renderPlan,
    lockStale: Boolean(current.lock && current.lock.proposalRevision !== revision),
  }));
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
  expectedProposalRevision: confirmProposalFields.proposalRevision.optional(),
  plan: workflowDocument.shape.plan.optional(),
  brief: workflowDocument.shape.brief,
  contentPlan: workflowDocument.shape.contentPlan,
  sources: workflowDocument.shape.sources.unwrap().optional(),
  facts: workflowDocument.shape.facts.unwrap().optional(),
  script: workflowDocument.shape.script.unwrap().optional(),
  style: workflowDocument.shape.style.optional(),
  shots: workflowDocument.shape.shots.unwrap().optional(),
  stages: z.record(z.string(), z.enum(["empty", "draft", "confirmed", "failed"])).optional(),
});
export const saveSchemaFields = saveSchema.shape;

export async function save(req: Request, res: Response) {
  assertAppRequest(req);
  const input = saveSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  let invalidatedShotIds: string[] = [];
  let invalidatedNarrationShotIds: string[] = [];
  const saved = await updateDocument(workspace, current => {
    const previous = current ?? emptyWorkflow();
    if (input.expectedProposalRevision && proposalRevision(previous) !== input.expectedProposalRevision) {
      throw Object.assign(new Error("方案已变更，请重新读取镜头后再修改"), { status: 409 });
    }
    const { document, staleShots, staleNarrations } = applySave(previous, input);
    invalidatedShotIds = [...staleShots];
    invalidatedNarrationShotIds = [...staleNarrations];
    return document;
  });
  res.set("Cache-Control", "no-store").json(success({ ...describeProposal(saved), invalidatedShotIds, invalidatedNarrationShotIds }));
}

function applySave(previous: WorkflowDocument, input: z.infer<typeof saveSchema>) {
  const next: WorkflowDocument = {
    ...previous,
    ...(input.plan ? { plan: input.plan } : {}),
    ...(input.brief ? { brief: input.brief } : {}),
    ...(input.contentPlan ? { contentPlan: input.contentPlan } : {}),
    ...(input.sources ? { sources: input.sources } : {}),
    ...(input.facts ? { facts: input.facts } : {}),
    ...(input.script ? { script: input.script } : {}),
    ...(input.style ? { style: input.style } : {}),
    ...(input.shots ? { shots: input.shots } : {}),
    ...(input.stages ? { stages: { ...previous.stages, ...input.stages } as WorkflowDocument["stages"] } : {}),
  };
  const changed = (before: unknown, after: unknown) => JSON.stringify(before) !== JSON.stringify(after);
  const briefChanged = changed(previous.brief, next.brief);
  if (!input.contentPlan && briefChanged) delete next.contentPlan;
  if (previous.contentPlan?.segments && !input.script
    && (briefChanged || changed(previous.contentPlan, next.contentPlan))) {
    next.script = [];
    next.stages = { ...next.stages, script: "empty" };
    if (next.contentPlan) next.contentPlan = { directions: next.contentPlan.directions };
  }
  const styleChanged = changed(previous.style, next.style) || previous.plan?.ratio !== next.plan?.ratio;
  const nextShots = new Map(next.shots.map(shot => [shot.id, shot]));
  const staleShots = new Set<string>();
  const staleNarrations = new Set<string>();
  for (const shot of previous.shots) {
    const updated = nextShots.get(shot.id);
    if (!updated || shotRevision(previous, shot) !== shotRevision(next, updated)) staleShots.add(shot.id);
    const before = shotDependencies(previous, shot);
    const after = updated && shotDependencies(next, updated);
    if (!after || changed(before.facts, after.facts)
      || changed(before.lines.map(line => line?.narration), after.lines.map(line => line?.narration))) {
      staleNarrations.add(shot.id);
    }
  }
  next.narrations = Object.fromEntries(Object.entries(next.narrations).filter(([id]) => !staleNarrations.has(id)));
  if (staleShots.size) {
    next.renders = next.renders.filter(render => !staleShots.has(render.shotId));
    if (next.sample.shotIds.some(id => staleShots.has(id))) {
      next.sample = { shotIds: [] };
      next.stages = { ...next.stages, sample: "empty" };
    }
  }
  if (staleShots.size || styleChanged || changed(previous.shots, next.shots) || previous.plan?.durationMs !== next.plan?.durationMs) {
    next.export = {};
    next.stages = { ...next.stages, film: "empty" };
  }
  if (proposalRevision(previous) !== proposalRevision(next)) {
    delete next.confirmedProposal;
    if (changed(previous.plan, next.plan) || changed(previous.sources, next.sources)) {
      next.sample = { shotIds: [] };
      next.export = {};
      next.stages = { ...next.stages, sample: "empty", film: "empty" };
    }
  }
  return { document: workflowDocument.parse(next), staleShots, staleNarrations };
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
export const stylePresetsFields = { directory: directoryField };
const stylePresetsSchema = z.strictObject(stylePresetsFields);

// 风格参考：返回可查看的配色与文字样例，用户选择后再写入工程。
export async function listStyles(req: Request, res: Response) {
  assertAppRequest(req);
  stylePresetsSchema.parse(req.body);
  res.set("Cache-Control", "no-store").json(success({ styles: stylePresets }));
}

/** 用风格卡和镜头表生成分镜草案：每镜给出画面动作与对应旁白。 */
export function buildShotDraft(script: ScriptLine[], style: StyleSheet, totalMs: number): Shot[] {
  if (!script.length) throw new Error("请先有逐句脚本再出分镜");
  const perLine = Math.floor(totalMs / script.length);
  let cursor = 0;
  return script.map((line, index) => {
    const startMs = cursor;
    const endMs = index === script.length - 1 ? totalMs : startMs + perLine;
    cursor = endMs;
    return {
      id: `shot-${index + 1}`,
      lineIds: [line.id],
      startMs,
      endMs,
      visual: line.onScreen?.trim() || line.narration.slice(0, 60),
      recipe: style.id === "paper-cut" ? "paper-scene" : style.id === "dark-gold" ? "data-counter" : style.id === "blueprint" ? "diagram-trace" : "editorial-lines",
      data: {},
      ...(line.onScreen ? { text: line.onScreen } : {}),
    };
  });
}

export async function listVisualDirections(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory } = z.strictObject({ directory: directoryField }).parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = (await readDocument(workspace)) ?? emptyWorkflow();
  res.set("Cache-Control", "no-store").json(success({ ...visualOptions(document), proposalRevision: proposalRevision(document) }));
}

export const draftShotsFields = {
  directory: directoryField,
  styleId: z.string().trim().min(1).max(64),
  visualDirector: z.boolean().optional(),
};
const draftShotsSchema = z.strictObject(draftShotsFields);

export async function draftShots(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, styleId, visualDirector } = draftShotsSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = (await readDocument(workspace)) ?? emptyWorkflow();
  if (!document.plan) throw Object.assign(new Error("请先确认题目与时长"), { status: 409 });
  if (!document.script.length) throw Object.assign(new Error("请先有逐句脚本再出分镜"), { status: 409 });
  if (document.contentPlan?.segments) {
    try {
      validateSavedContentScript(document);
    } catch (cause) {
      throw Object.assign(new Error(cause instanceof Error ? cause.message : "内容脚本无效", { cause }), { status: 422 });
    }
  }
  if (visualDirector) {
    const draft = compileVisualDirection(document, styleId);
    validateShots(draft.shots, document.plan.durationMs, true);
    res.set("Cache-Control", "no-store").json(success({ ...draft, proposalRevision: proposalRevision(document) }));
    return;
  }
  const preset = stylePresets.find(item => item.id === styleId);
  if (!preset) throw Object.assign(new Error("风格参考不存在"), { status: 404 });
  const style = styleToSheet(preset);
  const shots = buildShotDraft(document.script, style, document.plan.durationMs);
  validateShots(shots, document.plan.durationMs);
  res.set("Cache-Control", "no-store").json(success({ style, shots }));
}

export const renderShotFields = {
  directory: directoryField,
  shotId: z.string().trim().min(1).max(64),
};
const renderShotSchema = z.strictObject(renderShotFields);

/** 渲染单镜并写回工程。只更新该镜的产物，其他镜头保持原状态。 */
export async function renderShotHandler(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, shotId } = renderShotSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = await readDocument(workspace);
  if (!document?.plan || !document.style) throw Object.assign(new Error("请先确认方案与风格"), { status: 409 });
  assertConfirmedProposal(document);
  assertDesignConfirmed(document);
  assertShotNarrative(document);
  const shot = document.shots.find(item => item.id === shotId);
  if (!shot) throw Object.assign(new Error("镜头不存在"), { status: 404 });

  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  try {
    const result = await renderAndSaveShot(workspace, document, shot, controller.signal);
    res.set("Cache-Control", "no-store").json(success(result));
  } finally {
    res.off("close", cancel);
  }
}

async function renderAndSaveShot(workspace: string, document: WorkflowDocument, shot: Shot, cancel: AbortSignal) {
  const { style, plan } = document;
  if (!style || !plan) throw Object.assign(new Error("请先确认方案与风格"), { status: 409 });
  const attempt = Math.max(0, ...document.renders.filter(item => item.shotId === shot.id).map(item => item.attempt)) + 1;
  cancel.throwIfAborted();
  const running = activeShots.get(workspace) ?? new Map();
  if (running.has(shot.id)) throw Object.assign(new Error(`镜头 ${shot.id} 正在制作`), { status: 409 });
  running.set(shot.id, {
    revision: proposalRevision(document),
    render: { shotId: shot.id, status: "rendering", attempt, ratio: plan.ratio, updatedAt: new Date().toISOString() },
  });
  activeShots.set(workspace, running);
  try {
    return await renderShotAttempt(workspace, document, shot, cancel, attempt, style, plan.ratio);
  } finally {
    running.delete(shot.id);
    if (!running.size) activeShots.delete(workspace);
  }
}

async function renderShotAttempt(workspace: string, document: WorkflowDocument, shot: Shot, cancel: AbortSignal, attempt: number, style: StyleSheet, ratio: NonNullable<WorkflowDocument["plan"]>["ratio"]) {
  let output: string;
  try {
    // 机器负载高时单镜渲一次可能接近两分钟；改成任务式后页面不再等，服务端可以给足预算。
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(300_000)]);
    signal.throwIfAborted();
    const { ffmpeg } = await prepareWorkspaceFfmpeg(signal);
    const folder = await resolveWorkspacePath(workspace, "filmWorkflow/shots", true);
    await mkdir(folder.path, { recursive: true });
    output = `filmWorkflow/shots/${crypto.randomUUID()}.mp4`;
    const target = await resolveWorkspacePath(workspace, output);
    const plan = buildShotPlan(document, crypto.randomUUID(), [{ shot }], true);
    if (!plan) throw Object.assign(new Error("镜头渲染计划不可用"), { status: 422 });
    await renderShot({ executable: ffmpeg, style, shot, ratio, plan: { ...plan, audio: [] }, output: target.path, signal });
    signal.throwIfAborted();
  } catch (cause) {
    cancel.throwIfAborted();
    const message = cause instanceof Error ? cause.message : "镜头渲染失败";
    await saveShotResult(workspace, document, { shotId: shot.id, status: "failed", attempt, error: message.slice(0, 1000), updatedAt: new Date().toISOString() });
    if ((cause as Error)?.name === "TimeoutError") throw Object.assign(new Error("镜头渲染超时"), { status: 504 });
    throw cause;
  }
  await saveShotResult(workspace, document, { shotId: shot.id, status: "ready", output, durationMs: shot.endMs - shot.startMs, ratio, attempt, updatedAt: new Date().toISOString() });
  return { shotId: shot.id, output, attempt };
}

async function saveShotResult(workspace: string, source: WorkflowDocument, result: WorkflowDocument["renders"][number]) {
  await updateDocument(workspace, current => {
    assertCurrentDocument(current, source);
    const history = [...current.renders, result];
    const currentShotIds = new Set(current.shots.map(shot => shot.id));
    const reviewedPaths = new Set(current.sample.renderPlan?.video.map(clip => clip.asset?.path));
    const latest = new Map<string, number>();
    const latestReady = new Map<string, number>();
    const reviewed = new Map<string, number>();
    for (const [index, render] of history.entries()) {
      if (!currentShotIds.has(render.shotId)) continue;
      latest.set(render.shotId, index);
      if (render.status !== "ready" || !render.output) continue;
      latestReady.set(render.shotId, index);
      if (reviewedPaths.has(render.output)) reviewed.set(render.output, index);
    }
    const keep = new Set([...latest.values(), ...latestReady.values(), ...reviewed.values()]);
    // ACT: 最多保留 120 条，优先保留各镜头的状态、可用素材及样片已审素材。
    for (let i = history.length - 1; i >= 0 && keep.size < 120; i--) keep.add(i);
    return { ...current, renders: history.filter((_, index) => keep.has(index)) };
  });
}

export async function resumeShots(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, output } = confirmSampleSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const initial = await readDocument(workspace);
  assertConfirmedSample(initial, output);
  const revision = proposalRevision(initial);
  async function readCurrentBatch() {
    const document = await readDocument(workspace);
    assertConfirmedSample(document, output);
    if (proposalRevision(document) !== revision) {
      throw Object.assign(new Error("创作方案已更新，请重新发起制作"), { status: 409 });
    }
    return document;
  }
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  try {
    const reused: string[] = [];
    const rendered: string[] = [];
    for (const shot of [...initial.shots].sort((a, b) => a.startMs - b.startMs)) {
      controller.signal.throwIfAborted();
      const document = await readCurrentBatch();
      const ready = [...document.renders].reverse().find(item => item.shotId === shot.id);
      if (ready?.status === "ready" && ready.output && ready.durationMs === shot.endMs - shot.startMs
        && (ready.ratio ?? "16:9") === document.plan.ratio) {
        const { path } = await resolveWorkspacePath(workspace, ready.output);
        const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
        if (info?.isFile() && info.size > 0) { reused.push(shot.id); continue; }
      }
      await renderAndSaveShot(workspace, document, shot, controller.signal);
      rendered.push(shot.id);
    }
    await readCurrentBatch();
    res.set("Cache-Control", "no-store").json(success({ reused, rendered }));
  } finally {
    res.off("close", cancel);
  }
}

function assertConfirmedSample(document: WorkflowDocument | null, output: string): asserts document is WorkflowDocument & { plan: NonNullable<WorkflowDocument["plan"]> } {
  if (!document?.plan || document.stages.sample !== "confirmed" || !document.sample.confirmedAt || document.sample.output !== output) {
    throw Object.assign(new Error("请先确认当前样片"), { status: 409 });
  }
  assertConfirmedProposal(document);
}

// 导出使用当前方案下已确认的样片。继续制作仍由 assertConfirmedSample 校验样片路径。
function assertExportReady(document: WorkflowDocument | null): asserts document is WorkflowDocument & { plan: NonNullable<WorkflowDocument["plan"]> } {
  if (!document?.plan) throw Object.assign(new Error("请先确认创作方案"), { status: 409 });
  // ACT: 先判方案再判样片——改稿后方案与样片会同时失效，先报「样片未确认」会把用户引到错的下一步。
  assertConfirmedProposal(document);
  if (document.stages.sample !== "confirmed" || !document.sample.confirmedAt || !document.sample.output) {
    throw Object.assign(new Error("样片已失效，请重新生成并确认样片后再导出"), { status: 409 });
  }
}

export const openFilmDraftFields = {
  directory: directoryField,
  // canvas：直接读画布工程（filmWorkflow）；timeline：读我们自己的 timeline.json（含视频编码结果与字幕轨）
  source: z.enum(["canvas", "timeline"]).optional(),
};
// 字幕时间微调：OpenFilm 检查器没有「数值改起止时间」的入口，这里把每镜的偏移量存在工程里，
// 生成草稿时叠加到 cue 上，用户重发草稿即可看到修正后的字幕时间。
const openFilmCueOffsetSchema = z.strictObject({
  startSeconds: z.number().finite().min(-30).max(30),
  durationSeconds: z.number().finite().min(-30).max(30),
});
export const openFilmCueOffsetsFields = {
  directory: directoryField,
  offsets: z.record(z.string().min(1).max(64), openFilmCueOffsetSchema),
};
const openFilmCueOffsetsSchema = z.strictObject(openFilmCueOffsetsFields);
const openFilmCueFile = "filmWorkflow/openFilmCues.json";

async function readOpenFilmCueOffsets(workspace: string) {
  const file = await resolveWorkspacePath(workspace, openFilmCueFile);
  const text = await readFile(file.path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (!text.trim()) return {} as Record<string, { startSeconds: number; durationSeconds: number }>;
  const parsed = z.record(z.string(), openFilmCueOffsetSchema).safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : {};
}

export async function readOpenFilmCueOffsetsHandler(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory } = z.strictObject({ directory: directoryField }).parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  res.set("Cache-Control", "no-store").json(success({ offsets: await readOpenFilmCueOffsets(workspace) }));
}

export async function saveOpenFilmCueOffsets(req: Request, res: Response) {
  assertAppRequest(req);
  const input = openFilmCueOffsetsSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  const file = await resolveWorkspacePath(workspace, openFilmCueFile, true);
  const kept = Object.fromEntries(Object.entries(input.offsets)
    .filter(([, value]) => Math.abs(value.startSeconds) > 0.0001 || Math.abs(value.durationSeconds) > 0.0001));
  await mkdir(dirname(file.path), { recursive: true });
  await writeAtomic(file.path, JSON.stringify(kept, null, 2));
  res.set("Cache-Control", "no-store").json(success({ offsets: kept }));
}
const openFilmDraftSchema = z.strictObject(openFilmDraftFields);

/**
 * 我们自己的时间线 → OpenFilm 草稿。
 * ACT: 「视频编码结果」和我方字幕最终都落在 timeline.json 里，所以这条路径同时覆盖两类内容：
 *   - 视频轨片段 → video[]（保留 in/out、速度、音量、轨道先后）
 *   - 音频轨片段 → audio[]（含「分离音频」的片段：source 是视频文件，桥接层按 sound 处理）
 *   - 字幕轨片段 → subtitles[]（文字与起止时间原样搬过去，由我们生成 VTT，不依赖 OpenFilm 识别）
 */
async function timelineDraft(res: Response, workspace: string) {
  const file = await resolveWorkspacePath(workspace, "timeline.json");
  const raw = await readFile(file.path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw Object.assign(new Error("这个工程还没有时间线，先剪辑或先用画布生成成片"), { status: 409 });
    throw error;
  });
  const project = JSON.parse(raw) as {
    version?: number; fps?: number; tracks?: { type?: string; hidden?: boolean; clips?: Record<string, unknown>[] }[];
  };
  if (project.version !== 1 || !Array.isArray(project.tracks)) throw Object.assign(new Error("时间线格式无效"), { status: 409 });
  const video: { source: string; inPoint: number; outPoint: number; timelineStart: number; speed: number; volume: number }[] = [];
  const audio: typeof video = [];
  const subtitles: { text: string; timelineStart: number; timelineDuration: number }[] = [];
  for (const track of project.tracks) {
    if (!Array.isArray(track.clips)) continue;
    for (const clip of track.clips) {
      const source = typeof clip.source === "string" ? clip.source : "";
      const start = Number(clip.timelineStart);
      const duration = Number(clip.timelineDuration);
      if (!Number.isFinite(start) || start < 0) continue;
      if (track.type === "subtitle") {
        const text = typeof clip.text === "string" ? clip.text.trim() : "";
        if (!text || !Number.isFinite(duration) || duration <= 0) continue;
        subtitles.push({ text: text.length > 120 ? text.slice(0, 119) + "…" : text,
          timelineStart: Math.round(start * 1000) / 1000, timelineDuration: Math.round(Math.max(0.2, duration) * 1000) / 1000 });
        continue;
      }
      if (track.type !== "video" && track.type !== "audio") continue;
      if (!source || !Number.isFinite(duration) || duration <= 0) continue;
      const inPoint = Number.isFinite(Number(clip.inPoint)) ? Number(clip.inPoint) : 0;
      const outPoint = Number.isFinite(Number(clip.outPoint)) ? Number(clip.outPoint) : inPoint + duration;
      if (outPoint <= inPoint) continue;
      const item = {
        source, inPoint: Math.round(inPoint * 1000) / 1000, outPoint: Math.round(outPoint * 1000) / 1000,
        timelineStart: Math.round(start * 1000) / 1000,
        speed: Number.isFinite(Number(clip.speed)) ? Math.min(16, Math.max(0.1, Number(clip.speed))) : 1,
        volume: Number.isFinite(Number(clip.volume)) ? Math.min(2, Math.max(0, Number(clip.volume))) : 1,
      };
      if (track.type === "video") video.push(item); else audio.push(item);
    }
  }
  if (!video.length) throw Object.assign(new Error("时间线上还没有画面片段，无法生成 OpenFilm 草稿"), { status: 409 });
  res.set("Cache-Control", "no-store").json(success({
    id: crypto.randomUUID(), video, audio, subtitles,
    summary: { shots: video.length, audio: audio.length, cues: subtitles.length,
      durationMs: Math.round(Math.max(...video.map(item => item.timelineStart + (item.outPoint - item.inPoint) / item.speed)) * 1000) },
  }));
}

/**
 * 画布产物 → OpenFilm 草稿（适配层）。
 * OpenFilm 只认 { id, video[], audio[], subtitles[] }：秒为单位、路径是 Lumo 项目目录内的相对路径。
 *   - 画布镜头：renders 里 ready 的成片，按 shot.startMs 排轨；
 *   - 视频编码结果：同样是成片文件，按各自起点排轨；
 *   - 我方字幕：按镜头时长切一条 cue（旁白本来就按镜头合成），由桥接层写成 VTT 交给 OpenFilm。
 */
export async function buildOpenFilmDraft(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, source } = openFilmDraftSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  if (source === "timeline") return timelineDraft(res, workspace);
  const document = await readDocument(workspace);
  if (!document?.plan) throw Object.assign(new Error("还没有创作方案：先把画布方案与分镜确认完"), { status: 409 });
  if (!document.shots.length) throw Object.assign(new Error("还没有分镜，无法生成 OpenFilm 草稿"), { status: 409 });
  const lines = new Map(document.script.map(line => [line.id, line]));
  const shots = [...document.shots].sort((a, b) => a.startMs - b.startMs);
  const cueOffsets = await readOpenFilmCueOffsets(workspace);
  const video: { source: string; inPoint: number; outPoint: number; timelineStart: number; speed: number; volume: number }[] = [];
  const audio: typeof video = [];
  const subtitles: { text: string; timelineStart: number; timelineDuration: number }[] = [];
  const missing: string[] = [];
  for (const shot of shots) {
    const render = document.renders.filter(item => item.shotId === shot.id && item.status === "ready" && item.output).at(-1);
    if (!render?.output) { missing.push(shot.id); continue; }
    const start = shot.startMs / 1000;
    const duration = Math.max(0.1, (shot.endMs - shot.startMs) / 1000);
    video.push({ source: render.output, inPoint: 0, outPoint: duration, timelineStart: start, speed: 1, volume: 1 });
    const narration = document.narrations[shot.id];
    if (narration) audio.push({ source: narration, inPoint: 0, outPoint: duration, timelineStart: start, speed: 1, volume: 1 });
    const text = (shot.lineIds.map(id => lines.get(id)?.narration ?? "").filter(Boolean).join(" ").trim()
      || shot.text?.trim() || shot.visual.trim());
    if (!text) continue;
    const offset = cueOffsets[shot.id];
    const cueStart = Math.max(0, start + (offset?.startSeconds ?? 0));
    const cueDuration = Math.max(0.2, duration - 0.1 + (offset?.durationSeconds ?? 0));
    subtitles.push({ text: text.length > 120 ? text.slice(0, 119) + "…" : text,
      timelineStart: Math.round(cueStart * 1000) / 1000, timelineDuration: Math.round(cueDuration * 1000) / 1000 });
  }
  if (missing.length) throw Object.assign(new Error("镜头 " + missing.join("、") + " 还没有渲染成品：先制作其余镜头或重渲，再发送到 OpenFilm"), { status: 409 });
  res.set("Cache-Control", "no-store").json(success({
    id: crypto.randomUUID(), video, audio, subtitles,
    summary: { shots: video.length, audio: audio.length, cues: subtitles.length, durationMs: shots.at(-1)!.endMs },
  }));
}

export const voiceOverFields = {
  directory: directoryField,
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  voice: z.string().trim().min(1).max(256),
  shotIds: z.array(z.string().trim().min(1).max(64)).min(1).max(40).optional(),
};
const voiceOverSchema = z.strictObject(voiceOverFields);

/** 按脚本旁白逐镜配音。仅在用户显式请求时调用，会使用已配置的语音模型并计入算力。 */
export async function makeNarration(req: Request, res: Response) {
  assertAppRequest(req);
  const input = voiceOverSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  const document = await readDocument(workspace);
  assertConfirmedProposal(document);
  let snapshot = document;
  const lines = new Map(document.script.map(line => [line.id, line]));
  const shots = document.shots
    .filter(shot => !input.shotIds || input.shotIds.includes(shot.id))
    .sort((a, b) => a.startMs - b.startMs);
  if (!shots.length || input.shotIds && shots.length !== input.shotIds.length) {
    throw Object.assign(new Error("请选择存在且不重复的配音镜头"), { status: 400 });
  }
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  const done = new Map<string, string>();
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600_000)]);
    for (const shot of shots) {
      signal.throwIfAborted();
      assertCurrentDocument(await readDocument(workspace), snapshot);
      const text = shot.lineIds.map(id => lines.get(id)?.narration ?? "").join("\n").trim();
      if (!text) throw Object.assign(new Error(`镜头 ${shot.id} 没有可配音的旁白`), { status: 409 });
      const [media] = await generateMedia(workspace, "audio", {
        providerId: input.providerId, modelId: input.modelId, prompt: text, voice: input.voice,
        outputDirectory: "filmWorkflow/narration",
      }, signal);
      if (!media) throw Object.assign(new Error(`镜头 ${shot.id} 没有返回配音文件`), { status: 502 });
      snapshot = await updateDocument(workspace, current => {
        signal.throwIfAborted();
        assertCurrentDocument(current, snapshot);
        const narrations = { ...current.narrations, [shot.id]: media.path };
        const stages: WorkflowDocument["stages"] = { ...current.stages, film: "empty" };
        const sample = current.sample.shotIds.includes(shot.id) ? { shotIds: [] } : current.sample;
        if (sample !== current.sample) stages.sample = "empty";
        return { ...current, narrations, sample, export: {}, stages };
      });
      done.set(shot.id, media.path);
    }
    res.set("Cache-Control", "no-store").json(success({ narrations: Object.fromEntries(done) }));
  } finally {
    res.off("close", cancel);
  }
}

export const narrateFitFields = {
  directory: directoryField,
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  voice: z.string().trim().min(1).max(256),
  speed: z.number().finite().min(0.4).max(2.5).optional(),
  shotIds: z.array(z.string().trim().min(1).max(64)).min(1).max(40).optional(),
};
const narrateFitSchema = z.strictObject(narrateFitFields);

/**
 * 按镜头配音并对齐镜头时长：合成后配音更长就裁到镜头时长，并在结果里说明裁了多少。
 * ACT: 科普片是按脚本逐句配音，配音常比镜头长；不裁会让后面所有镜头音画错位，而且界面看不出原因。
 */
export async function makeFittedNarration(req: Request, res: Response) {
  assertAppRequest(req);
  const input = narrateFitSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  const document = await readDocument(workspace);
  assertConfirmedProposal(document);
  const lines = new Map(document.script.map(line => [line.id, line]));
  const shots = document.shots
    .filter(shot => !input.shotIds || input.shotIds.includes(shot.id))
    .sort((a, b) => a.startMs - b.startMs);
  if (!shots.length || input.shotIds && shots.length !== input.shotIds.length) {
    throw Object.assign(new Error("请选择存在且不重复的配音镜头"), { status: 400 });
  }
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  const done: { shotId: string; path: string; targetMs: number; durationMs: number; trimmed: boolean }[] = [];
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600_000)]);
    let snapshot = document;
    for (const shot of shots) {
      signal.throwIfAborted();
      assertCurrentDocument(await readDocument(workspace), snapshot);
      const text = shot.lineIds.map(id => lines.get(id)?.narration ?? "").join("\n").trim();
      if (!text) throw Object.assign(new Error(`镜头 ${shot.id} 没有可配音的旁白`), { status: 409 });
      const [media] = await generateMedia(workspace, "audio", {
        providerId: input.providerId, modelId: input.modelId, prompt: text, voice: input.voice, speed: input.speed,
        outputDirectory: "filmWorkflow/narration",
      }, signal);
      if (!media?.path) throw Object.assign(new Error(`镜头 ${shot.id} 没有返回配音文件`), { status: 502 });
      // 镜头时长留 100ms 余量，避免音频尾巴压到下一镜。
      const targetMs = Math.max(300, shot.endMs - shot.startMs - 100);
      const fitted = await trimNarrationTo(workspace, media.path, targetMs, signal);
      snapshot = await updateDocument(workspace, current => {
        signal.throwIfAborted();
        assertCurrentDocument(current, snapshot);
        const narrations = { ...current.narrations, [shot.id]: fitted.path };
        const stages: WorkflowDocument["stages"] = { ...current.stages, film: "empty" };
        const sample = current.sample.shotIds.includes(shot.id) ? { shotIds: [] } : current.sample;
        if (sample !== current.sample) stages.sample = "empty";
        return { ...current, narrations, sample, export: {}, stages };
      });
      done.push({ shotId: shot.id, path: fitted.path, targetMs, durationMs: fitted.durationMs, trimmed: fitted.trimmed });
    }
    res.set("Cache-Control", "no-store").json(success({ shots: done, trimmedCount: done.filter(item => item.trimmed).length }));
  } finally {
    res.off("close", cancel);
  }
}

export const voiceScriptFields = {
  directory: directoryField,
  ...voiceScriptInput.shape,
};
const voiceScriptSchema = z.strictObject(voiceScriptFields);

/** 按句配音：每句单独合成并按文本缓存，改一句只重合成该句。 */
export async function makeVoiceScript(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, ...input } = voiceScriptSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600_000)]);
    const lines = await synthesizeVoiceScript(workspace, await applyVoiceSettings(workspace, input), signal);
    signal.throwIfAborted();
    res.set("Cache-Control", "no-store").json(success({ lines }));
  } finally {
    res.off("close", cancel);
  }
}

/** 把四级音色解析结果写进每句，合成与报价共用同一解析，缓存键才不会错位。 */
async function applyVoiceSettings(workspace: string, input: z.infer<typeof voiceScriptInput> & { lines: { id: string; text: string; voice?: string; speed?: number; roleId?: string }[] }) {
  const project = await readVoiceSettingsFile(workspace);
  const global = readGlobalVoice();
  return {
    ...input,
    lines: input.lines.map(line => {
      if (line.voice) return line;
      const resolved = resolveVoice({ id: line.id, roleId: line.roleId }, project, global);
      return { ...line, voice: resolved.voice, speed: line.speed ?? resolved.speed };
    }),
  };
}

export const voiceSettingsFields = { directory: directoryField };
const voiceSettingsSchema = z.strictObject(voiceSettingsFields);

/** 读取四级音色设置与每句解析结果；项目设置缺失时全部继承全局。 */
export async function readVoiceSettings(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory } = voiceSettingsSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const project = await readVoiceSettingsFile(workspace);
  const global = readGlobalVoice();
  const document = await readDocument(workspace);
  const lines = (document?.script ?? []).map(line => ({ lineId: line.id, ...resolveVoice({ id: line.id }, project, global) }));
  res.set("Cache-Control", "no-store").json(success({ project: project ?? null, global: global ?? null, lines }));
}

export const saveVoiceSettingsFields = {
  directory: directoryField,
  project: voiceSettings.optional(),
  global: voiceSettings.optional(),
};
const saveVoiceSettingsSchema = z.strictObject(saveVoiceSettingsFields);

/** 保存项目级或全局级音色；传空对象即清除该级、恢复继承。 */
export async function writeVoiceSettings(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, project, global } = saveVoiceSettingsSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  if (project) await saveVoiceSettingsFile(workspace, project);
  if (global) saveGlobalVoice(global);
  res.set("Cache-Control", "no-store").json(success({ project: (await readVoiceSettingsFile(workspace)) ?? null, global: readGlobalVoice() ?? null }));
}

export const voicePreviewFields = {
  directory: directoryField,
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  speed: z.number().finite().min(0.4).max(2.5).optional(),
  voices: z.array(z.string().trim().min(1).max(256)).min(1).max(32),
};
const voicePreviewSchema = z.strictObject(voicePreviewFields);

/** 音色试听：固定短句预生成并缓存，失败只标记该音色，不阻断选择。 */
export async function makeVoicePreview(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, ...input } = voicePreviewSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]);
    const voices = await previewVoices(workspace, input, signal);
    signal.throwIfAborted();
    res.set("Cache-Control", "no-store").json(success({ voices }));
  } finally {
    res.off("close", cancel);
  }
}

/** 提交前用量报价：按句统计缓存命中与需计费字符，不编造单价。 */
export async function readVoiceScriptQuote(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, ...input } = voiceScriptSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  res.set("Cache-Control", "no-store").json(success(await quoteVoiceScript(workspace, await applyVoiceSettings(workspace, input))));
}

/** 列出题材档制作档案，供创作端按题材取该档的定位、结构与专属检查。 */
export async function readProduceProfiles(_req: Request, res: Response) {
  assertAppRequest(_req);
  res.set("Cache-Control", "no-store").json(success({ profiles: listProduceProfiles() }));
}

export const shotCardRunnerFields = shotCardFields;
const shotCardSchema = z.strictObject(shotCardFields);

/** 用外部 Remotion 工程渲染镜头卡；产物落到工作区，供时间线直接入轨。 */
export async function renderShotCardCard(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, ...input } = shotCardSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(660_000)]);
    const card = await renderShotCard(workspace, input, signal);
    signal.throwIfAborted();
    res.set("Cache-Control", "no-store").json(success(card));
  } finally {
    res.off("close", cancel);
  }
}

export async function readShotCardRunner(req: Request, res: Response) {
  assertAppRequest(req);
  res.set("Cache-Control", "no-store").json(success(await shotCardRunnerStatus()));
}

export const sampleFields = {
  directory: directoryField,
  shotIds: z.array(z.string().trim().min(1).max(64)).min(1).max(6).refine(ids => new Set(ids).size === ids.length, "镜头不能重复"),
  narrationPaths: z.record(z.string().min(1).max(64), z.string().min(1).max(1024)).optional(),
};
const sampleSchema = z.strictObject(sampleFields);

/** 用已渲染镜头生成有声样片；只允许使用已成功渲染的镜头。 */
export async function makeSample(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, shotIds, narrationPaths } = sampleSchema.parse(req.body);
  if (Object.keys(narrationPaths ?? {}).some(id => !shotIds.includes(id))) {
    throw Object.assign(new Error("旁白必须对应所选镜头"), { status: 400 });
  }
  const workspace = await resolveWorkspace(req, directory);
  const document = await readDocument(workspace);
  if (!document?.plan) throw Object.assign(new Error("请先确认创作方案"), { status: 409 });
  assertConfirmedProposal(document);
  assertDesignConfirmed(document);
  assertShotNarrative(document);
  await composeWorkflow(res, workspace, document, shotIds, narrationPaths, "sample");
}

export async function exportFilm(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, narrationPaths } = exportFilmSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = await readDocument(workspace);
  assertExportReady(document);
  assertDesignConfirmed(document);
  assertShotNarrative(document);
  assertLockReady(document);
  const lockedVersion = await readFilmVersion(workspace, document.lock!.versionId);
  if (lockedVersion.proposalRevision !== document.lock!.proposalRevision
    || (lockedVersion.kind === "sample" && lockedVersion.output !== document.sample.output)) {
    throw Object.assign(new Error("已锁版本与当前方案或样片不一致，请审阅后重新锁画"), { status: 409 });
  }
  const shots = [...document.shots].sort((a, b) => a.startMs - b.startMs);
  let cursor = 0;
  for (const shot of shots) {
    if (shot.startMs !== cursor || shot.endMs <= cursor) throw Object.assign(new Error("请先调整镜头，使其连续覆盖成片时间轴"), { status: 409 });
    cursor = shot.endMs;
  }
  if (cursor !== document.plan.durationMs || new Set(shots.map(shot => shot.id)).size !== shots.length) {
    throw Object.assign(new Error("成片时间轴不完整或存在重复镜头"), { status: 409 });
  }
  const shotIds = shots.map(shot => shot.id);
  if (Object.keys(narrationPaths ?? {}).some(id => !shotIds.includes(id))) {
    throw Object.assign(new Error("旁白必须对应整片中的镜头"), { status: 400 });
  }
  const sampleNarration = document.sample.narrationPaths ?? {};
  if (Object.entries(narrationPaths ?? {}).some(([id, path]) => document.sample.shotIds.includes(id) && sampleNarration[id] !== path)) {
    throw Object.assign(new Error("样片中的旁白已确认，修改后请重新生成并确认样片"), { status: 409 });
  }
  await composeWorkflow(res, workspace, document, shotIds, { ...sampleNarration, ...narrationPaths }, "export");
}

async function composeWorkflow(res: Response, workspace: string, document: WorkflowDocument, shotIds: string[], narrationPaths: Record<string, string> | undefined, kind: "sample" | "export") {
  const clips = await Promise.all(shotIds.map(async shotId => {
    const reviewedClip = kind === "export" ? document.sample.renderPlan?.video.find(clip => clip.sceneId === shotId) : undefined;
    const reviewedPath = reviewedClip?.asset?.path;
    const render = document.renders.findLast(item => item.shotId === shotId && item.status === "ready" && item.output
      && (!reviewedClip || item.output === reviewedPath));
    if (reviewedClip && !render) {
      throw Object.assign(new Error(`镜头 ${shotId} 已确认的样片素材不可用，请重新生成并确认样片`), { status: 409 });
    }
    const shot = document.shots.find(item => item.id === shotId);
    if (!render?.output || !render.durationMs || !shot || render.durationMs !== shot.endMs - shot.startMs
      || (render.ratio ?? "16:9") !== document.plan?.ratio) {
      throw Object.assign(new Error(`请先按当前时长和画幅渲染镜头 ${shotId}`), { status: 409 });
    }
    const narration = Object.hasOwn(narrationPaths ?? {}, shotId)
      ? narrationPaths![shotId]
      : kind === "export" && document.sample.shotIds.includes(shotId) ? undefined : document.narrations[shotId] ?? render.narration;
    const effectPath = shot.sound?.path;
    const effectAtMs = shot.sound?.atMs ?? 0;
    if (effectPath && effectAtMs >= render.durationMs) {
      throw Object.assign(new Error(`镜头 ${shotId} 的音效落点必须在镜头内`), { status: 422 });
    }
    return {
      shotId,
      shot,
      render,
      effectPath,
      effectAtMs,
      effect: effectPath ? (await resolveWorkspacePath(workspace, effectPath)).path : undefined,
      startMs: shot.startMs,
      endMs: shot.endMs,
      videoPath: render.output,
      narrationPath: narration,
      output: (await resolveWorkspacePath(workspace, render.output)).path,
      narration: narration ? (await resolveWorkspacePath(workspace, narration)).path : undefined,
      durationMs: render.durationMs,
    };
  }));
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  res.once("close", cancel);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]);
    const { ffmpeg, ffprobe } = await prepareWorkspaceFfmpeg(signal);
    const versionId = crypto.randomUUID();
    const output = `filmWorkflow/${kind}-${versionId}.mp4`;
    const target = await resolveWorkspacePath(workspace, output);
    const renderPlan = buildShotPlan(document, versionId, clips, kind === "sample");
    if (!renderPlan || renderPlan.video.length !== clips.length) {
      throw Object.assign(new Error("每个镜头至少需要占据一帧"), { status: 422 });
    }
    const audioFrames = new Map<string, number>();
    const clipsById = new Map(clips.map(clip => [clip.shotId, clip]));
    for (const track of renderPlan.audio) {
      const clip = track.sceneId && clipsById.get(track.sceneId);
      const path = clip ? (track.role === "effect" ? clip.effect : clip.narration) : undefined;
      if (!path) throw new Error("渲染计划缺少音频素材");
      let frames = audioFrames.get(path);
      if (frames === undefined) {
        frames = await probeAudioFrames(ffprobe, path, signal);
        audioFrames.set(path, frames);
      }
      track.toFrame = Math.min(track.toFrame, track.fromFrame + frames);
    }
    const durationMs = clips.reduce((sum, clip) => sum + clip.durationMs, 0);
    await executeRenderPlan({ executable: ffmpeg, plan: renderPlan, output: target.path, signal,
      resolveAsset: async path => (await resolveWorkspacePath(workspace, path)).path,
    });
    signal.throwIfAborted();
    const usedNarration = Object.fromEntries(clips.flatMap(clip => clip.narrationPath ? [[clip.shotId, clip.narrationPath]] : []));
    const next: WorkflowDocument = kind === "sample"
      ? { ...document, sample: { shotIds, output, narrationPaths: usedNarration, renderPlan }, export: {}, stages: { ...document.stages, sample: "draft", film: "empty" } }
      : {
          ...document,
          export: {
            output, exportedAt: new Date().toISOString(), narrationPaths: usedNarration, renderPlan,
            clips: clips.map(({ shotId, startMs, endMs, videoPath, narrationPath, effectPath, effectAtMs }) => ({
              shotId, startMs, endMs, videoPath, narrationPath,
              effect: effectPath ? { path: effectPath, atMs: effectAtMs } : undefined,
            })),
          },
          // ACT: 跑到这一步说明整片已经真实落盘，film 应记为 confirmed；draft 会让人误以为还没出片。
          stages: { ...document.stages, film: "confirmed" },
        };
    await updateDocument(workspace, async current => {
      signal.throwIfAborted();
      assertCurrentDocument(current, document);
      await saveFilmVersion(workspace, current, renderPlan, kind, output, proposalRevision(current));
      return next;
    });
    res.set("Cache-Control", "no-store").json(success({ output, shotIds, durationMs, renderPlan }));
  } finally {
    res.off("close", cancel);
  }
}

export const reviewFields = {
  directory: directoryField,
  versionId: z.uuid(),
  source: z.enum(["filmWorkflow", "lyricMv"]).default("filmWorkflow"),
  judgement: z.boolean().optional(),
  providerId: z.string().trim().min(1).max(128).optional(),
  modelId: z.string().trim().min(1).max(128).optional(),
  // ACT: 构图门禁的读字窗口与章界必须显式登记；不传即按全部计入，不给「方便比较」开口子。
  readWindows: z.array(z.tuple([z.number().finite().nonnegative(), z.number().finite().positive()])).max(200).optional(),
  cuts: z.array(z.number().finite().nonnegative()).max(200).optional(),
  // ACT: 题材档只影响档内专属判定，L0 通用项始终执行。
  profileId: z.enum(["short-drama", "explainer-science", "history", "lyric-mv", "product-promo", "talking-head", "social-review"]).optional(),
};
const reviewSchema = z.strictObject(reviewFields);
const lyricVersion = z.object({ output: z.string().min(1).max(1024), renderPlan: renderPlanSchema.optional() });

/** 按来源装载冻结版本；歌词 MV 版本没有科普资料卡，只能做不依赖资料的取证。 */
async function readReviewTarget(workspace: string, versionId: string, source: "filmWorkflow" | "lyricMv") {
  if (source === "lyricMv") {
    const { path } = await resolveWorkspacePath(workspace, `lyricMv/version-${versionId}.json`);
    const info = await stat(path);
    if (!info.isFile() || info.size > 2 * 1024 * 1024) throw Object.assign(new Error("歌词 MV 版本记录无效"), { status: 422 });
    const version = lyricVersion.parse(JSON.parse(await readFile(path, "utf8")));
    if (!version.renderPlan) throw Object.assign(new Error("该歌词 MV 版本没有渲染计划，请重新预览或导出后再审片"), { status: 409 });
    return { plan: version.renderPlan, output: version.output, document: undefined };
  }
  const version = await readFilmVersion(workspace, versionId);
  return { plan: version.renderPlan, output: version.output, document: { ...version, facts: version.facts ?? [] } };
}

/** 通用审片入口：科普与歌词 MV 共用同一套取证；旧路由按 source 缺省为科普。 */
export async function review(req: Request, res: Response) {
  assertAppRequest(req);
  const input = reviewSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, input.directory);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once("close", cancel);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
    const target = await readReviewTarget(workspace, input.versionId, input.source);
    const review = await reviewRenderPlan(workspace, target.plan, target.output, signal, {
      document: target.document,
      judgement: input.judgement ? { providerId: input.providerId, modelId: input.modelId, transport: res.locals.agentTextTransport } : undefined,
      readWindows: input.readWindows, cuts: input.cuts, profileId: input.profileId,
    });
    signal.throwIfAborted();
    await saveVersionReview(workspace, review);
    res.set("Cache-Control", "no-store").json(success({ review }));
  } finally {
    res.off("close", cancel);
  }
}

export async function readContentResearch(workspace: string) {
  const { plan, brief, contentPlan, sources, facts } = (await readDocument(workspace)) ?? emptyWorkflow();
  return { plan, brief, contentPlan, sources, facts };
}

export const contentResearchInput = z.strictObject({
  sources: workflowDocument.shape.sources.unwrap(),
  facts: workflowDocument.shape.facts.unwrap().min(1),
});

export async function saveContentResearch(workspace: string, input: z.infer<typeof contentResearchInput>,
  approve: () => Promise<boolean>, signal?: AbortSignal) {
  const snapshot = await readDocument(workspace);
  const previous = snapshot ?? emptyWorkflow();
  const sources = [...previous.sources, ...input.sources];
  const facts = [...previous.facts, ...input.facts];
  const sourceIds = new Set(sources.map(source => source.id));
  if (sourceIds.size !== sources.length || new Set(facts.map(fact => fact.id)).size !== facts.length) {
    throw Object.assign(new Error("资料卡或来源编号重复，请为新增资料使用独立编号"), { status: 422 });
  }
  if (input.facts.some(fact => fact.numbers.some(number => !sourceIds.has(number.sourceId)))) {
    throw Object.assign(new Error("资料卡引用了不存在的来源"), { status: 422 });
  }
  contentResearchInput.parse({ sources, facts });
  signal?.throwIfAborted();
  if (!await approve()) return { saved: false as const };
  const saved = await updateDocument(workspace, current => {
    signal?.throwIfAborted();
    if (snapshot) assertCurrentDocument(current, snapshot);
    else if (current) throw Object.assign(new Error("工程已更新，请重新读取后继续制作"), { status: 409 });
    return applySave(previous, { directory: workspace, sources, facts, stages: { facts: "draft" } }).document;
  });
  return { saved: true as const, sourceCount: saved.sources.length, factCount: saved.facts.length };
}

export async function runContentDraft(workspace: string, input: z.infer<typeof directorInput>, signal: AbortSignal,
  transport?: Parameters<typeof draftContentDirections>[4]) {
  const snapshot = await readDocument(workspace);
  const result = await draftContentDirections(workspace, input, snapshot, signal, transport);
  if (result.status === "structured") {
    await updateDocument(workspace, current => {
      signal.throwIfAborted();
      if (snapshot) assertCurrentDocument(current, snapshot);
      else if (current) throw Object.assign(new Error("工程已更新，请重新读取后继续制作"), { status: 409 });
      return applySave(current ?? emptyWorkflow(), {
        directory: workspace, brief: result.brief, contentPlan: result.contentPlan,
        script: result.script,
        stages: result.script ? { script: "draft" } : undefined,
      }).document;
    });
  }
  return result;
}

const draftContentSchema = directorInput.extend({ directory: directoryField });
export const draftContentFields = draftContentSchema.shape;

export async function draftContent(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, ...input } = draftContentSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once("close", cancel);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
  try {
    signal.throwIfAborted();
    const result = await runContentDraft(workspace, input, signal, res.locals.agentTextTransport);
    res.set("Cache-Control", "no-store").json(success(result));
  } finally {
    res.off("close", cancel);
  }
}

const getVersionSchema = z.strictObject({ directory: directoryField, versionId: z.uuid() });
export const getVersionFields = getVersionSchema.shape;

export async function getVersion(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, versionId } = getVersionSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const version = await readFilmVersion(workspace, versionId);
  const review = await readVersionReview(workspace, versionId);
  res.set("Cache-Control", "no-store").json(success({ ...version, ...(review ? { review } : {}) }));
}

export const rulesFields = {
  directory: directoryField, versionId: z.uuid().optional(),
  profileId: z.string().trim().min(1).max(60).optional(),
  phase: z.enum(["creation", "review"]).optional(),
};
const rulesSchema = z.strictObject(rulesFields);

/** 返回 L0 规则表，并对指定工程（可选指定成片版本）逐条给出实测状态。 */
export async function rules(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, versionId, profileId: profileIdOverride, phase: phaseOverride } = rulesSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = (await readDocument(workspace)) ?? emptyWorkflow();
  // 有版本时用它推出容器参数，其余指标仍需调用方实测后回填。
  const version = versionId ? await readFilmVersion(workspace, versionId) : undefined;
  // 有版本时读回成片并用 ffmpeg 实测可机器量的项；缺少 FFmpeg 时只保留计划参数。
  let metrics: Parameters<typeof evaluateCommonRules>[0]["metrics"] = {};
  if (version) {
    metrics = {
      spec: { width: version.renderPlan.width, height: version.renderPlan.height, fps: version.renderPlan.fps,
        durationMs: Math.round(version.renderPlan.durationFrames * 1000 / version.renderPlan.fps) },
    };
    const { prepareWorkspaceFfmpeg } = await import("@/utils/ffmpeg");
    const tools = await prepareWorkspaceFfmpeg(AbortSignal.timeout(15_000)).catch(() => undefined);
    if (tools) {
      const { path: file } = await resolveWorkspacePath(workspace, version.output);
      const shots = version.shots.map(shot => ({ startMs: shot.startMs, endMs: shot.endMs }));
      const measured = await measureCommonMetrics({ ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe, file, shots,
        signal: AbortSignal.timeout(120_000) }).catch(() => undefined);
      if (measured) metrics = { ...metrics, ...measured };
    }
  }
  // 324：创作期只回 block+advice（硬约束最多 3 条），审片期才回全部含诊断项。
  const phase = phaseOverride ?? "review";
  const visible = phase === "creation" ? rulesForCreation().hard.concat(rulesForCreation().advice) : rulesForReview();
  const evaluated = evaluateCommonRules({ document, metrics });
  const results = evaluated.filter(result => visible.some(rule => rule.id === result.id));
  const profileId = profileIdOverride ?? document.typeProfileId;
  const profile = profileId ? getProduceProfile(profileId) : undefined;
  const profileBlockCount = profile ? profile.checks.filter(check => check.level === "block").length : 0;
  // 325 §十一①：预算只算 L0 画面 block 与档内 block，纪律 block 不占额度。
  const budget = assertHardBudget(commonRules, profileBlockCount);
  const exemptions = evaluateExemptions(document.exemptions ?? [], document.plan?.durationMs ?? 0);
  res.set("Cache-Control", "no-store").json(success({
    phase, rules: visible, results, gate: ruleGate(results),
    profile: profile ? { id: profile.id, label: profile.label, timelineBasis: profile.timelineBasis,
      checks: profile.checks, hardLimit: 3 } : undefined,
    profileBlockCount, budget,
    exemptions,
  }));
}

export const transitionBlocksFields = {
  directory: directoryField,
  blockId: z.string().trim().min(1).max(80).optional(),
  scanCopy: z.boolean().optional(),
};
const transitionBlocksSchema = z.strictObject(transitionBlocksFields);

/** 列出已归档转场块；指定 blockId 且 scanCopy 时顺带扫出该块的可替换文案。 */
export async function transitionBlocks(req: Request, res: Response) {
  assertAppRequest(req);
  const { blockId, scanCopy } = transitionBlocksSchema.parse(req.body);
  const blocks = transitionBlockIds.map(id => ({ id, seconds: transitionBlockSeconds(id) }));
  let copy: string[] | undefined;
  if (blockId) {
    if (!isTransitionBlock(blockId)) throw Object.assign(new Error("转场块不存在"), { status: 404 });
    if (scanCopy) copy = await scanTransitionBlockCopy(blockId);
  }
  res.set("Cache-Control", "no-store").json(success({ blocks, copy }));
}

export const transitionPreviewFields = {
  directory: directoryField,
  blockId: z.string().trim().min(1).max(80),
  copy: z.record(z.string(), z.string()).optional(),
  width: z.int().positive().max(7680).optional(),
  height: z.int().positive().max(7680).optional(),
  // 预览默认只渲前 4 秒：逐帧截图很慢，先让用户看注入效果，不必等整段。
  seconds: z.number().positive().max(30).optional(),
};
const transitionPreviewSchema = z.strictObject(transitionPreviewFields);

// ACT: 逐帧截图很慢（3 秒约 3 分钟），预览改成后台任务，前端用 taskId 轮询。
type PreviewTask = {
  id: string; blockId: string; status: "running" | "done" | "failed";
  frame: number; total: number; output?: string; error?: string; startedAt: string;
};
const previewTasks = new Map<string, PreviewTask>();
const previewTaskTtl = 30 * 60 * 1000;

/** 启动一支转场预览任务，立即返回 taskId；渲染在后台继续。 */
export async function transitionPreview(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, blockId, copy, width, height, seconds } = transitionPreviewSchema.parse(req.body);
  if (!isTransitionBlock(blockId)) throw Object.assign(new Error("转场块不存在"), { status: 404 });
  const workspace = await resolveWorkspace(req, directory);
  const clipSeconds = seconds ?? 4;
  const total = Math.round(Math.min(clipSeconds, transitionBlockSeconds(blockId)) * 30);
  const id = crypto.randomUUID();
  const task: PreviewTask = { id, blockId, status: "running", frame: 0, total, startedAt: new Date().toISOString() };
  for (const [key, value] of previewTasks) {
    if (Date.now() - new Date(value.startedAt).getTime() > previewTaskTtl) previewTasks.delete(key);
  }
  previewTasks.set(id, task);

  // 后台跑，不阻塞响应；失败写进任务状态，由查询接口报给前端。
  void (async () => {
    const signal = AbortSignal.timeout(900_000);
    try {
      const { ffmpeg } = await prepareWorkspaceFfmpeg(signal);
      const folder = await resolveWorkspacePath(workspace, "filmWorkflow/previews", true);
      await mkdir(folder.path, { recursive: true });
      const output = `filmWorkflow/previews/${blockId}-${id}.mp4`;
      const target = await resolveWorkspacePath(workspace, output);
      await renderTransitionBlock({
        id: blockId, executable: ffmpeg, output: target.path, signal, seconds: clipSeconds,
        ...(width && height ? { size: { width, height } } : {}),
        ...(copy ? { copy } : {}),
        onFrame: (frame) => { task.frame = frame; },
      });
      task.status = "done";
      task.output = output;
    } catch (error) {
      task.status = "failed";
      task.error = error instanceof Error ? error.message.slice(0, 500) : "预览渲染失败";
    }
  })();

  res.set("Cache-Control", "no-store").json(success({ taskId: id, blockId, seconds: clipSeconds, totalFrames: total }));
}

export const transitionPreviewStatusFields = { taskId: z.string().trim().min(1).max(64) };
const transitionPreviewStatusSchema = z.strictObject(transitionPreviewStatusFields);

/** 查询预览任务进度；done 时给出可直接预览的工作区相对路径。 */
export async function transitionPreviewStatus(req: Request, res: Response) {
  assertAppRequest(req);
  const { taskId } = transitionPreviewStatusSchema.parse(req.body);
  const task = previewTasks.get(taskId);
  if (!task) throw Object.assign(new Error("预览任务不存在或已过期"), { status: 404 });
  res.set("Cache-Control", "no-store").json(success({
    taskId: task.id, blockId: task.blockId, status: task.status,
    frame: task.frame, total: task.total,
    progress: task.total ? Math.min(1, task.frame / task.total) : 0,
    ...(task.output ? { output: task.output } : {}),
    ...(task.error ? { error: task.error } : {}),
  }));
}

export const lockFilmFields = { directory: directoryField, versionId: z.uuid() };
const lockFilmSchema = z.strictObject(lockFilmFields);

/** 用户按 1× 看完首版整片后锁画：记录已确认的版本与当时的草稿指纹。 */
export async function lockFilm(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, versionId } = lockFilmSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const document = await readDocument(workspace);
  if (!document?.plan) throw Object.assign(new Error("请先确认创作方案"), { status: 409 });
  assertConfirmedProposal(document);
  const version = await readFilmVersion(workspace, versionId);
  if (version.proposalRevision !== proposalRevision(document)) {
    throw Object.assign(new Error("该版本与当前方案不一致，请审阅当前版本后重新锁画"), { status: 409 });
  }
  // 当前已确认样片可作为首次总装的依据。锁定的是归档版本，输出文件与审片报告仍各自按版本保存。
  if (version.kind === "sample") assertConfirmedSample(document, version.output);
  const lock = { versionId, proposalRevision: version.proposalRevision, lockedAt: new Date().toISOString() };
  await updateDocument(workspace, current => {
    assertCurrentDocument(current, document);
    return { ...current, lock };
  });
  res.set("Cache-Control", "no-store").json(success(lock));
}

export const confirmSampleFields = { directory: directoryField, output: z.string().min(1).max(1024) };
const confirmSampleSchema = z.strictObject(confirmSampleFields);
// 旧客户端可继续传 output。成片统一写入独立的版本文件，实际路径由响应返回。
const exportFilmSchema = z.strictObject({
  directory: directoryField,
  output: confirmSampleFields.output.optional(),
  narrationPaths: sampleFields.narrationPaths,
});
export const exportFilmFields = exportFilmSchema.shape;

/** 用户确认样片后，才允许继续制作其余镜头。 */
export async function confirmSample(req: Request, res: Response) {
  assertAppRequest(req);
  const { directory, output } = confirmSampleSchema.parse(req.body);
  const workspace = await resolveWorkspace(req, directory);
  const next = await updateDocument(workspace, document => {
    if (!document?.sample.output) throw Object.assign(new Error("还没有可确认的样片"), { status: 409 });
    assertConfirmedProposal(document);
    if (document.sample.output !== output) {
      throw Object.assign(new Error("样片已更新，请预览当前版本后再确认"), { status: 409 });
    }
    return {
      ...document,
      sample: { ...document.sample, confirmedAt: new Date().toISOString() },
      stages: { ...document.stages, sample: "confirmed" },
    };
  });
  res.set("Cache-Control", "no-store").json(success(next));
}
