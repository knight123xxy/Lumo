<template>
  <div class="previewPlayer">
    <div class="previewStage" :style="{ '--previewZoom': zoom }">
      <video
        v-if="currentClip"
        ref="videoRef"
        class="previewVideo"
        :src="src"
        :volume="Math.min(1, currentClip.volume)"
        :style="{ transform: `scale(${zoom})` }"
        @loadedmetadata="seekToPlayhead" @loadeddata="frameReady = true" @seeking="frameReady = false" @seeked="frameReady = true" @emptied="frameReady = false" @error="frameReady = false"
        @timeupdate="onTimeUpdate"
        @play="$emit('updatePlaying', true)"
        @pause="$emit('updatePlaying', false)"
        @ended="$emit('updatePlaying', false)" />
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
      <el-segmented v-model="previewSpeed" class="speedSwitcher" size="small" :options="speedOptions" :aria-label="translate('预览倍速')" />
      <el-button class="controlButton" text size="small" :aria-label="translate('缩小画面')" @click="zoom = Math.max(0.25, zoom - 0.25)">
        <icon-zoom-out :size="16" />
      </el-button>
      <el-button class="controlButton" text size="small" :aria-label="translate('放大画面')" @click="zoom = Math.min(3, zoom + 0.25)">
        <icon-zoom-in :size="16" />
      </el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onDeactivated, ref, shallowRef, watch } from "vue";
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
}

const props = defineProps<{
  directory: string;
  clip: PreviewClip | null;
  effects: TimelineClip[];
  aspect: number;
  playhead: number;
  playing: boolean;
  fps: number;
}>();

const emit = defineEmits<{ updatePlayhead: [seconds: number]; updatePlaying: [playing: boolean]; annotation: [text: string, image: File] }>();

const videoRef = ref<HTMLVideoElement>();
const src = ref("");
const zoom = ref(1);
const previewSpeed = ref(1);
const speedOptions = [1, 2, 4].map(value => ({ label: `${value}×`, value }));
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
defineExpose({ canCapture, startAnnotation, cancelAnnotation });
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
  const video = videoRef.value;
  if (!video || !currentClip.value) return;
  if (playing) {
    const { inPoint, outPoint } = currentClip.value;
    if (video.currentTime < inPoint || video.currentTime >= outPoint) video.currentTime = inPoint;
    void video.play();
  } else video.pause();
});

watch([() => props.playhead, () => currentClip.value?.inPoint], () => {
  const video = videoRef.value;
  const clip = currentClip.value;
  if (!video || !clip || props.playing) return;
  const sourceTime = clip.inPoint + Math.max(0, props.playhead - clip.timelineStart) * clip.speed;
  if (Math.abs(video.currentTime - sourceTime) > 0.05) video.currentTime = sourceTime;
});

function seekToPlayhead() {
  const video = videoRef.value;
  const clip = currentClip.value;
  if (!video || !clip) return;
  const sourceTime = clip.inPoint + Math.max(0, props.playhead - clip.timelineStart) * clip.speed;
  video.currentTime = sourceTime;
}

function onTimeUpdate() {
  const video = videoRef.value;
  const clip = currentClip.value;
  if (!video || !clip || !props.playing) return;
  const sourceTime = Math.min(video.currentTime, clip.outPoint);
  if (video.currentTime >= clip.outPoint) video.pause();
  emit("updatePlayhead", clip.timelineStart + (sourceTime - clip.inPoint) / clip.speed);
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
  height: 100%;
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

    .previewVideo {
      max-width: 100%;
      max-height: 100%;
      transition: transform 120ms ease;
    }

    .markTools { position: absolute; top: 9px; right: 9px; display: flex; gap: 2px; padding: 3px; background: color-mix(in srgb, var(--color-dark) 86%, transparent); border-radius: 7px;
      button { display: grid; place-items: center; width: 28px; height: 28px; background: transparent; color: var(--color-text); border-radius: var(--ui-radius-small); cursor: pointer; &:hover:not(:disabled) { background: var(--color-border-2); } &:disabled { opacity: .35; cursor: default; } }
    }
    .previewEmpty {
      color: var(--color-text-3);
      font-size: 13px;
    }
  }

  .previewControls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 0 0 44px;
    padding: 0 12px;
    border-top: 1px solid var(--color-border);
    color: var(--color-text);

    .controlButton {
      margin-left: 0;
      color: var(--color-text);
    }

    .timeIndicator {
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }

    .speedSwitcher {
      margin-left: auto;
    }
  }
}
</style>
