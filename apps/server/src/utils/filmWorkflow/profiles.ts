import { z } from "zod";

/**
 * 题材档制作档案（322 §3）：每档写四件事——定位、结构、节奏与声音、专属生成与专属检查。
 * L0 通用规则只有一份且不可关；换档只有这里变化。
 */
export const checkerRef = z.strictObject({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  // ACT: program 表示本项已能被程序判；human 表示必须人判，审片只登记未验证。
  kind: z.enum(["program", "human"]),
  // 324/325：每档硬门禁不超过 3 条，其余为建议或诊断。
  level: z.enum(["block", "advice", "diagnose"]).default("advice"),
});
export type CheckerRef = z.infer<typeof checkerRef>;

export const produceProfile = z.strictObject({
  id: z.enum(["short-drama", "explainer-science", "history", "lyric-mv", "product-promo", "talking-head", "social-review"]),
  label: z.string().trim().min(1).max(40),
  positioning: z.string().trim().min(1).max(200),
  /// 时基：排片与对齐以什么为锚。
  timelineBasis: z.enum(["narration", "beat", "speech", "visual"]),
  structure: z.array(z.string().trim().min(1).max(120)).min(1).max(8),
  rhythm: z.string().trim().min(1).max(300),
  generate: z.array(z.string().trim().min(1).max(160)).min(1).max(8),
  checks: z.array(checkerRef).min(1).max(10),
});
export type ProduceProfile = z.infer<typeof produceProfile>;

const cvRhythm = { id: "rhythm.cv", label: "镜头时长变异系数 ≥ 0.25", level: "block" as const, kind: "program" as const };
const beatSync = { id: "beat.sync", label: "卡点与歌词时码误差 ≤ 1 帧", level: "block" as const, kind: "program" as const };
const stillGate = { id: "still.registered", label: "静默与读字已登记（L0）", level: "advice" as const, kind: "program" as const };

export const produceProfiles: ProduceProfile[] = [
  { id: "short-drama", label: "短剧 / 漫剧", positioning: "有角色、有冲突、追更", timelineBasis: "visual",
    structure: ["1 秒内给冲突或异常", "每集结尾留悬念", "对白驱动而非旁白"],
    rhythm: "镜头短，允许密集硬切；情绪点前留半拍",
    generate: ["角色跨镜一致（造型/服装/声线）", "场景有连续性", "对白与口型对齐"],
    checks: [{ id: "character.consistency", label: "同一角色跨镜可比对", level: "block", kind: "human" },
      { id: "hook.suspense", label: "每集有可复述的悬念", level: "advice", kind: "human" },
      { id: "emotion.padding", label: "无对白时是否有情绪动作填充", level: "advice", kind: "human" }] },
  { id: "explainer-science", label: "科普", positioning: "让人懂一个机制或一个反常识", timelineBasis: "narration",
    structure: ["现象/反常识", "机制分层", "验证", "结论"],
    rhythm: "允许缓；但每镜必须有画面增量，不能只有字幕推进",
    generate: ["事实卡带来源与状态", "未核实数字不得以精确值出现", "每段一句看点"],
    checks: [{ id: "number.traceable", label: "每个数字能追溯到事实卡", level: "block", kind: "program" },
      { id: "frame.increment", label: "画面是否解释了机制（存在画面增量）", level: "block", kind: "human" },
      { id: "promise.kept", label: "开头承诺是否兑现", level: "advice", kind: "human" }] },
  { id: "history", label: "历史", positioning: "讲清一个事件的因果或转折", timelineBasis: "narration",
    structure: ["时间锚点清晰", "已核实事实／有归属的解释／争议三层分离"],
    rhythm: "偏缓；地图与时间轴承担叙事",
    generate: ["含推演或重演必须有声明层", "片尾标资料截止时间", "日期与地名可追溯"],
    checks: [{ id: "layers.marked", label: "三层标注是否齐", level: "block", kind: "human" },
      { id: "disclaimer.exists", label: "声明层是否存在", level: "advice", kind: "human" },
      { id: "timeline.order", label: "时间顺序有无自相矛盾", level: "advice", kind: "human" }] },
  { id: "lyric-mv", label: "歌词 MV", positioning: "歌曲 + 画面叙事", timelineBasis: "beat",
    structure: ["每案一个故事（角色/目标/转折/结局），而非给歌词换皮"],
    rhythm: "卡点落小节线；情绪段落可长镜头",
    generate: ["歌词时码与画面绑定", "同一角色跨镜一致", "画风统一"],
    checks: [beatSync,
      { id: "line.isolated", label: "改一句歌词只影响关联镜头", level: "advice", kind: "program" },
      { id: "design.match", label: "画风与 DESIGN 一致", level: "advice", kind: "human" }] },
  { id: "product-promo", label: "产品宣传片", positioning: "让人记住卖点并想试", timelineBasis: "visual",
    structure: ["先给最强效果", "再讲能力", "再给行动入口"],
    rhythm: "镜头时长变异系数 ≥ 0.25（见 312）",
    generate: ["品牌配色/字体一致", "产品名出现 ≥ 3 次", "首帧可识别产品"],
    checks: [cvRhythm,
      { id: "claim.true", label: "卖点是否与真实功能一致、有无夸大", level: "advice", kind: "human" },
      { id: "continuity.score", label: "承接收分（312 carry）", level: "diagnose", kind: "human" }] },
  { id: "talking-head", label: "口播 / 带货", positioning: "真人出镜说清一件事或促转化", timelineBasis: "speech",
    structure: ["前 3 秒给结论或问题", "中段给理由", "结尾给动作"],
    rhythm: "剪掉长停顿与口癖；关键句前后留呼吸",
    generate: ["字幕单行 ≤ 18 字", "念到的卖点必须有字幕或图卡"],
    checks: [{ id: "silence.tightened", label: "静默段是否已收紧", level: "advice", kind: "program" },
      { id: "caption.aligned", label: "字幕是否逐句对齐", level: "block", kind: "program" },
      { id: "claim.evidence", label: "卖点表述是否有依据（合规）", level: "advice", kind: "human" }] },
  { id: "social-review", label: "社媒工具评测", positioning: "帮观众判断这个工具该不该用", timelineBasis: "speech",
    structure: ["钩子 2.5–3 秒", "价值承诺", "干货", "坑", "判断（含谁别用）", "收口"],
    rhythm: "对称／U 型／渐快三模板之一",
    generate: ["观众十问，前 3 句必答 Q1 或 Q7", "一个坑、一个数、一个判断"],
    checks: [{ id: "hook.answers-what", label: "前 3 秒是否回答「这是什么」", level: "block", kind: "human" },
      { id: "trio.complete", label: "坑／数／判断三件套是否齐", level: "advice", kind: "human" },
      { id: "sfx.density", label: "SFX 密度（30 秒 ≥ 8）", level: "diagnose", kind: "program" }] },
];

export function listProduceProfiles() {
  return produceProfiles.map(profile => produceProfile.parse(profile));
}

export function getProduceProfile(id: string) {
  return listProduceProfiles().find(profile => profile.id === id);
}