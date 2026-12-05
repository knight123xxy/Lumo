import { z } from "zod";
import { frameAt, type RenderPlan } from "./renderPlan";
import type { Shot } from "./model";

/**
 * SFX 轨设计与密度检查（322 §3.7 / 325）。
 * 设计部分给创作期用：按镜头动作派生钉帧建议；检查部分给审片用：按成片音轨算密度。
 */
export const sfxKinds = ["whoosh", "impact", "riser", "sparkle", "transition", "foley"] as const;
export type SfxKind = (typeof sfxKinds)[number];

// ACT: 依据 video-shotcraft sound-design 的分类：运镜/落地/铺垫/光效/转场，其余归拟音。
const kindRules: [RegExp, SfxKind][] = [
  [/whoosh|运镜|推镜|推近|推近镜头|推进|拉镜|拉远|摇镜|pan|zoom|dolly/i, "whoosh"],
  [/impact|落地|砸|撞击|hit|slam/i, "impact"],
  [/riser|铺垫|渐强|起势/i, "riser"],
  [/sparkle|光效|闪|glow/i, "sparkle"],
  [/transition|转场|wipe|slide/i, "transition"],
];

export function classifyCue(cue: string): SfxKind {
  for (const [pattern, kind] of kindRules) if (pattern.test(cue)) return kind;
  return "foley";
}

export const sfxCue = z.strictObject({
  shotId: z.string().min(1).max(64),
  atMs: z.number().int().nonnegative(),
  kind: z.enum(sfxKinds),
  cue: z.string().trim().max(300),
  // ACT: path 为空表示这是待选材建议，创作期补上具体素材后再入轨。
  path: z.string().min(1).max(1024).optional(),
});
export type SfxCue = z.infer<typeof sfxCue>;

/** 从分镜派生 SFX 钉帧建议；已配置素材的沿用，未配置的按动作给出类型建议。 */
export function planSfxCues(shots: readonly Shot[]): SfxCue[] {
  return shots.flatMap(shot => {
    if (!shot.sound) return [];
    const kind = classifyCue(shot.sound.cue ?? shot.visual);
    return [{ shotId: shot.id, atMs: shot.sound.atMs ?? 0, kind, cue: shot.sound.cue ?? "",
      ...(shot.sound.path ? { path: shot.sound.path } : {}) }];
  });
}

/** 成片音轨里的 SFX 数量与密度；effect 轨按条计，不含音乐与旁白。 */
export function sfxDensity(plan: RenderPlan) {
  const effects = plan.audio.filter(track => track.role === "effect");
  const durationSec = plan.durationFrames / plan.fps;
  const per30Sec = durationSec > 0 ? effects.filter(track => track.path).length * 30 / durationSec : 0;
  return { count: effects.filter(track => track.path).length, durationSec, per30Sec, frames: effects.map(track => track.fromFrame) };
}

export const socialReviewReferencePer30Sec = 8;

/**
 * SFX 密度只报数，不作门禁。324 已把「SFX 每 3–5 秒一个」降为建议：
 * 324 §四 该档三条 block 是「前 3 秒回答这是什么／一个坑一个数一个判断／钩子不含黑帧」，
 * 不含密度；这里给参考值供人判，不判失败。
 */
export function checkSfxDensity(plan: RenderPlan, profileId: string | undefined) {
  const density = sfxDensity(plan);
  const reference = profileId === "social-review";
  return { ...density, reference, level: "advice" as const, status: "unverified" as const,
    evidence: reference
      ? `${density.count} 个音效 / ${density.durationSec.toFixed(1)} 秒，每 30 秒 ${density.per30Sec.toFixed(1)} 个（参考值 ${socialReviewReferencePer30Sec}，仅建议不作为门禁）。`
      : `本档不设 SFX 密度要求，仅记录 ${density.count} 个音效 / ${density.durationSec.toFixed(1)} 秒。` };
}

/** 把 SFX 建议折算成时间线帧，便于直接入轨核对。 */
export function cueFrames(shots: readonly Shot[], cues: readonly SfxCue[]) {
  const byId = new Map(shots.map(shot => [shot.id, shot]));
  return cues.map(cue => {
    const shot = byId.get(cue.shotId);
    return { ...cue, frame: shot ? frameAt(shot.startMs + cue.atMs) : undefined };
  });
}