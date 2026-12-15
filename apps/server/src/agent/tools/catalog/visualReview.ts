import { mkdir, readFile, realpath, rm } from "@lumo/file";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { hasVisionProvider, reviewStyleFramesDetailed, type ReviewAttemptError } from "@/utils/vision/review";
import type { ToolModule } from "../types";

// ACT(task-91 G②)：工具级视觉评审——Agent 不直接看图，而是调用本工具；
// 工具抽 3 帧交给用户配置的视觉模型，返回文字结论（像/勉强/不像 + 问题 + 建议）。

type Verdict = "像" | "勉强" | "不像";

async function probeDuration(ffprobe: string, path: string): Promise<number> {
  const child = Bun.spawn([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path], { stdout: "pipe", stderr: "pipe" });
  const text = (await new Response(child.stdout).text()).trim();
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export const toolModule: ToolModule = {
  id: "visualReview",
  label: "视觉评审",
  create({ cwd }) {
    const tools: ToolDefinition[] = [{
      name: "reviewVisual", label: "看看画面效果（视觉评审）",
      description: "对项目内的视频/图片做视觉评审：自动抽 3 帧交给用户配置的视觉模型，返回「像/勉强/不像」、具体问题与修改建议。"
        + "适用于渲染产物、生成图片、时间线片段的质量检查。不要声称自己不能看图——用这个工具即可。",
      parameters: z.toJSONSchema(z.strictObject({
        path: z.string().trim().min(1).max(1024).describe("项目内相对路径（如 assets/lemo/xxx.mp4 或 assets/a.png）"),
        focus: z.string().trim().max(300).optional().describe("评审焦点/期望风格（如「Art Deco 风格还原度」），会作为评分清单"),
        start: z.number().min(0).optional().describe("视频评审起点秒数，默认按整段 20%/50%/80% 抽帧"),
        end: z.number().min(0).optional().describe("视频评审终点秒数"),
      })), executionMode: "sequential",
      async execute(_id, rawInput) {
        const input = rawInput as { path: string; focus?: string; start?: number; end?: number };
        if (!(await hasVisionProvider())) {
          const payload = {
            status: "no_vision_model" as const,
            hint: "当前没有配置视觉模型：请在 设置 → 模型 里选择支持看图的模型（Gemini 3.8 Flash / Claude Fable 5.2），或填写本地 Key 后重试。",
          };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const root = await realpath(cwd);
        const absolute = (await resolveWorkspacePath(root, input.path)).path;
        const extension = extname(absolute).toLowerCase();
        const isImage = /\.(png|jpe?g|webp|gif|avif)$/.test(extension);
        const tools = await prepareWorkspaceFfmpeg();
        const images: Uint8Array[] = [];
        if (isImage) {
          images.push(new Uint8Array(await readFile(absolute)));
        } else {
          const duration = await probeDuration(tools.ffprobe, absolute);
          if (!(duration > 0)) {
            const payload = { status: "failed" as const, reason: "无法读取视频时长，不能抽帧评审" };
            return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
          }
          const from = input.start ?? 0;
          const to = Math.min(input.end ?? duration, duration);
          const span = Math.max(0.2, to - from);
          // 帧写到系统临时目录：工作区可能在只读位置（如用户数据目录），不能假设可写。
          const frameDir = join(tmpdir(), `lumo-review-${crypto.randomUUID()}`);
          await mkdir(frameDir, { recursive: true, mode: 0o700 });
          for (const ratio of [0.2, 0.5, 0.8]) {
            const target = join(frameDir, `frame-${ratio}.jpg`);
            // 压到 ≤896px 宽：降低图片 token（1080p 三帧容易触发上游超限/超时）
            const child = Bun.spawn([tools.ffmpeg, "-v", "error", "-y", "-ss", String(from + span * ratio), "-i", absolute, "-frames:v", "1", "-vf", "scale='min(896,iw)':-2", "-q:v", "4", target], { stdout: "ignore", stderr: "pipe" });
            if (await child.exited === 0) {
              const bytes = await Bun.file(target).bytes().catch(() => undefined);
              if (bytes) images.push(bytes);
            }
          }
          await rm(frameDir, { recursive: true, force: true }).catch(() => undefined);
        }
        if (!images.length) {
          const payload = { status: "failed" as const, reason: "抽帧失败，无法评审" };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const checklist = [
          input.focus ? `还原/符合焦点：${input.focus}` : "整体观感是否符合预期风格",
          "画面主体与构图是否清晰",
          "文字/标题是否可读、排版是否稳定",
          "是否有明显瑕疵（噪点、穿帮、错位、颜色脏）",
        ];
        const detailed = await reviewStyleFramesDetailed({
          images, checklist, styleName: input.focus ?? "产物",
          signal: AbortSignal.timeout(40_000),
        }).catch((error): { review?: undefined; errors: ReviewAttemptError[] } => ({ review: undefined, errors: [{ model: "?", provider: "?", message: error instanceof Error ? error.message : String(error) }] }));
        const review = detailed.review;
        if (!review) {
          const first = detailed.errors[0];
          const reason = first
            ? `视觉模型调用失败：${first.provider}/${first.model}${first.status ? ` HTTP ${first.status}` : ""} — ${first.message}`
            : "视觉模型调用失败：没有可用模型（请在 设置 → 模型 配置支持看图的模型）";
          const payload = { status: "failed" as const, reason, errors: detailed.errors, hint: "可稍后重试；若持续失败，请检查该视觉模型的额度/网络/图片大小限制。" };
          return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
        }
        const verdict: Verdict = review.score >= 75 ? "像" : review.score >= 55 ? "勉强" : "不像";
        const suggestions = review.gaps.length
          ? [
              "按问题逐项修正后重新渲染/生成：",
              ...review.gaps.map((gap, index) => `${index + 1}) ${gap}`),
              "优先修最影响识别的那一项，改完再评审一次（最多 2 轮，避免越改越差）。",
            ]
          : ["整体达标；如需更好，可提升细节质感与节奏。"];
        const payload = {
          status: "ok" as const, path: input.path, score: review.score, verdict,
          issues: review.gaps, suggestions, model: review.model, provider: review.provider,
          framesReviewed: images.length,
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      },
    }];
    return tools;
  },
};
