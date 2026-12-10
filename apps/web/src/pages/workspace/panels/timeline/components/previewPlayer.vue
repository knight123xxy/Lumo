<template>
  <div class="previewPlayer">
    <div class="previewStage" :style="{ '--previewZoom': zoom }">
      <video
        v-for="layer in underlayList"
        :key="layer.id"
        :ref="element => setUnderlayRef(layer.id, element as HTMLVideoElement | null)"
        class="previewVideo underlayVideo"
        :src="underlaySources[layer.id]"
        :style="layerStyle(layer)"
        muted
        playsinline
        @loadedmetadata="syncPreview()" />
      <video
        v-if="currentClip"
        ref="videoRef"
        class="previewVideo"
        :src="src || undefined"
        :muted="currentClip.muted"
        :style="layerStyle(currentClip)"
        playsinline
        @loadedmetadata="syncPreview()" @loadeddata="frameReady = true" @seeking="frameReady = false" @seeked="frameReady = true" @emptied="frameReady = false" @error="frameReady = false" />
      <audio
        v-for="clip in nearbyAudioClips"
        :key="clip.id"
        :ref="element => setAudioRef(clip.id, element as HTMLAudioElement | null)"
        :src="audioSources[clip.id]"
        preload="auto"
        @loadedmetadata="syncPreview()" />
      <effectPreview v-for="effect in effects" :key="effect.id" :clip="effect" :directory="directory" :playhead="playhead" :playing="playing" :previewSpeed="previewSpeed" :zoom="zoom" :aspect="aspect" />
      <div v-if="subtitles.length" class="previewSubtitles">
        <span v-for="clip in subtitles" :key="clip.id">{{ clip.text }}</span>
      </div>
      <div class="markTools">
        <button v-for="entry in markTools" :key="entry.id" type="button" :disabled="!canCapture" :aria-label="translate(entry.label)" :title="translate(entry.label)" @click="startAnnotation(entry.id)"><component :is="entry.icon" :size="16" /></button>
      </div>
      <frameAnnotation v-if="snapshot" :frame="snapshot.frame" :initialTool="snapshot.tool" @cancel="cancelAnnotation" @save="saveAnnotation" />
      <div v-if="!currentClip && !effects.length" class="previewEmpty">{{ translate("导入视频片段后在此预览") }}</div>
    </div>
    <div class="previewControls" :inert="!!snapshot">
      <el-button class="controlButton" text size="small" :aria-label="playing ? translate('暂停') : translate('播放')" @click="togglePlay">
        <component :is="playing ? IconPlayerPause : IconPlayerPlay" :size="18" />
      </el-button>
      <span class="timeIndicator">{{ timeLabel }}</span>
      <span class="levelMeter" :title="translate('音频电平')" aria-hidden="true">
        <i :style="{ transform: `scaleY(${levelBar})` }" />
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, ref, shallowRef, watch } from "vue";
import { ElButton, ElMessage } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconBrush, IconSquareDashed, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import frameAnnotation from "./frameAnnotation.vue";
import effectPreview from "./effectPreview.vue";
import type { TimelineClip } from "../timelineTypes";
import { formatTime } from "../timelineModel";

interface PreviewMediaClip {
  id: string;
  source: string;
  inPoint: number;
  outPoint: number;
  timelineStart: number;
  speed: number;
  volume: number;
}

export interface PreviewClip extends PreviewMediaClip {
  muted?: boolean;
  opacity?: number; // 叠化转场窗口内小于 1
  transform?: { x: number; y: number; scale: number }; // 画中画
}

export interface PreviewAudioClip extends PreviewMediaClip {
  timelineEnd: number;
}

const props = defineProps<{
  directory: string;
  clip: PreviewClip | null;
  underlays?: PreviewClip[];
  audioClips: PreviewAudioClip[];
  subtitles: TimelineClip[];
  effects: TimelineClip[];
  aspect: number;
  playhead: number;
  playing: boolean;
  fps: number;
  duration: number;
}>();

const emit = defineEmits<{ updatePlayhead: [seconds: number]; updatePlaying: [playing: boolean]; annotation: [text: string, image: File] }>();

const videoRef = ref<HTMLVideoElement>();
// 下层视频仍只出画面。临近的音频提前加载，但只在片段实际区间内播放。
const underlayList = computed(() => props.underlays ?? []);
// ACT: 逐帧线性筛选音频片段，超长时间线可改为区间索引。
const audioLookahead = 2;
const nearbyAudioClips = computed(() => props.audioClips.filter(clip =>
  props.playhead + audioLookahead >= clip.timelineStart && props.playhead < clip.timelineEnd));
const underlaySources = previewSources(underlayList);
const audioSources = previewSources(nearbyAudioClips);
const underlayElements = new Map<string, HTMLVideoElement>();
const audioElements = new Map<string, HTMLAudioElement>();
function setUnderlayRef(id: string, element: HTMLVideoElement | null) {
  if (element) underlayElements.set(id, element);
  else {
    underlayElements.get(id)?.pause();
    underlayElements.delete(id);
  }
}
function setAudioRef(id: string, element: HTMLAudioElement | null) {
  if (element) audioElements.set(id, element);
  else {
    const previous = audioElements.get(id);
    if (previous) {
      previous.pause();
      disconnectMeterInput(previous);
    }
    audioElements.delete(id);
  }
}

function previewSources(clips: { readonly value: PreviewMediaClip[] }) {
  const sources = ref<Record<string, string>>({});
  const handles = new Map<string, { source: string; directory: string; release: () => void }>();
  watch([() => props.directory, () => JSON.stringify(clips.value.map(({ id, source }) => [id, source]))], ([directory]) => {
    const paths = new Map(clips.value.map(({ id, source }) => [id, source]));
    for (const [id, handle] of handles) {
      if (handle.directory === directory && handle.source === paths.get(id)) continue;
      handle.release();
      handles.delete(id);
      delete sources.value[id];
    }
    for (const [id, source] of paths) {
      if (handles.has(id)) continue;
      const handle = { directory, source, ...useWorkspaceFiles(directory).acquireUrl(source) };
      handles.set(id, handle);
      void handle.url.then(url => { if (handles.get(id) === handle) sources.value[id] = url; }).catch(() => {});
    }
  }, { immediate: true });
  onBeforeUnmount(() => {
    for (const handle of handles.values()) handle.release();
    handles.clear();
  });
  return sources;
}
const src = ref("");
const zoom = ref(1);
const previewSpeed = ref(1);
const currentClip = computed(() => props.clip);
const timeLabel = computed(() => formatTime(props.playhead, props.fps));
const markTools = [{ id: "box", label: "框选", icon: IconSquareDashed }, { id: "brush", label: "画笔", icon: IconBrush }] as const;
const frameReady = ref(false);
const snapshot = shallowRef<{ frame: HTMLCanvasElement; tool: "box" | "brush"; time: number; sourceTime: number; clipId: string; fps: number }>();
const canCapture = computed(() => !!props.clip && !!src.value && frameReady.value && !props.effects.length && !snapshot.value);
function cancelAnnotation() { snapshot.value = undefined; }
function startAnnotation(tool: "brush" | "box" = "box") {
  const video = videoRef.value, clip = props.clip;
  if (!canCapture.value || !video || !clip || video.seeking || video.readyState < 2 || !video.videoWidth || video.currentSrc !== src.value) return;
  video.pause();
  emit("updatePlaying", false);
  const sourceTime = video.currentTime;
  const frame = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
  frame.width = Math.max(1, Math.round(video.videoWidth * scale));
  frame.height = Math.max(1, Math.round(video.videoHeight * scale));
  try {
    const ctx = frame.getContext("2d");
    if (!ctx) throw new Error();
    ctx.drawImage(video, 0, 0, frame.width, frame.height);
    snapshot.value = { frame, tool, time: clip.timelineStart + (sourceTime - clip.inPoint) / clip.speed, sourceTime, clipId: clip.id, fps: props.fps };
  } catch { ElMessage.error(translate("剪辑截图失败")); }
}
function saveAnnotation(image: File, boxes: { x: number; y: number; w: number; h: number }[]) {
  if (!snapshot.value) return;
  const { frame, time, clipId, fps, sourceTime } = snapshot.value;
  const context = { clipId, time, frame: Math.round(time * fps), fps, sourceTime, imageSize: { w: frame.width, h: frame.height }, boxes };
  emit("annotation", `${translate("画面标注")} · ${formatTime(time, fps)}\n${JSON.stringify(context)}`, image);
  cancelAnnotation();
}
onDeactivated(cancelAnnotation);
watch([() => props.clip?.id, () => props.directory, () => props.playhead], cancelAnnotation);
// 全屏预览：直接让预览区域进入全屏，播放控件仍在。
async function toggleFullscreen() {
  const stage = document.querySelector(".previewPane");
  if (!stage) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await (stage as HTMLElement).requestFullscreen();
  } catch { ElMessage.error(translate("当前环境不支持全屏预览")); }
}

// 用现有 Web Audio 电平表分析预览混音，并支持超过原生 volume 上限的片段音量。
const level = ref(0);
const levelBar = computed(() => Math.min(1, Math.max(0.04, level.value)));
let audioContext: AudioContext | undefined;
let analyser: AnalyserNode | undefined;
const meterData = new Uint8Array(512);
const meterInputs = new Map<HTMLMediaElement, { source: MediaElementAudioSourceNode; gain: GainNode }>();
function startMeter() {
  try {
    if (!audioContext) {
      audioContext = new AudioContext();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = meterData.length;
      analyser.connect(audioContext.destination);
    }
    if (audioContext.state !== "running") void audioContext.resume().catch(() => {});
  } catch { /* Web Audio 不可用时继续用媒体元素播放。 */ }
}
function setPreviewVolume(element: HTMLMediaElement, volume: number) {
  let input = meterInputs.get(element);
  if (!input && analyser && audioContext?.state === "running") {
    try {
      const gain = audioContext.createGain();
      const source = audioContext.createMediaElementSource(element);
      source.connect(gain);
      gain.connect(analyser);
      input = { source, gain };
      meterInputs.set(element, input);
    } catch { /* 媒体元素仍可使用原生音量。 */ }
  }
  if (input) {
    element.volume = 1;
    input.gain.gain.value = volume;
  } else {
    element.volume = Math.min(1, volume);
  }
}
function disconnectMeterInput(element: HTMLMediaElement) {
  const input = meterInputs.get(element);
  if (!input) return;
  input.source.disconnect();
  input.gain.disconnect();
  meterInputs.delete(element);
}
function updateMeter() {
  if (!analyser || audioContext?.state !== "running") return;
  analyser.getByteTimeDomainData(meterData);
  let peak = 0;
  for (const value of meterData) peak = Math.max(peak, Math.abs(value - 128) / 128);
  level.value = peak;
}

defineExpose({ canCapture, startAnnotation, cancelAnnotation, toggleFullscreen });
watch([() => props.clip?.source, () => props.directory], ([source, directory], _, cleanup) => {
  src.value = "";
  frameReady.value = false;
  if (!source) return;
  const handle = useWorkspaceFiles(directory).acquireUrl(source);
  let active = true;
  cleanup(() => { active = false; handle.release(); });
  void handle.url.then(url => { if (active) src.value = url; }).catch(() => { if (active) ElMessage.error(translate("视频加载失败")); });
}, { immediate: true });

let blockedPlayback = new WeakSet<HTMLMediaElement>();
const mediaPositions = new WeakMap<HTMLMediaElement, PreviewMediaClip>();
function syncMedia(element: HTMLMediaElement | undefined, source: string | undefined, clip: PreviewMediaClip, playing: boolean, force: boolean) {
  if (!element) return;
  if (!playing && !element.paused) element.pause();
  if (!source || element.currentSrc !== source || element.readyState < 1) return;
  const sourceEnd = Math.min(clip.outPoint, Number.isFinite(element.duration) ? element.duration : clip.outPoint);
  const sourceTime = clip.inPoint + Math.max(0, props.playhead - clip.timelineStart) * clip.speed;
  if (!Number.isFinite(sourceTime) || !Number.isFinite(sourceEnd)) return;
  const target = Math.min(sourceEnd, sourceTime);
  const rate = Math.min(16, Math.max(0.1, clip.speed * previewSpeed.value));
  if (element.playbackRate !== rate) element.playbackRate = rate;
  if (playing && sourceTime >= sourceEnd) {
    if (!element.paused) element.pause();
    playing = false;
  }
  const previous = mediaPositions.get(element);
  const clipChanged = !previous || previous.id !== clip.id || previous.source !== clip.source
    || previous.timelineStart !== clip.timelineStart || previous.inPoint !== clip.inPoint
    || previous.outPoint !== clip.outPoint || previous.speed !== clip.speed;
  mediaPositions.set(element, clip);
  // ACT: 播放中每帧强行 seek 会让长视频不断重新定位关键帧（看起来像卡顿）。
  // 允许 0.35 秒偏差，只在明显跑偏或换片/手动定位时才 seek。
  const drift = playing && !force && !clipChanged && !element.paused ? rate * 0.35 : 0.001;
  if (Math.abs(element.currentTime - target) > drift) element.currentTime = target;
  if (playing && element.paused && !blockedPlayback.has(element)) {
    void element.play().catch(error => {
      if (error instanceof DOMException && error.name === "NotAllowedError") blockedPlayback.add(element);
    });
  }
}

function syncPreview(force = false) {
  const video = videoRef.value;
  const clip = currentClip.value;
  if (video && clip) {
    setPreviewVolume(video, clip.muted ? 0 : clip.volume);
    syncMedia(video, src.value, clip, props.playing, force);
  }
  for (const layer of underlayList.value) {
    syncMedia(underlayElements.get(layer.id), underlaySources.value[layer.id], layer, props.playing, force);
  }
  for (const audio of nearbyAudioClips.value) {
    const element = audioElements.get(audio.id);
    if (!element) continue;
    setPreviewVolume(element, audio.volume);
    syncMedia(element, audioSources.value[audio.id], audio, props.playing && props.playhead >= audio.timelineStart, force);
  }
}
watch(videoRef, (_, previous) => {
  if (!previous) return;
  previous.pause();
  disconnectMeterInput(previous);
}, { flush: "post" });

// 时钟只以项目播放头为准。媒体换源或播完都不会中断项目播放。
let clockFrame = 0;
let clockLast = 0;
let lastEmit = 0;
let cursor = props.playhead;
function clockTick(timestamp: number) {
  if (!props.playing) return;
  const delta = clockLast ? (timestamp - clockLast) / 1000 : 0;
  clockLast = timestamp;
  cursor = Math.min(props.duration, cursor + delta * previewSpeed.value);
  // 每帧都推播放头会让整条时间线跟着重渲染；限制到约 30fps 足够顺滑。
  if (timestamp - lastEmit >= 33) {
    lastEmit = timestamp;
    emit("updatePlayhead", cursor);
  }
  updateMeter();
  if (cursor >= props.duration) { emit("updatePlayhead", cursor); return void emit("updatePlaying", false); }
  clockFrame = requestAnimationFrame(clockTick);
}
watch(() => props.playing, playing => {
  cancelAnimationFrame(clockFrame);
  if (!playing) {
    level.value = 0;
    return;
  }
  blockedPlayback = new WeakSet();
  startMeter();
  cursor = props.playhead >= props.duration ? 0 : props.playhead;
  clockLast = 0;
  if (cursor !== props.playhead) emit("updatePlayhead", cursor);
  clockFrame = requestAnimationFrame(clockTick);
}, { immediate: true });
watch([() => props.playhead, () => props.playing, currentClip, underlayList, nearbyAudioClips, previewSpeed], ([playhead]) => {
  const seeked = playhead !== cursor;
  if (seeked) {
    cursor = playhead;
    clockLast = 0;
  }
  syncPreview(seeked);
}, { flush: "post" });
// 画中画：按片段中心位置与缩放变换图层；无 transform 时保持整幅。
function layerStyle(layer: PreviewClip) {
  const zoomTransform = `scale(${zoom.value})`;
  const transform = layer.transform;
  if (!transform || transform.scale >= 1) return { transform: zoomTransform, opacity: layer.opacity ?? 1 };
  const dx = (transform.x - 0.5) * 100;
  const dy = (transform.y - 0.5) * 100;
  return { transform: `translate(${dx}%, ${dy}%) scale(${transform.scale}) ${zoomTransform}`, opacity: layer.opacity ?? 1 };
}

function stopPreview() {
  cancelAnimationFrame(clockFrame);
  videoRef.value?.pause();
  underlayElements.forEach(element => element.pause());
  audioElements.forEach(element => element.pause());
  level.value = 0;
}
onDeactivated(() => {
  stopPreview();
  if (props.playing) emit("updatePlaying", false);
});
onBeforeUnmount(() => {
  stopPreview();
  for (const element of meterInputs.keys()) disconnectMeterInput(element);
  void audioContext?.close();
});

function togglePlay() {
  if (props.duration <= 0) return;
  emit("updatePlaying", !props.playing);
}
</script>

<style scoped lang="scss">
.previewPlayer {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  // 舞台保持黑底（视频区惯例），控制条跟界面浅色，播放键才看得见。
  background: #000;

  .previewStage {
    position: relative;
    container-type: size;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;

    .underlayVideo { position: absolute; inset: 0; z-index: 0; }

  .previewVideo {
      max-width: 100%;
      max-height: 100%;
      transition: transform 120ms ease;
    }

    // 主视频永远压在下层轨道之上。
    .previewStage > .previewVideo:not(.underlayVideo) { position: relative; z-index: 1; }

    .previewSubtitles {
      position: absolute;
      inset: auto 8% 8%;
      z-index: 2;
      display: grid;
      justify-items: center;
      gap: 4px;
      color: white;
      text-align: center;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font-size: clamp(12px, 3cqh, 28px);
      pointer-events: none;

      span { padding: 2px 7px; background: rgb(0 0 0 / 72%); border-radius: var(--radius-sm); }
    }

    .markTools { position: absolute; top: 9px; right: 9px; display: flex; gap: 2px; padding: 3px; background: rgb(10 10 10 / 86%); border-radius: var(--radius-md);
      button { display: grid; place-items: center; width: 28px; height: 28px; background: transparent; color: #fff; border-radius: var(--ui-radius-small); cursor: pointer; &:hover:not(:disabled) { background: rgb(255 255 255 / 18%); } &:disabled { opacity: .35; cursor: default; } }
    }
    .previewEmpty {
      color: var(--color-text-3);
      font-size: var(--fs-body-sm);
    }
  }

  .previewControls {
    display: flex;
    flex: 0 0 40px;
    gap: 8px;
    align-items: center;
    padding: 0 10px;
    color: var(--el-text-color-regular);
    background: var(--el-bg-color);
    border-top: 1px solid var(--el-border-color-lighter);

    .controlButton {
      margin-left: 0;
      color: var(--el-text-color-regular);

      &:hover { color: var(--el-text-color-primary); }
    }

    .levelMeter {
      width: 44px;
      height: 6px;
      overflow: hidden;
      background: var(--el-fill-color);
      border-radius: var(--radius-xs);

      i { display: block; width: 100%; height: 100%; background: var(--el-color-primary); transform-origin: left center; transition: transform 60ms linear; }
    }

    .timeIndicator {
      font-size: var(--fs-caption);
      font-variant-numeric: tabular-nums;
    }

  }
}
</style>
