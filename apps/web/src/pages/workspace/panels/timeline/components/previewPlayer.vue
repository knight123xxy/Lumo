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
        @loadedmetadata="syncUnderlay(layer)"
        @error="frameReady = false" />
      <video
        v-if="currentClip"
        ref="videoRef"
        class="previewVideo"
        :src="src"
        :volume="Math.min(1, currentClip.volume)"
        :style="layerStyle(currentClip)"
        @loadedmetadata="seekToPlayhead" @loadeddata="frameReady = true" @seeking="frameReady = false" @seeked="frameReady = true" @emptied="frameReady = false" @error="frameReady = false"
        @play="$emit('updatePlaying', true)"
        @pause="$emit('updatePlaying', false)"
        @ended="pauseSilently" />
      <effectPreview v-for="effect in effects" :key="effect.id" :clip="effect" :directory="directory" :playhead="playhead" :playing="playing" :previewSpeed="previewSpeed" :zoom="zoom" :aspect="aspect" />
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
import { ElButton, ElMessage, ElSegmented } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconBrush, IconSquareDashed, IconPlayerPause, IconPlayerPlay, IconZoomIn, IconZoomOut } from "@tabler/icons-vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import frameAnnotation from "./frameAnnotation.vue";
import effectPreview from "./effectPreview.vue";
import type { TimelineClip } from "../timelineTypes";
import { formatTime } from "../timelineModel";

export interface PreviewClip {
  id: string;
  source: string;
  inPoint: number;
  outPoint: number;
  timelineStart: number;
  speed: number;
  volume: number;
  opacity?: number; // 叠化转场窗口内小于 1
  transform?: { x: number; y: number; scale: number }; // 画中画
}

const props = defineProps<{
  directory: string;
  clip: PreviewClip | null;
  underlays?: PreviewClip[];
  effects: TimelineClip[];
  aspect: number;
  playhead: number;
  playing: boolean;
  fps: number;
  duration: number;
}>();

const emit = defineEmits<{ updatePlayhead: [seconds: number]; updatePlaying: [playing: boolean]; annotation: [text: string, image: File] }>();

const videoRef = ref<HTMLVideoElement>();
// 下层视频轨：按轨道顺序叠在主视频之下，只出画面不出声音。
const underlayList = computed(() => props.underlays ?? []);
const underlaySources = ref<Record<string, string>>({});
const underlayElements = new Map<string, HTMLVideoElement>();
function setUnderlayRef(id: string, element: HTMLVideoElement | null) {
  if (element) underlayElements.set(id, element);
  else underlayElements.delete(id);
}
function underlaySourceTime(layer: PreviewClip) {
  return layer.inPoint + Math.max(0, props.playhead - layer.timelineStart) * layer.speed;
}
function syncUnderlay(layer: PreviewClip) {
  const element = underlayElements.get(layer.id);
  const target = underlaySourceTime(layer);
  if (element && Number.isFinite(target) && Math.abs(element.currentTime - target) > 0.05) element.currentTime = target;
}
watch([() => underlayList.value.map(layer => `${layer.id}:${layer.source}`).join("|"), () => props.directory], (_, __, cleanup) => {
  const handles = underlayList.value.map(layer => {
    const handle = useWorkspaceFiles(props.directory).acquireUrl(layer.source);
    void handle.url.then(url => { underlaySources.value = { ...underlaySources.value, [layer.id]: url }; }).catch(() => {});
    return handle;
  });
  const keep = new Set(underlayList.value.map(layer => layer.id));
  underlaySources.value = Object.fromEntries(Object.entries(underlaySources.value).filter(([id]) => keep.has(id)));
  cleanup(() => handles.forEach(handle => handle.release()));
}, { immediate: true });
watch([() => props.playhead, () => props.playing], () => { if (!props.playing) underlayList.value.forEach(syncUnderlay); }, { immediate: true });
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

// 音频电平：用 WebAudio 分析主视频，纯展示，不参与导出。
const level = ref(0);
const levelBar = computed(() => Math.min(1, Math.max(0.04, level.value)));
let audioContext: AudioContext | undefined;
let levelFrame = 0;
function stopMeter() {
  cancelAnimationFrame(levelFrame);
  levelFrame = 0;
  level.value = 0;
}
function startMeter() {
  const video = videoRef.value;
  if (!video || audioContext) return;
  try {
    audioContext = new AudioContext();
    const source = audioContext.createMediaElementSource(video);
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    analyser.connect(audioContext.destination);
    const data = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const value of data) peak = Math.max(peak, Math.abs(value - 128) / 128);
      level.value = peak;
      levelFrame = requestAnimationFrame(tick);
    };
    tick();
  } catch { /* 浏览器拒绝分析时静默降级，不影响播放。 */ }
}
watch(() => props.playing, playing => { if (playing) startMeter(); else stopMeter(); });
onBeforeUnmount(() => { stopMeter(); void audioContext?.close(); audioContext = undefined; });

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

watch(previewSpeed, value => {
  if (videoRef.value) videoRef.value.playbackRate = value;
});

watch(() => props.playing, playing => {
  cancelAnimationFrame(clockFrame);
  const video = videoRef.value;
  underlayElements.forEach(element => { if (!playing) element.pause(); else void element.play().catch(() => {}); });
  if (!playing) { video?.pause(); return; }
  // 时钟从当前播放头继续推进，元素按各自片段的源时间跟随。
  cursor = props.playhead;
  clockLast = 0;
  clockFrame = requestAnimationFrame(clockTick);
  if (!video || !currentClip.value) return;
  const { inPoint, outPoint } = currentClip.value;
  if (video.currentTime < inPoint || video.currentTime >= outPoint) video.currentTime = inPoint;
  void video.play().catch(() => {});
});

// 播放中播放头变化时把主视频拉回对应源时间，避免与时钟漂移。
watch(() => props.playhead, playhead => {
  const video = videoRef.value;
  const clip = currentClip.value;
  if (!video || !clip) return;
  const target = clip.inPoint + Math.max(0, playhead - clip.timelineStart) * clip.speed;
  const drift = Math.abs(video.currentTime - target);
  if (props.playing ? drift > 0.25 : drift > 0.05) video.currentTime = target;
  if (!props.playing) underlayList.value.forEach(syncUnderlay);
});

watch([() => props.playhead, () => currentClip.value?.inPoint], () => {
  const video = videoRef.value;
  const clip = currentClip.value;
  if (!video || !clip || props.playing) return;
  const sourceTime = clip.inPoint + Math.max(0, props.playhead - clip.timelineStart) * clip.speed;
  if (Math.abs(video.currentTime - sourceTime) > 0.05) video.currentTime = sourceTime;
});

// 播放时钟由组件自己推进：播放头是唯一真相，video 元素只跟随。
// 这样上层片段结束、下层接管时不会因为元素换源而丢时钟。
let clockFrame = 0;
let clockLast = 0;
let cursor = 0;
function clockTick(timestamp: number) {
  if (!props.playing) return;
  const delta = clockLast ? (timestamp - clockLast) / 1000 : 0;
  clockLast = timestamp;
  cursor = Math.min(props.duration, cursor + delta * previewSpeed.value);
  emit("updatePlayhead", cursor);
  if (cursor >= props.duration) return void emit("updatePlaying", false);
  clockFrame = requestAnimationFrame(clockTick);
}
// 单个元素播完只暂停它自己，是否继续由时钟决定。
// 画中画：按片段中心位置与缩放变换图层；无 transform 时保持整幅。
function layerStyle(layer: PreviewClip) {
  const zoomTransform = `scale(${zoom.value})`;
  const transform = layer.transform;
  if (!transform || transform.scale >= 1) return { transform: zoomTransform, opacity: layer.opacity ?? 1 };
  const dx = (transform.x - 0.5) * 100;
  const dy = (transform.y - 0.5) * 100;
  return { transform: `translate(${dx}%, ${dy}%) scale(${transform.scale}) ${zoomTransform}`, opacity: layer.opacity ?? 1 };
}

function pauseSilently() {
  videoRef.value?.pause();
}
onBeforeUnmount(() => cancelAnimationFrame(clockFrame));


function seekToPlayhead() {
  const video = videoRef.value;
  const clip = currentClip.value;
  if (!video || !clip) return;
  const sourceTime = clip.inPoint + Math.max(0, props.playhead - clip.timelineStart) * clip.speed;
  video.currentTime = sourceTime;
}

function togglePlay() {
  if (!currentClip.value) return;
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

    .markTools { position: absolute; top: 9px; right: 9px; display: flex; gap: 2px; padding: 3px; background: rgb(10 10 10 / 86%); border-radius: 7px;
      button { display: grid; place-items: center; width: 28px; height: 28px; background: transparent; color: #fff; border-radius: var(--ui-radius-small); cursor: pointer; &:hover:not(:disabled) { background: rgb(255 255 255 / 18%); } &:disabled { opacity: .35; cursor: default; } }
    }
    .previewEmpty {
      color: var(--color-text-3);
      font-size: 13px;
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
      border-radius: 3px;

      i { display: block; width: 100%; height: 100%; background: var(--el-color-primary); transform-origin: left center; transition: transform 60ms linear; }
    }

    .timeIndicator {
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }

  }
}
</style>
