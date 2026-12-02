import type { AssetItem, TimelineClip } from "./timelineTypes";
import { createClip, uid } from "./timelineModel";

export type VideoCodingPlan = {
  schemaVersion: 1;
  source: "lyricMv" | "filmWorkflow";
  versionId: string;
  fps: number;
  width: number;
  height: number;
  durationFrames: number;
  video: { fromFrame: number; toFrame: number; sceneId: string; sceneRevision: string; status: string; asset?: { path: string; sourceInFrame: number } }[];
  subtitles: { fromFrame: number; toFrame: number; sceneId: string; text: string; presentation: "burnedIn" | "separate" }[];
  audio: { fromFrame: number; toFrame: number; path: string; sourceInMs: number }[];
};

export function buildVideoCodingImport(plan: VideoCodingPlan) {
  if (plan.schemaVersion !== 1 || !Number.isSafeInteger(plan.fps) || plan.fps <= 0 || !plan.video.length) {
    throw new Error("视频工程的渲染计划不可用");
  }
  const assets = new Map<string, AssetItem>();
  const makeClip = (item: { fromFrame: number; toFrame: number }, kind: "video" | "audio" | "text", path = "", inPoint = 0) => {
    if (!Number.isSafeInteger(item.fromFrame) || !Number.isSafeInteger(item.toFrame) || item.fromFrame < 0 || item.toFrame <= item.fromFrame || item.toFrame > plan.durationFrames || !Number.isFinite(inPoint) || inPoint < 0) {
      throw new Error("渲染计划中的片段时间无效");
    }
    const duration = (item.toFrame - item.fromFrame) / plan.fps;
    return { ...createClip({ kind, source: path, timelineStart: item.fromFrame / plan.fps, timelineDuration: duration, sourceDuration: inPoint + duration }), inPoint, outPoint: inPoint + duration };
  };
  const register = (clip: TimelineClip, kind: "audio" | "video") => {
    const path = clip.source;
    if (!path || /^[\\/]|^[a-z][a-z0-9+.-]*:/i.test(path) || path.split(/[\\/]/).includes("..")) throw new Error("渲染产物必须在当前项目内");
    const existing = assets.get(path);
    if (existing) existing.duration = Math.max(existing.duration ?? 0, clip.outPoint);
    else assets.set(path, { id: uid("asset"), name: path.split("/").at(-1)!, path, kind, mimeType: kind === "video" ? "video/mp4" : "audio/*", size: 0, duration: clip.outPoint });
  };
  const video = plan.video.map(item => {
    if (item.status !== "ready" || !item.asset) throw new Error("请等所有镜头制作完成后再发送到剪辑台");
    const clip = makeClip(item, "video", item.asset.path, item.asset.sourceInFrame / plan.fps);
    register(clip, "video");
    return { ...clip, detachedAudio: true, videoCodingSource: { workflow: plan.source, versionId: plan.versionId, sceneId: item.sceneId, sceneRevision: item.sceneRevision } };
  });
  const audio = plan.audio.map(item => {
    const clip = makeClip(item, "audio", item.path, item.sourceInMs / 1000);
    register(clip, "audio");
    return clip;
  });
  // 烧录歌词已在镜头画面里，重复导入会叠两遍。
  const subtitles = plan.subtitles.filter(item => item.presentation === "separate").map(item => ({ ...makeClip(item, "text"), text: item.text }));
  for (const clip of [...video, ...audio]) clip.sourceDuration = assets.get(clip.source)!.duration!;
  return { video, audio, subtitles, assets: [...assets.values()] };
}
