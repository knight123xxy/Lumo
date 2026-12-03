import { z } from "zod";

export const renderFrameRate = 30;

/** 首个采样时间不早于该边界的帧。相邻片段共用同一边界。 */
export function frameAt(ms: number) {
  return Math.ceil(ms * renderFrameRate / 1000);
}

const frameSpan = { fromFrame: z.int().nonnegative(), toFrame: z.int().nonnegative() };
const version = z.string().min(1);
export const renderPlanSchema = z.strictObject({
  schemaVersion: z.literal(1),
  versionId: version,
  source: z.enum(["lyricMv", "filmWorkflow"]),
  fps: z.literal(renderFrameRate),
  width: z.int().positive(),
  height: z.int().positive(),
  durationFrames: z.int().positive(),
  // B4 首版只支持全片单段节拍。没有节拍的旧归档继续按原计划读取。
  tempoMap: z.tuple([z.strictObject({ fromMs: z.literal(0), bpm: z.number().min(30).max(300) })]).optional(),
  video: z.array(z.strictObject({
    ...frameSpan, sceneId: version, sceneRevision: version,
    status: z.enum(["pending", "rendering", "ready", "failed"]),
    asset: z.strictObject({ path: version, sourceInFrame: z.int().nonnegative() }).optional(),
  })),
  subtitles: z.array(z.strictObject({ ...frameSpan, sceneId: version, text: z.string(), presentation: z.enum(["burnedIn", "separate"]) })),
  audio: z.array(z.strictObject({
    ...frameSpan, sceneId: version.optional(), path: version,
    role: z.enum(["music", "narration", "effect"]), sourceInMs: z.int().nonnegative(),
  })),
  output: z.strictObject({ container: z.literal("mp4"), videoCodec: z.literal("h264"), audioCodec: z.literal("aac") }),
}).superRefine((plan, context) => {
  for (const track of ["video", "subtitles", "audio"] as const) {
    for (const [index, clip] of plan[track].entries()) {
      if (clip.toFrame <= clip.fromFrame || clip.toFrame > plan.durationFrames) {
        context.addIssue({ code: "custom", path: [track, index], message: "片段帧区间超出计划或为空" });
      }
    }
  }
});

export type RenderPlan = z.infer<typeof renderPlanSchema>;
