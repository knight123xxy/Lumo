import { z } from "zod";
import { renderPlanSchema } from "./renderPlan";

// 知识讲解流水线的共享数据结构。工作台、Agent 和渲染共用同一份项目产物。
// ACT: 首版只保存已完成阶段的产物；未运行阶段留空，不做占位内容。

export const timeRange = z.strictObject({ startMs: z.number().int().nonnegative(), endMs: z.number().int().positive() });
export type TimeRange = z.infer<typeof timeRange>;

export const factCard = z.strictObject({
  id: z.string().min(1).max(64),
  claim: z.string().trim().min(1).max(500),
  numbers: z.array(z.strictObject({
    value: z.string().trim().min(1).max(80),
    unit: z.string().trim().max(40).optional(),
    condition: z.string().trim().max(300).optional(),
    sourceId: z.string().min(1).max(64),
    // 保留旧归档的 unverified。新增状态用于区分待查、带出处与有争议的数字。
    status: z.enum(["verified", "attributed", "disputed", "pending", "unverified"]),
  })).max(20),
});
export type FactCard = z.infer<typeof factCard>;

export const source = z.strictObject({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(300),
  url: z.url().max(2048).optional(),
  publisher: z.string().trim().max(200).optional(),
  checkedAt: z.string().datetime(),
});
export type Source = z.infer<typeof source>;

export const scriptLine = z.strictObject({
  id: z.string().min(1).max(64),
  narration: z.string().trim().min(1).max(2000),
  onScreen: z.string().trim().max(500).optional(),
  factIds: z.array(z.string().min(1).max(64)).max(10),
});
export type ScriptLine = z.infer<typeof scriptLine>;

// 场景规格：一个镜头一份，随工程保存并参与局部更新。四个字段组各管一件事。
// ACT: 全部为可选字段，旧工程没有 sceneSpec 时继续走原 recipe 渲染路径。
const layerKind = z.enum(["background", "subject", "text", "annotation", "foreground"]);
export const sceneLayer = z.strictObject({
  id: z.string().min(1).max(64),
  kind: layerKind,
  // 文本或组件内绘制单元的键；不写绝对路径与字体文件路径。
  content: z.string().max(1000),
  graphic: z.strictObject({
    type: z.enum(["rect", "circle", "path", "polyline", "grid"]),
    fill: z.union([z.string().regex(/^#[\da-f]{6}$/i), z.literal("none")]).optional(),
    stroke: z.string().regex(/^#[\da-f]{6}$/i).optional(),
    strokeWidth: z.number().min(0).max(64).optional(),
    radius: z.number().min(0).max(1).optional(),
    points: z.array(z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })).max(80).optional(),
    columns: z.number().int().min(1).max(24).optional(),
    rows: z.number().int().min(1).max(24).optional(),
    gradient: z.strictObject({
      type: z.enum(["linear", "radial"]),
      from: z.string().regex(/^#[\da-f]{6}$/i),
      to: z.string().regex(/^#[\da-f]{6}$/i),
      angle: z.number().min(0).max(360).optional(),
    }).optional(),
    texture: z.enum(["none", "grid", "dots"]).optional(),
  }).refine(graphic => !["path", "polyline"].includes(graphic.type) || (graphic.points?.length ?? 0) >= 2, {
    path: ["points"], message: "图形路径至少需要两个点",
  }).optional(),
  box: z.strictObject({
    x: z.number().min(0).max(1), y: z.number().min(0).max(1),
    width: z.number().positive().max(1), height: z.number().positive().max(1),
  }),
});
export type SceneLayer = z.infer<typeof sceneLayer>;

export const sceneKeyframe = z.strictObject({
  atMs: z.number().int().nonnegative(),
  props: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
  easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out", "spring"]).optional(),
});
export const sceneTrack = z.strictObject({
  layerId: z.string().min(1).max(64),
  keyframes: z.array(sceneKeyframe).min(1).max(60),
});
export type SceneTrack = z.infer<typeof sceneTrack>;

export const sceneCue = z.strictObject({
  type: z.enum(["beat", "hit", "chapter", "textIn", "textOut"]),
  atMs: z.number().int().nonnegative(),
  // 对齐到全片节拍网格的重拍或半拍。
  snapTo: z.enum(["bar", "beat", "halfBeat"]).optional(),
  label: z.string().trim().max(120).optional(),
});
export type SceneCue = z.infer<typeof sceneCue>;

const capabilityGap = z.strictObject({
  wanted: z.string().trim().min(1).max(300),
  available: z.string().trim().min(1).max(300),
  fallback: z.string().trim().min(1).max(500),
});

export const sceneSpec = z.strictObject({
  sceneId: z.string().min(1).max(64),
  componentId: z.string().min(1).max(80),
  componentVersion: z.number().int().positive(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  // 这一镜要让观众知道什么，来自内容导演的信息目标。
  intent: z.string().trim().max(500).optional(),
  styleAnchorId: z.string().min(1).max(64).optional(),
  // 转场块用：扫描到的原文 → 本镜实际文案；其它组件忽略此字段。
  copy: z.record(z.string().max(300), z.string().max(300)).optional(),
  capabilityGap: capabilityGap.optional(),
  layers: z.array(sceneLayer).min(1).max(12),
  tracks: z.array(sceneTrack).max(30).default([]),
  cues: z.array(sceneCue).max(30).default([]),
});
export type SceneSpec = z.infer<typeof sceneSpec>;

export const shot = z.strictObject({
  id: z.string().min(1).max(64),
  lineIds: z.array(z.string().min(1).max(64)).min(1).max(6),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  visual: z.string().trim().min(1).max(1000),
  // 渲染入口：recipe 是已核验的可运行镜头配方，data 只保存本次计算输入。
  recipe: z.string().min(1).max(80),
  data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  text: z.string().trim().max(500).optional(),
  // 322 §四：景别用于校验「同景别连续」；旧工程缺省时不参与判定。
  shotSize: z.enum(["wide", "full", "medium", "close", "extremeClose"]).optional(),
  // 319 §3.2：声音已经给了什么信息，本镜画面必须新增什么；缺失不得渲染。
  soundGiven: z.string().trim().min(1).max(300).optional(),
  visualAdd: z.string().trim().min(1).max(300).optional(),
  // 视觉导演产出的场景规格；旧工程缺省时按 recipe 渲染。
  sceneSpec: sceneSpec.optional(),
  sound: z.strictObject({
    cue: z.string().trim().max(300).optional(),
    path: z.string().min(1).max(1024).optional(),
    atMs: z.number().int().nonnegative().optional(),
  }).optional(),
});
export type Shot = z.infer<typeof shot>;

export const styleSheet = z.strictObject({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  colors: z.array(z.strictObject({ role: z.string().trim().min(1).max(40), value: z.string().regex(/^#[\da-f]{6}$/i) })).min(1).max(12),
  typography: z.string().trim().max(300),
  texture: z.string().trim().max(300),
  motion: z.string().trim().max(300),
  referenceFrame: z.string().trim().max(1024).optional(),
  sourceId: z.string().min(1).max(64).optional(),
  // 只有截图时，时长、转场和音乐落点需要核对；这里明确标出未确认项。
  pendingChecks: z.array(z.string().trim().max(200)).max(10),
});
export type StyleSheet = z.infer<typeof styleSheet>;

export const filmPlan = z.strictObject({
  title: z.string().trim().min(1).max(300),
  angle: z.string().trim().min(1).max(500),
  audience: z.string().trim().min(1).max(200),
  durationMs: z.number().int().min(15_000).max(180_000),
  bpm: z.number().min(30).max(300).optional(),
  ratio: z.enum(["16:9", "9:16"]),
});
export type FilmPlan = z.infer<typeof filmPlan>;

const briefValue = z.strictObject({ value: z.string().trim().min(1).max(500), inferred: z.boolean() });
const referenceMethod = z.string().trim().min(1).max(500).optional();
export const creativeBrief = z.strictObject({
  topic: z.string().min(1).max(2000),
  userSpec: z.array(z.string().min(1).max(1000)).max(30),
  audience: briefValue,
  goal: briefValue,
  references: z.array(z.strictObject({
    id: z.string().min(1).max(64),
    kind: z.enum(["video", "image", "text", "styleCard"]),
    borrow: z.strictObject({
      narrative: referenceMethod, composition: referenceMethod, motion: referenceMethod,
      texture: referenceMethod, rhythm: referenceMethod,
    }),
    replace: z.array(z.string().min(1).max(500)).max(20),
  })).max(20),
  inferredFields: z.array(z.string().min(1).max(64)).max(30),
});

const contentDirection = z.strictObject({
  id: z.string().min(1).max(64),
  narrativeMode: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().min(1).max(500),
  beats: z.array(z.string().trim().min(1).max(300)).min(2).max(10),
});
export const contentPlan = z.strictObject({
  directions: z.array(contentDirection).min(2).max(3),
  selectedDirectionId: z.string().min(1).max(64).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  hook: z.string().trim().min(1).max(300).optional(),
  segments: z.array(z.strictObject({
    id: z.string().min(1).max(64),
    infoGoal: z.string().trim().min(1).max(500),
    // 这一段观众看的是什么、为什么值得看；缺失不得出分镜（319 §3.1）。
    point: z.string().trim().min(1).max(200).optional(),
    budgetChars: z.int().positive().max(2000),
    lineIds: z.array(z.string().min(1).max(64)).max(80),
  })).min(1).max(40).optional(),
}).superRefine((plan, context) => {
  const ids = new Set(plan.directions.map(direction => direction.id));
  const modes = new Set(plan.directions.map(direction => direction.narrativeMode));
  if (ids.size !== plan.directions.length || modes.size !== plan.directions.length) {
    context.addIssue({ code: "custom", path: ["directions"], message: "候选讲法需有唯一 ID 和不同叙事模式" });
  }
  if ((plan.selectedDirectionId && !ids.has(plan.selectedDirectionId))
    || (!plan.selectedDirectionId && (plan.title || plan.hook || plan.segments))) {
    context.addIssue({ code: "custom", path: ["selectedDirectionId"], message: "请选择有效讲法再填写标题、钩子或分段" });
  }
});

export const shotStatus = z.enum(["pending", "rendering", "ready", "failed"]);
export type ShotStatus = z.infer<typeof shotStatus>;

export const shotRender = z.strictObject({
  shotId: z.string().min(1).max(64),
  status: shotStatus,
  output: z.string().max(1024).optional(),
  durationMs: z.number().int().positive().optional(),
  ratio: filmPlan.shape.ratio.optional(),
  attempt: z.number().int().nonnegative(),
  error: z.string().max(1000).optional(),
  // 该镜旁白配音，可选：未配置语音模型时留空，样片以无声镜头合成。
  narration: z.string().max(1024).optional(),
  updatedAt: z.string().datetime(),
});
export type ShotRender = z.infer<typeof shotRender>;

export const stageState = z.enum(["empty", "draft", "confirmed", "failed"]);
export type StageState = z.infer<typeof stageState>;

export const workflowDocument = z.strictObject({
  version: z.literal(1),
  confirmedProposal: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  plan: filmPlan.optional(),
  brief: creativeBrief.optional(),
  contentPlan: contentPlan.optional(),
  sources: z.array(source).max(30).default([]),
  facts: z.array(factCard).max(30).default([]),
  script: z.array(scriptLine).max(80).default([]),
  style: styleSheet.optional(),
  // 322 §三：题材档决定 L1 规则；未选择时只跑 L0。
  typeProfileId: z.string().trim().min(1).max(60).optional(),
  // 322 §四：豁免必须登记后才生效，全片合计不超过 15%。
  exemptions: z.array(z.strictObject({
    id: z.string().trim().min(1).max(64),
    kind: z.enum(["reading", "breath", "emotion", "same-scale"]),
    fromMs: z.number().int().nonnegative(),
    toMs: z.number().int().positive(),
    text: z.string().trim().max(500).optional(),
    reason: z.string().trim().max(300).optional(),
  })).max(60).default([]),
  shots: z.array(shot).max(40).default([]),
  renders: z.array(shotRender).max(120).default([]),
  // 逐镜旁白音频，键为镜头 ID；由配音接口写入，合成时优先使用。
  narrations: z.record(z.string().min(1).max(64), z.string().min(1).max(1024)).default({}),
  stages: z.strictObject({
    facts: stageState, script: stageState, style: stageState, shots: stageState, sample: stageState, film: stageState,
  }),
  // 319 §4 锁画：用户按 1× 看完首版并确认的成片版本。版本快照单独保存，
  // 这里只记指针与当时的草稿指纹，后续改动不会污染已确认版本，但会标记为需重新确认。
  lock: z.strictObject({
    versionId: z.uuid(),
    proposalRevision: z.string().regex(/^[a-f0-9]{64}$/),
    lockedAt: z.string().datetime(),
  }).optional(),
  sample: z.strictObject({
    shotIds: z.array(z.string().min(1).max(64)).max(6).default([]),
    output: z.string().max(1024).optional(),
    renderPlan: renderPlanSchema.optional(),
    narrationPaths: z.record(z.string().min(1).max(64), z.string().min(1).max(1024)).optional(),
    confirmedAt: z.string().datetime().optional(),
  }).default({ shotIds: [] }),
  export: z.strictObject({
    output: z.string().max(1024).optional(),
    renderPlan: renderPlanSchema.optional(),
    exportedAt: z.string().datetime().optional(),
    clips: z.array(timeRange.extend({
      shotId: z.string().min(1).max(64),
      videoPath: z.string().min(1).max(1024),
      narrationPath: z.string().min(1).max(1024).optional(),
      effect: z.strictObject({ path: z.string().min(1).max(1024), atMs: z.number().int().nonnegative() }).optional(),
    })).max(40).optional(),
    narrationPaths: z.record(z.string().min(1).max(64), z.string().min(1).max(1024)).optional(),
  }).default({}),
  updatedAt: z.string().datetime(),
});
export type WorkflowDocument = z.infer<typeof workflowDocument>;

export function emptyWorkflow(): WorkflowDocument {
  return {
    version: 1,
    sources: [], facts: [], script: [], shots: [], renders: [], narrations: {}, exemptions: [],
    stages: { facts: "empty", script: "empty", style: "empty", shots: "empty", sample: "empty", film: "empty" },
    sample: { shotIds: [] }, export: {},
    updatedAt: new Date().toISOString(),
  };
}

/** 校验镜头时间轴：按顺序不重叠，且都在成片时长内。 */
export function validateShots(shots: Shot[], durationMs: number, continuous = false) {
  const sorted = [...shots].sort((a, b) => a.startMs - b.startMs);
  let cursor = 0;
  for (const shot of sorted) {
    if (shot.startMs < cursor) throw new Error(`镜头 ${shot.id} 与前一个镜头重叠`);
    if (continuous && shot.startMs > cursor) throw new Error(`镜头 ${shot.id} 前有空档（${cursor}–${shot.startMs} 毫秒）`);
    if (shot.endMs <= shot.startMs) throw new Error(`镜头 ${shot.id} 的结束时间须晚于开始时间`);
    if (shot.endMs > durationMs) throw new Error(`镜头 ${shot.id} 超出成片时长`);
    if (shot.sound?.path && (shot.sound.atMs ?? 0) >= shot.endMs - shot.startMs) {
      throw new Error(`镜头 ${shot.id} 的音效落点必须在镜头内`);
    }
    cursor = shot.endMs;
  }
  if (continuous && cursor !== durationMs) {
    throw new Error(`时间轴末尾有空档（${cursor}–${durationMs} 毫秒）`);
  }
}

const numberStatusLabels: Record<string, string> = {
  verified: "已核实", attributed: "有出处", disputed: "有争议", pending: "待核实", unverified: "未核实",
};

/**
 * 未核实数字不能进入旁白。
 * ACT: 旧版只报「事实 f6 还有待核实数字」，用户既不知道是哪个数字、也不知道怎么改；
 * 这里逐条列出「哪句旁白、哪个数字、当前状态」，并给出三种改法。
 */
export function assertNarrationGrounding(script: ScriptLine[], facts: FactCard[], sources: Source[]) {
  const sourceIds = new Set(sources.map(item => item.id));
  const factMap = new Map(facts.map(fact => [fact.id, fact]));
  const problems: string[] = [];
  for (const line of script) {
    const quoted = line.narration.length > 20 ? `${line.narration.slice(0, 20)}…` : line.narration;
    const seen = new Set<string>();
    for (const factId of line.factIds) {
      const fact = factMap.get(factId);
      if (!fact) throw new Error(`脚本 ${line.id}（「${quoted}」）引用了不存在的事实 ${factId}；请删掉这条引用，或先补上对应的资料卡。`);
      for (const number of fact.numbers) {
        if (number.status === "verified" && sourceIds.has(number.sourceId)) continue;
        const label = `${number.value}${number.unit ?? ""}`;
        const key = `${factId}:${label}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const reason = number.status !== "verified"
          ? `状态是「${numberStatusLabels[number.status] ?? number.status}」`
          : `引用的来源 ${number.sourceId} 不在工程来源里`;
        problems.push(`· 脚本 ${line.id}「${quoted}」里的 ${label}（事实 ${factId}，${reason}）`);
      }
    }
  }
  if (!problems.length) return;
  const shown = problems.slice(0, 4).join("\n");
  const rest = problems.length > 4 ? `\n…还有 ${problems.length - 4} 处同类问题` : "";
  throw new Error(`旁白里还有未核实的数字，不能确认方案：\n${shown}${rest}\n改法（任选其一）：① 亲自核对原文后，把该数字标为「已核实」并填上来源 id；② 改写这句旁白，不引用这个数字；③ 换成有出处、可核实的说法。核不了的数字就不要写进旁白。`);
}