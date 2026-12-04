import { z } from "zod";
import type { Rule } from "./rules";

// 322 §三：每题材一份制作 profile，写清「定位、结构、节奏与声音、专属生成、专属检查」。
// 按 §六 的落地顺序，先完整实现 social-review 与 explainer-science 两档，
// 其余五档只登记元数据、不参与门禁，避免一次写完七档却没人验过。
export const typeProfileShape = z.strictObject({
  id: z.string().trim().min(1).max(60).regex(/^[a-z][\w-]*$/),
  name: z.string().trim().min(1).max(120),
  positioning: z.string().trim().min(1).max(300),
  structure: z.string().trim().min(1).max(500),
  rhythm: z.string().trim().min(1).max(500),
  generation: z.string().trim().min(1).max(500),
  checks: z.string().trim().min(1).max(500),
});
export type TypeProfile = z.infer<typeof typeProfileShape>;

const profile = (value: TypeProfile, rules: Rule[]): TypeProfile & { rules: Rule[] } => ({ ...value, rules });

const explainerScienceRules: Rule[] = [
  { id: "explainer.fact-traceable", layer: "type", scope: "explainer-science", statement: "每个精确数字都要能追到事实卡来源", onFail: "block",
    check: { kind: "auto", metric: "数字与事实卡对应率", threshold: "100%", method: "比对 script.factIds 与文案中的数字" },
    why: "数字没有来源，科普就变成了说法。" },
  { id: "explainer.visual-add", layer: "type", scope: "explainer-science", statement: "每镜必须有画面增量，不能只是把旁白摆成字幕", onFail: "block",
    check: { kind: "auto", metric: "soundGiven/visualAdd 完整率", threshold: "100% 镜头填写", method: "读分镜契约字段" },
    why: "只有字幕推进的镜头等于废镜。" },
  { id: "explainer.promise-kept", layer: "type", scope: "explainer-science", statement: "开头提出的问题要在片内回答", onFail: "block",
    check: { kind: "human", metric: "承诺兑现段落", threshold: "能指出段落", method: "人工核对开头与结论" },
    why: "科普的完播靠最后那句「原来如此」。" },
];

const socialReviewRules: Rule[] = [
  { id: "social.hook-3s", layer: "type", scope: "social-review", statement: "前 3 秒回答「这是什么」", onFail: "block",
    check: { kind: "auto", metric: "首镜时长与首句内容", threshold: "首镜 ≤ 3 秒且含对象名", method: "读首镜 endMs 与首句文案" },
    why: "3 秒说不清是什么，观众就划走了。" },
  { id: "social.three-pieces", layer: "type", scope: "social-review", statement: "一个坑、一个数、一个判断三件套齐全", onFail: "warn",
    check: { kind: "auto", metric: "三件套命中数", threshold: "3/3", method: "读脚本标注的坑/数/判断" },
    why: "评测没有判断，等于念参数。" },
  { id: "social.sfx-density", layer: "type", scope: "social-review", statement: "30 秒内音效不少于 8 处", onFail: "warn",
    check: { kind: "auto", metric: "音效密度", threshold: "≥ 8 / 30s", method: "统计音效轨落点" },
    why: "节奏感靠音效点，不靠文案。" },
];

const profiles_: (TypeProfile & { rules: Rule[] })[] = [
  profile({ id: "social-review", name: "社媒工具评测",
    positioning: "帮观众判断「这个工具该不该用」",
    structure: "钩子 2.5–3 秒 → 价值承诺 → 干货 → 坑 → 判断（含谁别用）→ 收口",
    rhythm: "对称／U 型／渐快三模板之一",
    generation: "观众十问，前 3 句必答 Q1 或 Q7；一个坑、一个数、一个判断",
    checks: "前 3 秒是否回答「这是什么」；三件套是否齐；SFX 密度" }, socialReviewRules),
  profile({ id: "explainer-science", name: "科普",
    positioning: "让人懂一个机制或一个反常识",
    structure: "现象/反常识 → 机制分层 → 验证 → 结论；每段一个信息目标",
    rhythm: "允许缓，但每镜必须有画面增量",
    generation: "事实卡带来源与状态；未核实数字不得以精确值出现；每段一句看点",
    checks: "数字可追溯；画面增量存在；开头承诺兑现" }, explainerScienceRules),
  profile({ id: "short-drama", name: "短剧／漫剧", positioning: "有角色、有冲突、追更",
    structure: "1 秒内给冲突；每集结尾留悬念；对白驱动", rhythm: "镜头短，允许密集硬切",
    generation: "角色跨镜一致；场景连续；对白与口型对齐", checks: "角色一致性；悬念可复述" }, []),
  profile({ id: "history", name: "历史", positioning: "讲清一个事件的因果或转折",
    structure: "时间锚点清晰；事实／解释／争议三层分离", rhythm: "偏缓，地图与时间轴承担叙事",
    generation: "推演须有声明层；片尾标资料截止时间", checks: "三层标注齐；时间顺序无矛盾" }, []),
  profile({ id: "lyric-mv", name: "歌词 MV", positioning: "歌曲 + 画面叙事",
    structure: "每案一个故事，而不只是给歌词换皮", rhythm: "卡点落小节线；情绪段落可长镜头",
    generation: "歌词时码与画面绑定；同一角色跨镜一致", checks: "改一句只影响关联镜头；节拍误差 ≤ 1 帧" }, []),
  profile({ id: "product-promo", name: "产品宣传片", positioning: "让人记住卖点并想试",
    structure: "先给最强效果，再讲能力，再给行动入口", rhythm: "CV ≥ 0.25",
    generation: "品牌配色字体一致；产品名出现 ≥ 3 次", checks: "卖点与真实功能一致；无夸大" }, []),
  profile({ id: "talking-head", name: "口播／带货", positioning: "真人出镜说清一件事或促转化",
    structure: "前 3 秒给结论；中段给理由；结尾给动作", rhythm: "剪掉长停顿与口癖；关键句前后留呼吸",
    generation: "字幕单行 ≤ 18 字；念到的卖点必须有字幕或图卡", checks: "静默收紧；字幕逐句对齐；表述有依据" }, []),
];

export const typeProfiles = typeProfileShape.array().parse(profiles_.map(({ rules: _rules, ...rest }) => rest))
  .map(value => ({ ...value, rules: profiles_.find(item => item.id === value.id)!.rules }));
export const typeProfileIds = typeProfiles.map(item => item.id);

export function resolveProfile(id: string | undefined) {
  if (!id) return undefined;
  return typeProfiles.find(item => item.id === id);
}

/** 尚未接线规则的档位；调用方据此说明「该档只有元数据」。 */
export function profileRulesReady(id: string) {
  return (resolveProfile(id)?.rules.length ?? 0) > 0;
}
