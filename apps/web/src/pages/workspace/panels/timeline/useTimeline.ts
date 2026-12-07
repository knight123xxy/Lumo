import { computed, ref, shallowRef } from "vue";
import axios from "axios";
import { createBrowserFfmpeg, type BrowserFfmpegFactory } from "@lumo/ffmpeg/browser";
import { isBrowserAudioAsrSupported, transcribeBrowserAudio } from "@lumo/asr";
import { translate } from "@lumo/i18n/vue";
import { getNodeModelIdentity, useNodeAi } from "@lumo/nodes-scaffold/nodeAi";
import { ElMessageBox } from "element-plus";
import http from "@/lib/http";
import { buildAutomaticFilm, type AutomaticFilmInput } from "./automaticFilm";
import { buildVideoCodingImport, type VideoCodingPlan } from "./videoCodingImport";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import {
  applySpeed,
  clamp,
  computeDuration,
  createClip,
  createEmptyProject,
  createTrack,
  moveClip,
  parseSrt,
  setSourceRange,
  splitClip,
  timelineProjectFile,
  uid,
} from "./timelineModel";
import { extractAudio, probeMedia } from "./timelineMedia";
import { applySilenceEdit, type SilenceEditMode } from "./timelineSilence";
import { splitSubtitleText } from "./timelineSubtitles";
import type { AssetItem, ClipFilter, ClipCrop, FilmImportDraft, ProjectStyle, TimelineClip, TimelineProject, TrackType } from "./timelineTypes";

type Selection = { trackId: string; clipId: string };

function clipVolumePatch(volume: number) {
  return { volume: clamp(volume, 0, 2) };
}

function snapshot<T>(data: T): T {
  return JSON.parse(JSON.stringify(data)) as T;
}

// 剪贴板跨工作区保留，符合「复制 → 切项目 → 粘贴」的常规预期。
let clipboardClip: TimelineClip | undefined;

export function useTimeline(directory: string) {
  const files = useWorkspaceFiles(directory);
  const ai = useNodeAi();
  const project = ref<TimelineProject>(createEmptyProject());
  const loaded = ref(false);
  const ready = ref(false);
  const selection = ref<Selection | null>(null);
  const playhead = ref(0);
  const snapEnabled = ref(true);
  const playing = ref(false);
  const busy = ref(false);
  const error = ref("");
  const past = shallowRef<TimelineProject[]>([]);
  const future = shallowRef<TimelineProject[]>([]);
  const ffmpeg = shallowRef<BrowserFfmpegFactory>();
  const lifetime = new AbortController();
  let timelineReadError = "";

  const tracks = computed(() => project.value.tracks);
  const assets = computed(() => project.value.assets);
  const duration = computed(() => computeDuration(project.value));
  const canUndo = computed(() => past.value.length > 0);
  const canRedo = computed(() => future.value.length > 0);
  const selectedClip = computed(() => {
    if (!selection.value) return undefined;
    return findInTracks(selection.value.clipId)?.clip;
  });

  function findInTracks(clipId: string) {
    for (const track of project.value.tracks) {
      const clip = track.clips.find(item => item.id === clipId);
      if (clip) return { trackId: track.id, clip };
    }
    return undefined;
  }

  // ACT: 历史步骤只存在本次会话，重开项目不保留；标签用于剪辑台的撤销历史面板。
  type HistoryStep = { id: string; label: string; at: number; project: TimelineProject };
  const history = shallowRef<HistoryStep[]>([]);
  function commit(label = "编辑时间线") {
    // 与上一步快照相同说明这次操作没有实际改动，不记空步骤。
    const last = history.value.at(-1);
    if (last && JSON.stringify(last.project) === JSON.stringify(project.value)) return;
    const step = { id: uid("step"), label, at: Date.now(), project: snapshot(project.value) };
    past.value = [...past.value, step.project];
    history.value = [...history.value, step].slice(-100);
    if (past.value.length > 100) past.value = past.value.slice(-100);
    future.value = [];
  }
  // 回退到某一步之前：step 代表该步执行前的快照，取它即可回到该步尚未发生时的工程状态。
  function jumpToHistory(stepId: string) {
    const index = history.value.findIndex(step => step.id === stepId);
    if (index < 0) return;
    const target = history.value[index]!.project;
    future.value = [snapshot(project.value), ...past.value.slice(index).reverse()];
    past.value = past.value.slice(0, index);
    project.value = snapshot(target);
    history.value = history.value.slice(0, index);
    selection.value = null;
  }
  function clearHistory() {
    past.value = [];
    future.value = [];
    history.value = [];
  }

  async function getFfmpeg() {
    if (ffmpeg.value) return ffmpeg.value;
    const created = await createBrowserFfmpeg(directory, lifetime.signal);
    ffmpeg.value = created;
    return created;
  }

  async function load(strict = false) {
    try {
      const data = await files.readJson<TimelineProject>(timelineProjectFile, lifetime.signal);
      if (data && Array.isArray(data.tracks)) project.value = normalizeProject(data);
      else throw new Error(translate("剪辑工程格式不正确"));
    } catch (failure) {
      // 只有工程文件不存在时才允许从空时间线开始。
      if (!axios.isAxiosError(failure) || failure.response?.status !== 404) {
        if (strict) throw failure;
        timelineReadError = failure instanceof Error ? failure.message : translate("读取剪辑工程失败");
        error.value = timelineReadError;
      }
    }
    loaded.value = true;
    ready.value = true;
  }

  let pendingSave = Promise.resolve();
  function queueSave(save: () => Promise<void>) {
    const result = pendingSave.then(save);
    // 失败返回给本次调用方，后续保存仍可执行。
    pendingSave = result.catch(() => {});
    return result;
  }

  async function flushSave() {
    if (!loaded.value) return;
    if (timelineReadError) throw new Error(timelineReadError);
    // 等前一个写入发布工程状态后再读取快照，避免保存旧时间线。
    await queueSave(() => files.writeJson(timelineProjectFile, project.value));
  }

  function saveTimelineChange(change: TimelineProject | (() => TimelineProject), beforeWrite = () => lifetime.signal.throwIfAborted(), label = "修改时间线") {
    return queueSave(async () => {
      beforeWrite();
      const next = typeof change === "function" ? change() : change;
      await files.writeJson(timelineProjectFile, next);
      commit(label);
      project.value = next;
    });
  }

  async function appendVideoCodingPlan(plan: VideoCodingPlan, signal?: AbortSignal) {
    if (!ready.value || busy.value) throw new Error(translate("剪辑工程正在处理，请稍后重试"));
    if (timelineReadError) throw new Error(timelineReadError);
    const draft = buildVideoCodingImport(plan);
    busy.value = true;
    let start = 0;
    try {
      await saveTimelineChange(() => {
        const next = snapshot(project.value);
        start = computeDuration(next);
        if (!start) Object.assign(next, { width: plan.width, height: plan.height, fps: plan.fps });
        else if (next.fps !== plan.fps || Math.abs(start * next.fps - Math.round(start * next.fps)) > 1e-6) {
          throw new Error(translate("请使用相同帧率且结束位置对齐帧边界的时间线导入场景"));
        }
        for (const [type, clips] of [["video", draft.video], ["audio", draft.audio], ["subtitle", draft.subtitles]] as const) {
          if (!clips.length) continue;
          let track = next.tracks.find(item => item.type === type && !item.hidden && !item.muted);
          if (!track) { track = createTrack(type); next.tracks.push(track); }
          track.clips.push(...clips.map(clip => ({ ...clip, timelineStart: clip.timelineStart + start })));
        }
        next.assets.push(...draft.assets.filter(asset => !next.assets.some(item => item.path === asset.path)));
        return next;
      }, () => {
        lifetime.signal.throwIfAborted();
        signal?.throwIfAborted();
      }, "导入分轨场景");
      playing.value = false;
      selection.value = null;
      playhead.value = start;
    } finally { busy.value = false; }
  }

  async function replaceVideoCodingScene(clipId: string, expected: NonNullable<TimelineClip["videoCodingSource"]>, plan: VideoCodingPlan) {
    if (!ready.value || busy.value) throw new Error(translate("剪辑工程正在处理，请稍后重试"));
    if (timelineReadError) throw new Error(timelineReadError);
    if (plan.source !== expected.workflow) throw new Error(translate("场景来源不匹配"));
    busy.value = true;
    try {
      const url = expected.workflow === "lyricMv" ? "/api/lyricMv/getVersion" : "/api/filmWorkflow/getVersion";
      const previous = await http<{ renderPlan?: VideoCodingPlan }>({
        method: "POST", url, data: { directory, versionId: expected.versionId }, signal: lifetime.signal,
      });
      const original = previous.renderPlan?.video.find(scene => scene.sceneId === expected.sceneId && scene.sceneRevision === expected.sceneRevision);
      const replacement = plan.video.find(scene => scene.sceneId === expected.sceneId);
      if (!original?.asset || !replacement?.asset || previous.renderPlan?.fps !== plan.fps
        || previous.renderPlan.source !== expected.workflow || previous.renderPlan.versionId !== expected.versionId) {
        throw new Error(translate("无法匹配原场景和新版场景"));
      }
      const originalAsset = original.asset;
      const draft = buildVideoCodingImport({ ...plan, video: [replacement], audio: [], subtitles: [] });
      const rendered = draft.video[0]!;
      await saveTimelineChange(() => {
        const next = snapshot(project.value);
        const clip = next.tracks.flatMap(track => track.clips).find(item => item.id === clipId);
        const source = clip?.videoCodingSource;
        if (!clip || !source || source.workflow !== expected.workflow || source.versionId !== expected.versionId || source.sceneId !== expected.sceneId || source.sceneRevision !== expected.sceneRevision || clip.source !== originalAsset.path) {
          throw new Error(translate("时间线片段已变更，请重新打开原场景"));
        }
        const originalStart = originalAsset.sourceInFrame / plan.fps;
        const inOffset = clip.inPoint - originalStart;
        const outOffset = clip.outPoint - originalStart;
        if (inOffset < -1e-6 || outOffset <= inOffset || outOffset > rendered.timelineDuration + 1e-6) {
          throw new Error(translate("新版场景无法容纳当前裁切，已保留原片段"));
        }
        Object.assign(clip, {
          source: rendered.source, sourceDuration: rendered.sourceDuration,
          inPoint: rendered.inPoint + Math.max(0, inOffset), outPoint: Math.min(rendered.outPoint, rendered.inPoint + outOffset),
          videoCodingSource: rendered.videoCodingSource,
        });
        for (const asset of draft.assets) {
          const existing = next.assets.find(item => item.path === asset.path);
          if (existing) existing.duration = Math.max(existing.duration ?? 0, asset.duration ?? 0);
          else next.assets.push(asset);
        }
        return next;
      }, undefined, "替换场景版本");
    } finally { busy.value = false; }
  }

  async function appendCanvasVideo(video: { path: string; name: string; mimeType: string }) {
    if (!ready.value || busy.value) throw new Error(translate("剪辑工程正在处理，请稍后重试"));
    if (timelineReadError) throw new Error(timelineReadError);
    busy.value = true;
    try {
      const media = await probeMedia(await getFfmpeg(), video.path, lifetime.signal);
      const stream = media.streams.find(item => item.codec_type === "video" && !item.disposition?.attached_pic);
      const seconds = Number(media.format.duration ?? stream?.duration);
      if (!stream || !Number.isFinite(seconds) || seconds <= 0) throw new Error(translate("无法读取画布视频的时长"));
      for (const folder of ["assets", "assets/timeline"]) {
        await files.mkdir(folder).catch(error => {
          if (!axios.isAxiosError(error) || error.response?.data?.data?.code !== "EEXIST") throw error;
        });
      }
      const suffix = video.path.match(/\.[a-z\d]{1,8}$/i)?.[0] ?? ".mp4";
      const path = `assets/timeline/${uid("asset")}${suffix}`;
      lifetime.signal.throwIfAborted();
      // 剪辑保留独立副本，画布替换或删除节点输出时，已剪片段仍然可用。
      await files.copy(video.path, path);
      lifetime.signal.throwIfAborted();
      const next = snapshot(project.value);
      const start = computeDuration(next);
      // 仅空时间线跟随首段视频的画幅，已有剪辑保留原工程尺寸。
      if (!next.tracks.some(track => track.clips.length) && stream.width && stream.height) {
        next.width = stream.width;
        next.height = stream.height;
      }
      let track = next.tracks.find(item => item.type === "video" && !item.hidden);
      if (!track) {
        track = createTrack("video");
        next.tracks.push(track);
      }
      const clip = createClip({ kind: "video", source: path, sourceDuration: seconds, timelineStart: start, timelineDuration: seconds });
      track.clips.push(clip);
      next.assets.push({ id: uid("asset"), path, name: video.name, mimeType: video.mimeType, kind: "video", size: Number(media.format.size) || 0,
        duration: seconds, width: stream.width, height: stream.height });
      await saveTimelineChange(next);
      selection.value = { trackId: track.id, clipId: clip.id };
      playing.value = false;
      playhead.value = start;
    } finally {
      busy.value = false;
    }
  }

  async function createAutomaticFilm(input: AutomaticFilmInput, signal: AbortSignal, progress: (stage: string) => void, onSaving?: () => void) {
    if (!ready.value || busy.value) throw new Error(translate("剪辑工程正在处理，请稍后重试"));
    if (timelineReadError) throw new Error(timelineReadError);
    busy.value = true;
    const combined = AbortSignal.any([signal, lifetime.signal]);
    try {
      const unavailable = project.value.tracks.find(track => ["video", "audio", "subtitle"].includes(track.type) && (track.hidden || track.type === "audio" && track.muted));
      if (unavailable) throw new Error(translate("请先显示视频和字幕轨，并取消音频轨静音"));
      const draft = await buildAutomaticFilm(input, directory, ai, await getFfmpeg(), combined, progress);
      combined.throwIfAborted();
      let start = 0;
      await saveTimelineChange(() => {
        const next = snapshot(project.value);
        start = computeDuration(next);
        for (const [type, clips] of [["video", draft.video], ["audio", draft.audio], ["subtitle", draft.subtitles]] as const) {
          let track = next.tracks.find(item => item.type === type);
          if (track && (track.hidden || (type === "audio" && track.muted))) {
            throw new Error(translate("请先显示视频和字幕轨，并取消音频轨静音"));
          }
          if (!track) {
            track = createTrack(type);
            next.tracks.push(track);
          }
          track.clips.push(...clips.map(clip => ({ ...clip, timelineStart: clip.timelineStart + start })));
        }
        next.assets.push(...draft.assets);
        if (draft.style) next.style = draft.style;
        const { video, audio, subtitles } = draft;
        (next.pendingFilmImports ??= []).push({ id: crypto.randomUUID(), video, audio, subtitles });
        return next;
      }, () => {
        combined.throwIfAborted();
        onSaving?.();
      });
      playing.value = false;
      selection.value = null;
      playhead.value = start;
      return draft;
    } finally {
      busy.value = false;
    }
  }

  async function createFilmFromConversation(topic: string, videoPaths: string[], signal: AbortSignal) {
    signal.throwIfAborted();
    if (videoPaths.some(path => /^(?:[\\/]|[a-z]:)/i.test(path) || path.split(/[\\/]/).some(part => part === ".."))) {
      throw new Error(translate("请使用当前项目内的视频路径"));
    }
    const [writers, models] = await Promise.all([ai.getModels(signal, true), ai.getMediaModels(signal, true)]);
    const writer = writers[0];
    const narrator = models.find(model => model.type === "audio");
    if (!writer || !narrator) throw new Error(translate("请先在模型设置中配置文案和配音模型"));
    const writerModel = getNodeModelIdentity(writer);
    const narratorModel = getNodeModelIdentity(narrator);
    const details = [topic, ...videoPaths, `${writerModel.modelId} / ${narratorModel.modelId}`, translate("旁白和分镜共用 1 次文案请求，分镜通过检查后按句配音 3–6 次")];
    if (writerModel.providerId === "multiTenant" && narratorModel.providerId === "multiTenant") {
      const totals = await http<{ currency: string; amount: string }[]>({ method: "POST", url: "/api/ai/filmPrice", signal,
        data: { writerId: writerModel.modelId, narratorId: narratorModel.modelId } });
      details.push(`${translate("整单保守预估")} · ${totals.map(({ currency, amount }) => `${amount} ${currency}`).join(" + ")}`);
    } else {
      const quote = await ai.getMediaPrice({ ...narratorModel, mediaType: "audio", directory, outputDirectory: "assets/timeline", prompt: "" },
        AbortSignal.any([signal, AbortSignal.timeout(8000)])).catch(() => null);
      details.push(`${translate("配音报价")} · ${quote?.price ?? translate("供应商未提供报价")}`, translate("整单金额未知，以供应商账单为准"));
    }
    signal.throwIfAborted();
    const confirmed = await ElMessageBox.confirm(details.join("\n"), translate("确认生成用量与报价")).then(() => true, () => false);
    if (!confirmed) throw new Error(translate("已取消生成"));
    signal.throwIfAborted();
    const sources = videoPaths.map(path => assets.value.find(asset => asset.kind === "video" && asset.path === path) ?? {
      id: path, name: path.split("/").pop() || path, path, kind: "video" as const, mimeType: "video/mp4", size: 0,
    });
    const draft = await createAutomaticFilm({ topic, assets: sources, writer, narrator, style: project.value.style }, signal, () => {});
    return draft;
  }

  async function acknowledgeFilmImport(id: string) {
    await queueSave(async () => {
      const removeImport = (snapshot: TimelineProject) => {
        if (snapshot.pendingFilmImports) snapshot.pendingFilmImports = snapshot.pendingFilmImports.filter(draft => draft.id !== id);
      };
      const next = { ...project.value };
      removeImport(next);
      await files.writeJson(timelineProjectFile, next);
      // 撤销可能已把草稿移入重做记录。导入成功后，当前状态和历史快照都要清理。
      removeImport(project.value);
      past.value.forEach(removeImport);
      future.value.forEach(removeImport);
    });
  }

  // ---------- 素材库 ----------

  function classifyFile(file: File): AssetItem["kind"] {
    const mimeType = file.type || "";
    const name = file.name.toLowerCase();
    if (mimeType.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/.test(name)) return "video";
    if (mimeType.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/.test(name)) return "audio";
    if (mimeType.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp)$/.test(name)) return "image";
    if (/\.srt$/.test(name)) return "srt";
    throw new Error(translate("暂不支持这种文件格式"));
  }

  async function importFile(file: File): Promise<AssetItem> {
    const kind = classifyFile(file);
    const suffix = file.name.split(".").at(-1)?.toLowerCase() || "bin";
    const path = `assets/timeline/${uid("asset")}.${suffix}`;
    await files.mkdir("assets").catch(() => {});
    await files.mkdir("assets/timeline").catch(() => {});
    await files.write(path, file, true);
    const asset: AssetItem = { id: uid("asset"), name: file.name, path, kind, mimeType: file.type || "application/octet-stream", size: file.size };
    if (kind === "video" || kind === "audio") {
      try {
        const media = await probeMedia(await getFfmpeg(), path, lifetime.signal);
        const video = media.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
        asset.duration = Number(media.format.duration ?? video?.duration ?? 0);
        asset.width = video?.width;
        asset.height = video?.height;
      } catch {
        // 探测失败不阻塞导入，仅缺元数据。
      }
    } else if (kind === "image") {
      const size = await readImageSize(path);
      asset.width = size.width;
      asset.height = size.height;
    } else if (kind === "srt") {
      const text = await files.readText(path);
      asset.subtitles = parseSrt(text);
    }
    return asset;
  }

  async function importFiles(fileList: File[], allowedKinds?: readonly AssetItem["kind"][]) {
    if (allowedKinds && fileList.some(file => !allowedKinds.includes(classifyFile(file)))) {
      throw new Error(translate("暂不支持这种文件格式"));
    }
    const added: AssetItem[] = [];
    busy.value = true;
    try {
      for (const file of fileList) {
        const asset = await importFile(file);
        project.value.assets.push(asset);
        added.push(asset);
        await flushSave();
      }
    } finally {
      busy.value = false;
    }
    return added;
  }

  async function registerGeneratedAsset(result: { mediaType: "image" | "video"; path: string; mimeType: string }) {
    if (!ready.value || busy.value) throw new Error(translate("剪辑工程正在处理，请稍后重试"));
    const existing = project.value.assets.find(asset => asset.path === result.path);
    if (existing) return existing;
    const asset: AssetItem = { id: uid("asset"), path: result.path, name: result.path.split("/").at(-1)!, kind: result.mediaType, mimeType: result.mimeType, size: 0 };
    if (result.mediaType === "video") {
      const info = await probeMedia(await getFfmpeg(), result.path, lifetime.signal);
      const video = info.streams.find(stream => stream.codec_type === "video");
      asset.duration = Number(info.format.duration ?? video?.duration);
      if (!Number.isFinite(asset.duration) || asset.duration <= 0) throw new Error(translate("无法读取视频时长"));
      Object.assign(asset, { width: video?.width, height: video?.height, size: Number(info.format.size) || 0 });
    } else {
      Object.assign(asset, await readImageSize(result.path));
    }
    await saveTimelineChange(() => {
      const next = snapshot(project.value);
      if (!next.assets.some(item => item.path === result.path)) next.assets.push(asset);
      return next;
    }, () => lifetime.signal.throwIfAborted(), "导入生成素材");
    return project.value.assets.find(item => item.path === result.path)!;
  }

  function readImageSize(path: string) {
    return files.acquireUrl(path, "image/png").url.then(url => new Promise<{ width: number; height: number }>(resolve => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => resolve({ width: 0, height: 0 });
      image.src = url;
    })).catch(() => ({ width: 0, height: 0 }));
  }

  // ---------- 片段操作 ----------

  function ensureTrack(type: TrackType) {
    let track = project.value.tracks.find(item => item.type === type);
    if (!track) {
      track = createTrack(type);
      project.value.tracks.push(track);
    }
    return track;
  }

  function addClip(asset: AssetItem, trackType: TrackType, timelineStart = playhead.value) {
    commit("添加片段");
    if (asset.kind === "srt") {
      const track = ensureTrack("subtitle");
      for (const item of asset.subtitles ?? []) {
        track.clips.push(createClip({ kind: "text", timelineStart: timelineStart + item.start, timelineDuration: item.end - item.start, text: item.text }));
      }
      return;
    }
    const targetType = trackType === "video" ? "video" : trackType;
    const track = ensureTrack(targetType);
    const kind = asset.kind === "audio" ? "audio" : (asset.kind === "image" ? "image" : "video");
    const sourceDuration = asset.duration ?? (kind === "image" ? 3 : 1);
    // ACT: 同一个素材在同一位置重复落轨通常是拖放/导入被触发两次，会让播放器同时解两路视频而卡顿；
    // 完全相同的片段直接复用已有的一条，只切换选中。
    const duplicate = track.clips.find(item => item.source === asset.path
      && Math.abs(item.timelineStart - timelineStart) < 0.001
      && Math.abs(item.timelineDuration - sourceDuration) < 0.001);
    if (duplicate) {
      selection.value = { trackId: track.id, clipId: duplicate.id };
      return;
    }
    const clip = createClip({ kind, source: asset.path, sourceDuration, timelineStart, timelineDuration: sourceDuration });
    if (asset.sourceInfo) clip.sourceInfo = snapshot(asset.sourceInfo);
    track.clips.push(clip);
    if (!project.value.assets.some(item => item.path === asset.path)) project.value.assets.push(asset);
    selection.value = { trackId: track.id, clipId: clip.id };
  }

  async function addLowerThird(effectId: string, kicker: string, name: string) {
    if (!ready.value || busy.value) return;
    if (timelineReadError) throw new Error(timelineReadError);
    const start = playhead.value;
    busy.value = true;
    try {
      const result = await http<{ output: string; seconds: number }>({ method: "POST", url: "/api/effect/render", timeout: 360000,
        signal: lifetime.signal, data: { directory, effectId, kicker, name } });
      lifetime.signal.throwIfAborted();
      const next = snapshot(project.value);
      let track = next.tracks.find(item => item.type === "effect" && !item.hidden);
      if (!track) {
        track = createTrack("effect");
        next.tracks.unshift(track);
      }
      const clip = createClip({ kind: "effect", source: result.output, timelineStart: start, timelineDuration: result.seconds, sourceDuration: result.seconds, text: name });
      track.clips.push(clip);
      await saveTimelineChange(next);
      playing.value = false;
      playhead.value = start;
      selection.value = { trackId: track.id, clipId: clip.id };
    } finally { busy.value = false; }
  }

  function addTextClip(trackType: TrackType, timelineStart = playhead.value) {
    commit("移动片段");
    const track = ensureTrack(trackType);
    const clip = createClip({ kind: "text", timelineStart, timelineDuration: 3, text: "文字" });
    track.clips.push(clip);
    selection.value = { trackId: track.id, clipId: clip.id };
  }

  function removeClip(clipId: string) {
    const found = findInTracks(clipId);
    if (!found) return;
    commit("删除片段");
    const removeAt = (trackId: string, id: string) => {
      const track = project.value.tracks.find(item => item.id === trackId);
      if (track) track.clips = track.clips.filter(item => item.id !== id);
    };
    // 音画联动：链接的另一段一起删除，避免留下孤立的音轨。
    const partner = linkedClipOf(clipId);
    if (partner) removeAt(partner.trackId, partner.clip.id);
    removeAt(found.trackId, clipId);
    if (selection.value?.clipId === clipId) selection.value = null;
  }

  function removeSelected() {
    if (selection.value) removeClip(selection.value.clipId);
  }

  /** 返回是否真的切开了：播放头不在片段内部时调用方需要提示，而不是静默失败。 */
  function splitSelected() {
    const clip = selectedClip.value;
    if (!clip) return { ok: false as const, reason: "noClip" as const };
    const at = playhead.value;
    if (at <= clip.timelineStart || at >= clip.timelineStart + clip.timelineDuration) return { ok: false as const, reason: "playheadOutside" as const };
    commit("分割片段");
    const [left, right] = splitClip(clip, at);
    const track = project.value.tracks.find(item => item.id === selection.value!.trackId)!;
    const index = track.clips.findIndex(item => item.id === clip.id);
    track.clips.splice(index, 1, left, right);
    selection.value = { trackId: track.id, clipId: right.id };
    return { ok: true as const };
  }

  function copySelected() {
    if (selectedClip.value) clipboardClip = snapshot(selectedClip.value);
  }

  function pasteSelected() {
    if (!clipboardClip) return;
    commit("删除片段");
    const track = ensureTrack(trackTypeForClip(clipboardClip.kind));
    const clip = { ...structuredClone(clipboardClip), id: uid("clip"), timelineStart: playhead.value };
    track.clips.push(clip);
    selection.value = { trackId: track.id, clipId: clip.id };
  }

  function applyToClip(clipId: string, patch: Partial<TimelineClip>) {
    const found = findInTracks(clipId);
    if (!found) return;
    const track = project.value.tracks.find(item => item.id === found.trackId)!;
    const index = track.clips.findIndex(item => item.id === clipId);
    if (index >= 0) track.clips[index] = { ...track.clips[index]!, ...patch };
  }

  function setSpeed(clipId: string, speed: number) {
    const clip = findInTracks(clipId)?.clip;
    if (!clip) return;
    commit("修改变速");
    applyToClip(clipId, applySpeed(clip, speed));
  }

  function setVolume(clipId: string, volume: number) {
    commit("修改音量");
    applyToClip(clipId, clipVolumePatch(volume));
  }

  function setFade(clipId: string, fadeIn: number, fadeOut: number) {
    commit("修改淡入淡出");
    applyToClip(clipId, { fadeIn: Math.max(0, fadeIn), fadeOut: Math.max(0, fadeOut) });
  }

  function setFilter(clipId: string, filter: ClipFilter) {
    commit("修改滤镜");
    applyToClip(clipId, { filter });
  }

  function setCrop(clipId: string, crop: ClipCrop) {
    commit("修改裁切");
    applyToClip(clipId, { crop });
  }

  function setText(clipId: string, text: string) {
    commit("修改文字");
    applyToClip(clipId, { text });
  }

  function setStyle(style: ProjectStyle | undefined) {
    commit("替换片段素材");
    project.value.style = style;
  }

  function setClipRange(clipId: string, inPoint: number, outPoint: number) {
    const clip = findInTracks(clipId)?.clip;
    if (!clip) return;
    commit("修改项目风格");
    applyToClip(clipId, setSourceRange(clip, inPoint, outPoint));
  }

  async function saveAgentClipEdit(clipId: string, expected: TimelineClip, edit: { volume: number } | { start: number; end: number }, checkContext: () => void) {
    const beforeWrite = () => {
      lifetime.signal.throwIfAborted();
      checkContext();
      if (timelineReadError) throw new Error(timelineReadError);
      if (findInTracks(clipId)?.clip !== expected) throw new Error("剪辑片段已变化，请重新读取时间线");
    };
    const updated = "volume" in edit ? { ...expected, ...clipVolumePatch(edit.volume) }
      : setSourceRange(expected, edit.start, edit.end);
    await saveTimelineChange(() => ({
      ...project.value,
      tracks: project.value.tracks.map(track => ({ ...track, clips: track.clips.map(clip => clip.id === clipId ? updated : clip) })),
    }), beforeWrite, "volume" in edit ? "调整音量" : "裁切片段");
    return updated;
  }

  function moveClipTo(clipId: string, timelineStart: number, trackId?: string) {
    const found = findInTracks(clipId);
    if (!found) return;
    commit("移动片段");
    // 音画联动：链接的另一段跟随同样的位移。
    const partner = linkedClipOf(clipId);
    const delta = timelineStart - found.clip.timelineStart;
    if (partner) applyToClip(partner.clip.id, moveClip(partner.clip, Math.max(0, partner.clip.timelineStart + delta)));
    const next = moveClip(found.clip, timelineStart);
    if (trackId && trackId !== found.trackId) {
      const from = project.value.tracks.find(item => item.id === found.trackId)!;
      const to = project.value.tracks.find(item => item.id === trackId)!;
      from.clips = from.clips.filter(item => item.id !== clipId);
      to.clips.push(next);
    } else {
      applyToClip(clipId, next);
    }
  }

  // 分离音频：在音频轨生成同源片段并互相链接，之后移动/修剪/删除保持同步。
  function detachAudio(clipId: string) {
    const found = findInTracks(clipId);
    if (!found || found.clip.kind !== "video" || found.clip.detachedAudio) return;
    const video = found.clip;
    const audioTrack = ensureTrack("audio");
    const audioId = uid("clip");
    commit("分离音频");
    applyToClip(clipId, { ...video, detachedAudio: true, linkedId: audioId });
    audioTrack.clips.push({
      ...createClip({ kind: "audio", source: video.source, sourceDuration: video.sourceDuration,
        timelineStart: video.timelineStart, timelineDuration: video.timelineDuration, speed: video.speed }),
      id: audioId,
      inPoint: video.inPoint,
      outPoint: video.outPoint,
      volume: video.volume,
      fadeIn: video.fadeIn,
      fadeOut: video.fadeOut,
      text: video.text,
      linkedId: clipId,
    });
  }

  // 联动片段：返回与传入片段互相链接的另一段。
  function linkedClipOf(clipId: string) {
    const clip = findInTracks(clipId)?.clip;
    return clip?.linkedId ? findInTracks(clip.linkedId) : undefined;
  }

  // 画中画：位置与缩放，仅对画面类片段有意义。
  function setTransform(clipId: string, transform: { x: number; y: number; scale: number }) {
    const found = findInTracks(clipId);
    if (!found || (found.clip.kind !== "video" && found.clip.kind !== "image")) return;
    commit("调整画面位置");
    const next = {
      x: Math.min(1, Math.max(0, Math.round(transform.x * 1000) / 1000)),
      y: Math.min(1, Math.max(0, Math.round(transform.y * 1000) / 1000)),
      scale: Math.min(1, Math.max(0.1, Math.round(transform.scale * 100) / 100)),
    };
    applyToClip(clipId, { ...found.clip, transform: next });
  }

  // 画幅与帧率属于工程级设置，改了之后预览、导出和时码一起跟随。
  async function setCanvasSize(width: number, height: number) {
    if (!ready.value || busy.value) return;
    if (width === project.value.width && height === project.value.height) return;
    await saveTimelineChange(() => ({ ...snapshot(project.value), width, height }), () => lifetime.signal.throwIfAborted(), "修改画幅");
  }

  async function setFps(fps: number) {
    if (!ready.value || busy.value) return;
    if (fps === project.value.fps) return;
    await saveTimelineChange(() => ({ ...snapshot(project.value), fps }), () => lifetime.signal.throwIfAborted(), "修改帧率");
  }

  // 转场：duration 为叠化时长，0 表示取消。仅视频片段、且紧邻前一片段时有意义。
  function setTransition(clipId: string, duration: number) {
    const found = findInTracks(clipId);
    if (!found || found.clip.kind !== "video") return;
    commit("设置转场");
    const seconds = Math.max(0, Math.min(2, Math.round(duration * 10) / 10));
    applyToClip(clipId, { ...found.clip, transitionIn: seconds > 0 ? { type: "dissolve", duration: seconds } : undefined });
  }

  function trimClip(clipId: string, timelineStart: number, timelineEnd: number) {
    const clip = findInTracks(clipId)?.clip;
    if (!clip) return;
    const start = clamp(timelineStart, 0, clip.timelineStart + clip.timelineDuration);
    const end = clamp(timelineEnd, start, clip.timelineStart + clip.timelineDuration);
    const offsetStart = start - clip.timelineStart;
    const offsetEnd = end - clip.timelineStart;
    commit("修剪片段");
    const trimmed = {
      ...clip,
      timelineStart: start,
      timelineDuration: offsetEnd - offsetStart,
      inPoint: clip.inPoint + offsetStart * clip.speed,
      outPoint: clip.inPoint + offsetEnd * clip.speed,
    };
    applyToClip(clipId, trimmed);
    // 音画联动：链接的另一段按同一入出点同步修剪。
    const partner = linkedClipOf(clipId);
    if (partner) applyToClip(partner.clip.id, { ...partner.clip, timelineStart: trimmed.timelineStart, timelineDuration: trimmed.timelineDuration, inPoint: trimmed.inPoint, outPoint: trimmed.outPoint });
  }

  // ---------- 轨道 ----------

  function toggleTrackHidden(trackId: string) {
    commit("删除片段");
    const track = project.value.tracks.find(item => item.id === trackId);
    if (track) track.hidden = !track.hidden;
  }

  async function setSubtitleTracksHidden(hidden: boolean) {
    await saveTimelineChange(() => {
      const next = snapshot(project.value);
      for (const track of next.tracks) {
        if (track.type === "subtitle") track.hidden = hidden;
      }
      return next;
    }, undefined, "切换字幕显示");
  }

  function toggleTrackMuted(trackId: string) {
    commit("添加轨道");
    const track = project.value.tracks.find(item => item.id === trackId);
    if (track) track.muted = !track.muted;
  }

  function addTrack(type: TrackType) {
    commit("删除轨道");
    project.value.tracks.push(createTrack(type));
  }

  function removeTrack(trackId: string) {
    const index = project.value.tracks.findIndex(item => item.id === trackId);
    if (index < 0) return;
    commit("删除片段");
    project.value.tracks.splice(index, 1);
    if (selection.value?.trackId === trackId) selection.value = null;
  }

  // ---------- 撤销 / 重做 ----------

  function undo() {
    const previous = past.value.at(-1);
    if (!previous) return;
    future.value = [snapshot(project.value), ...future.value];
    project.value = previous;
    past.value = past.value.slice(0, -1);
    history.value = history.value.slice(0, -1);
    selection.value = null;
  }

  function redo() {
    const next = future.value[0];
    if (!next) return;
    const step = { id: uid("step"), label: "重做", at: Date.now(), project: snapshot(project.value) };
    past.value = [...past.value, step.project];
    history.value = [...history.value, step];
    project.value = next;
    future.value = future.value.slice(1);
    selection.value = null;
  }

  // ---------- 字幕 ASR ----------

  async function generateSubtitles(clipId: string, signal = lifetime.signal, check = () => signal.throwIfAborted()) {
    check();
    if (!ready.value || busy.value || timelineReadError) throw new Error(timelineReadError || translate("剪辑工程正在处理，请稍后重试"));
    const found = findInTracks(clipId);
    if (!found) throw new Error(translate("未找到片段"));
    if (!isBrowserAudioAsrSupported()) throw new Error(translate("当前浏览器暂不支持音频识别，可以换用 Chrome 再试"));
    const clip = found.clip;
    if (clip.kind === "text") throw new Error(translate("文字片段不需要识别字幕"));
    busy.value = true;
    try {
      for (const folder of ["assets", "assets/timeline"]) {
        await files.mkdir(folder).catch(error => {
          if (!axios.isAxiosError(error) || error.response?.data?.data?.code !== "EEXIST") throw error;
        });
      }
      const audioPath = `assets/timeline/${uid("speech")}.mp3`;
      await extractAudio(await getFfmpeg(), clip.source, audioPath, signal, clip);
      const handle = files.acquireUrl(audioPath, "audio/mpeg");
      try {
        const text = (await transcribeBrowserAudio(await handle.url, { lang: "zh-CN", signal })).trim();
        if (!text) throw new Error(translate("没有识别到清晰的人声"));
        // ACT: 按句或短语切成独立字幕条，各自有起止时间，可逐条选中修改。
        const subtitles = splitSubtitleText(text, clip.timelineDuration, clip.timelineStart)
          .map(segment => createClip({ kind: "text", timelineStart: segment.start, timelineDuration: segment.end - segment.start, text: segment.text }));
        if (!subtitles.length) throw new Error(translate("没有识别到清晰的人声"));
        await saveTimelineChange(() => {
          if (findInTracks(clipId)?.clip !== clip) throw new Error("口播片段已改变，请重新读取时间线");
          const next = snapshot(project.value);
          let track = next.tracks.find(track => track.type === "subtitle");
          if (!track) { track = createTrack("subtitle"); next.tracks.push(track); }
          track.clips.push(...subtitles);
          return next;
        }, check, "识别字幕");
        const inserted = findInTracks(subtitles[0]!.id);
        if (inserted) selection.value = { trackId: inserted.trackId, clipId: subtitles[0]!.id };
        return { subtitleCount: subtitles.length, firstSubtitleId: subtitles[0]!.id, timelineStart: subtitles[0]!.timelineStart,
          duration: subtitles.reduce((sum, item) => sum + item.timelineDuration, 0) };
      } finally {
        handle.release();
      }
    } finally {
      busy.value = false;
    }
  }

  /** 识别服务不可用时的兜底：按用户文稿断句，并按字符数分配片段区间。 */
  async function subtitleFromScript(clipId: string, script: string, signal = lifetime.signal, check = () => signal.throwIfAborted()) {
    check();
    if (!ready.value || busy.value || timelineReadError) throw new Error(timelineReadError || translate("剪辑工程正在处理，请稍后重试"));
    const clip = findInTracks(clipId)?.clip;
    if (!clip) throw new Error(translate("未找到片段"));
    if (clip.kind === "text") throw new Error(translate("文字片段不需要字幕"));
    const text = script.trim();
    if (!text) throw new Error("文稿不能为空");
    const subtitles = splitSubtitleText(text, clip.timelineDuration, clip.timelineStart)
      .map(segment => createClip({ kind: "text", timelineStart: segment.start, timelineDuration: segment.end - segment.start, text: segment.text }));
    if (!subtitles.length) throw new Error("文稿无法断句");
    await saveTimelineChange(() => {
      if (findInTracks(clipId)?.clip !== clip) throw new Error("口播片段已改变，请重新读取时间线");
      const next = snapshot(project.value);
      let track = next.tracks.find(track => track.type === "subtitle");
      if (!track) { track = createTrack("subtitle"); next.tracks.push(track); }
      track.clips.push(...subtitles);
      return next;
    }, check);
    const inserted = findInTracks(subtitles[0]!.id);
    if (inserted) selection.value = { trackId: inserted.trackId, clipId: subtitles[0]!.id };
    return { subtitleCount: subtitles.length, firstSubtitleId: subtitles[0]!.id, timelineStart: subtitles[0]!.timelineStart,
      duration: subtitles.reduce((sum, item) => sum + item.timelineDuration, 0) };
  }

  // ---------- 口播自动化（剪沉默 / 加速停顿） ----------

  async function silenceEdit(mode: SilenceEditMode, clipId?: string, signal = lifetime.signal, check = () => signal.throwIfAborted(), targetSeconds?: number) {
    if (!ready.value || busy.value) throw new Error(translate("剪辑工程正在处理，请稍后重试"));
    if (timelineReadError) throw new Error(timelineReadError);
    const clip = clipId ? findInTracks(clipId)?.clip : selectedClip.value;
    if (!clip) throw new Error(translate("请先选择要处理的口播片段"));
    if (clip.kind !== "video" && clip.kind !== "audio") throw new Error(translate("仅支持视频或音频片段"));
    // ACT: 对整段源素材做口播自动化，忽略片段已裁剪的 inPoint/outPoint 与变速，处理后重置为整段成品。
    const duration = clip.sourceDuration > 0 ? clip.sourceDuration : clip.outPoint;
    const source = clip.source;
    if (!source || duration <= 0) throw new Error(translate("片段缺少源素材"));
    const suffix = clip.kind === "video" ? "mp4" : "mp3";
    const outputPath = `assets/timeline/${uid(mode)}.${suffix}`;
    busy.value = true;
    try {
      const result = await applySilenceEdit(
        await getFfmpeg(),
        { path: source, duration, hasVideo: clip.kind === "video" },
        outputPath,
        mode,
        signal,
        targetSeconds,
      );
      check();
      if (!result.silenceCount) return { silenceCount: 0, removedSeconds: 0 };
      await saveTimelineChange(() => {
        const next = snapshot(project.value);
        const target = next.tracks.flatMap(track => track.clips).find(item => item.id === clip.id);
        if (!target || findInTracks(clip.id)?.clip !== clip || target.source !== source) throw new Error(translate("口播片段已改变，请重新选择片段"));
        const track = next.tracks.find(track => track.clips.includes(target));
        if (clipId && track?.clips.some(other => other.id !== target.id && other.timelineStart >= target.timelineStart
          && other.timelineStart < target.timelineStart + result.newDuration)) {
          throw new Error("处理后的口播片段会与同轨其他片段重叠");
        }
        Object.assign(target, {
          source: outputPath,
          sourceDuration: result.newDuration,
          inPoint: 0,
          outPoint: result.newDuration,
          timelineDuration: result.newDuration,
          speed: 1,
        });
        return next;
      }, check, mode === "speedUp" ? "加速停顿" : "剪沉默");
      return { silenceCount: result.silenceCount, removedSeconds: result.removedSeconds, outputPath };
    } finally {
      busy.value = false;
    }
  }

  function clearSelection() {
    selection.value = null;
  }

  function toggleSnap() {
    snapEnabled.value = !snapEnabled.value;
  }

  function dispose() {
    lifetime.abort(new Error("时间线已关闭"));
  }

  return {
    directory,
    project,
    tracks,
    assets,
    duration,
    loaded,
    ready,
    error,
    selection,
    selectedClip,
    playhead,
    snapEnabled,
    playing,
    busy,
    canUndo,
    canRedo,
    load,
    flushSave,
    importFiles,
    registerGeneratedAsset,
    appendCanvasVideo,
    appendVideoCodingPlan,
    replaceVideoCodingScene,
    createAutomaticFilm,
    createFilmFromConversation,
    acknowledgeFilmImport,
    addClip,
    addLowerThird,
    addTextClip,
    removeClip,
    detachAudio,
    setTransition,
    setTransform,
    setCanvasSize,
    setFps,
    removeSelected,
    splitSelected,
    copySelected,
    pasteSelected,
    setSpeed,
    setVolume,
    setFade,
    setFilter,
    setCrop,
    setText,
    setStyle,
    setClipRange,
    saveAgentClipEdit,
    trimClip,
    moveClipTo,
    toggleTrackHidden,
    setSubtitleTracksHidden,
    toggleTrackMuted,
    addTrack,
    removeTrack,
    undo,
    redo,
    history,
    jumpToHistory,
    clearHistory,
    generateSubtitles,
    subtitleFromScript,
    silenceEdit,
    select(trackId: string, clipId: string) {
      selection.value = { trackId, clipId };
    },
    clearSelection,
    toggleSnap,
    dispose,
  };
}

function trackTypeForClip(kind: TimelineClip["kind"]): TrackType {
  if (kind === "effect") return "effect";
  if (kind === "audio") return "audio";
  if (kind === "text") return "subtitle";
  return "video";
}

function normalizeProject(data: TimelineProject): TimelineProject {
  const project = createEmptyProject(data.name || "未命名剪辑");
  project.width = data.width || project.width;
  project.height = data.height || project.height;
  project.fps = data.fps || project.fps;
  project.assets = Array.isArray(data.assets) ? data.assets : [];
  project.tracks = Array.isArray(data.tracks) && data.tracks.length ? data.tracks : project.tracks;
  // ACT: 旧工程里可能有拖放触发两次留下的完全重复片段（同轨、同素材、同起点同长度），
  // 播放时会同时解两路视频导致卡顿；读入时就地去掉重复项。
  for (const track of project.tracks) {
    const seen = new Set<string>();
    track.clips = track.clips.filter(clip => {
      const key = [clip.source, clip.timelineStart.toFixed(3), clip.timelineDuration.toFixed(3), clip.inPoint.toFixed(3), clip.kind].join("\u0000");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  project.style = data.style;
  if (Array.isArray(data.pendingFilmImports)) {
    project.pendingFilmImports = data.pendingFilmImports.filter(draft => draft && typeof draft.id === "string"
      && /^[a-f0-9-]{36}$/.test(draft.id) && Array.isArray(draft.video) && Array.isArray(draft.audio) && Array.isArray(draft.subtitles));
  }
  return project;
}
