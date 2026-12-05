import { mkdir, readFile, stat, writeAtomic } from "@lumo/file";
import { dirname } from "node:path";
import { z } from "zod";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { factCard, filmPlan, scriptLine, shot, source, styleSheet, type WorkflowDocument } from "./model";
import { renderPlanSchema, type RenderPlan } from "./renderPlan";
import { probeAudioFrames } from "./shotPlan";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { workflowReview, type WorkflowReview } from "./review";

const savedVersion = z.strictObject({
  versionId: z.uuid(), kind: z.enum(["sample", "export"]), output: z.string(),
  proposalRevision: z.string(), renderPlan: renderPlanSchema,
  audioBoundsVerified: z.literal(true).optional(),
  plan: filmPlan, style: styleSheet, shots: z.array(shot), script: z.array(scriptLine),
  facts: z.array(factCard).max(30).optional(), sources: z.array(source).max(30).optional(),
});
const versionPath = (id: string) => `filmWorkflow/version-${id}.json`;
// ACT: 审片报告改为与来源无关的通用目录；旧归档仍从 filmWorkflow 下读回。
const reviewPath = (id: string) => `review/review-${id}.json`;
const legacyReviewPath = (id: string) => `filmWorkflow/review-${id}.json`;

export async function saveVersionReview(workspace: string, review: WorkflowReview) {
  const { path } = await resolveWorkspacePath(workspace, reviewPath(z.uuid().parse(review.versionId)), true);
  await mkdir(dirname(path), { recursive: true });
  await writeAtomic(path, JSON.stringify(workflowReview.parse(review), null, 2));
}

export async function readVersionReview(workspace: string, versionId: string) {
  const id = z.uuid().parse(versionId);
  for (const candidate of [reviewPath(id), legacyReviewPath(id)]) {
    const { path } = await resolveWorkspacePath(workspace, candidate);
    const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (text === null) continue;
    const review = workflowReview.parse(JSON.parse(text));
    if (review.versionId !== versionId) throw Object.assign(new Error("审片报告版本不匹配"), { status: 422 });
    return review;
  }
  return null;
}

export async function saveFilmVersion(workspace: string, document: WorkflowDocument, renderPlan: RenderPlan, kind: "sample" | "export", output: string, proposalRevision: string) {
  const shotIds = new Set(renderPlan.video.map(clip => clip.sceneId));
  const shots = document.shots.filter(item => shotIds.has(item.id));
  const lineIds = new Set(shots.flatMap(item => item.lineIds));
  const script = document.script.filter(line => lineIds.has(line.id));
  const factIds = new Set(script.flatMap(line => line.factIds));
  const facts = document.facts.filter(fact => factIds.has(fact.id));
  const sourceIds = new Set(facts.flatMap(fact => fact.numbers.map(number => number.sourceId)));
  if (document.style?.sourceId) sourceIds.add(document.style.sourceId);
  const sources = document.sources.filter(item => sourceIds.has(item.id));
  const version = savedVersion.parse({ versionId: renderPlan.versionId, kind, output, proposalRevision, renderPlan,
    audioBoundsVerified: true, plan: document.plan, style: document.style, shots, script, facts, sources });
  const { path } = await resolveWorkspacePath(workspace, versionPath(version.versionId));
  await writeAtomic(path, JSON.stringify(version, null, 2));
}

export async function readFilmVersion(workspace: string, versionId: string) {
  const { path } = await resolveWorkspacePath(workspace, versionPath(versionId), true);
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!info) throw Object.assign(new Error("科普版本不存在"), { status: 404 });
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Object.assign(new Error("科普版本记录无效"), { status: 422 });
  const version = savedVersion.parse(JSON.parse(await readFile(path, "utf8")));
  if (version.versionId !== versionId || version.renderPlan.versionId !== versionId || version.renderPlan.source !== "filmWorkflow"
    || version.output !== `filmWorkflow/${version.kind}-${versionId}.mp4`) {
    throw Object.assign(new Error("科普版本记录无效"), { status: 422 });
  }
  if (!version.audioBoundsVerified && version.renderPlan.audio.length) {
    const signal = AbortSignal.timeout(30_000);
    const tools = await prepareWorkspaceFfmpeg(signal).catch((error: { code?: string }) => {
      if (error.code !== "FFMPEG_REQUIRED") throw error;
    });
    if (tools) {
      const framesByPath = new Map<string, number | undefined>();
      for (const track of version.renderPlan.audio) {
        if (track.sourceInMs !== 0) continue;
        if (!framesByPath.has(track.path)) {
          const frames = await resolveWorkspacePath(workspace, track.path)
            .then(({ path }) => probeAudioFrames(tools.ffprobe, path, signal))
            .catch(() => undefined);
          framesByPath.set(track.path, frames);
        }
        const frames = framesByPath.get(track.path);
        if (frames !== undefined) track.toFrame = Math.min(track.toFrame, track.fromFrame + frames);
      }
    }
  }
  return version;
}
