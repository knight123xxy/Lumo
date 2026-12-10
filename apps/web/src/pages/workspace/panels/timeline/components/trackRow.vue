<template>
  <div class="trackRow" :class="{ hidden: track.hidden }">
    <div class="trackHeader">
      <span class="trackBadge" aria-hidden="true">{{ trackBadge }}</span>
      <span class="trackName">{{ track.name }}</span>
      <span v-if="track.type === 'subtitle' || track.type === 'text'" class="trackHint"
        :title="track.type === 'subtitle' ? translate('可切换字幕轨，导出为可开关的 MP4 字幕') : translate('烧录进画面，用于标题与下三分之一')">{{
        track.type === 'subtitle' ? translate('可切换') : translate('烧录标题') }}</span>
      <el-button
        v-if="track.type !== 'subtitle' && track.type !== 'text'"
        class="trackAction quiet"
        text
        size="small"
        :aria-label="track.hidden ? translate('显示轨道') : translate('隐藏轨道')"
        :title="track.hidden ? translate('显示轨道') : translate('隐藏轨道')"
        @click="$emit('toggleHidden', track.id)">
        <component :is="track.hidden ? IconEyeOff : IconEye" :size="14" />
      </el-button>
      <el-button
        v-if="track.type === 'audio' || track.type === 'video'"
        class="trackAction"
        text
        size="small"
        :aria-label="track.muted ? translate('取消静音') : translate('静音')"
        :title="track.muted ? translate('取消静音') : translate('静音')"
        @click="$emit('toggleMuted', track.id)">
        <component :is="track.muted ? IconVolumeOff : IconVolume" :size="14" />
      </el-button>
      <el-button
        v-if="track.type === 'subtitle' || track.type === 'text'"
        class="trackAction"
        text
        size="small"
        :aria-label="translate('添加文字片段')"
        :title="translate('添加文字片段')"
        @click="$emit('addTextClip', track.id)">
        <icon-plus :size="14" />
      </el-button>
      <el-button
        v-if="track.type !== 'video'"
        class="trackAction reveal"
        text
        size="small"
        :aria-label="translate('删除轨道')"
        :title="translate('删除轨道')"
        @click="$emit('removeTrack', track.id)">
        <icon-trash :size="14" />
      </el-button>
    </div>
    <div class="trackLane" :style="{ width: `${contentWidth}px` }" @pointerdown="seekLane">
      <clipBlock
        v-for="clip in track.clips"
        :key="clip.id"
        :clip="clip"
        :trackType="track.type"
        :directory="directory"
        :selected="clip.id === selectedClipId"
        :pixelsPerSecond="pixelsPerSecond"
        @select="$emit('selectClip', $event)"
        @move="onMove"
        @editText="$emit('editText', $event)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElButton } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconEye, IconEyeOff, IconPlus, IconTrash, IconVolume, IconVolumeOff } from "@tabler/icons-vue";
import clipBlock from "./clipBlock.vue";
import type { TimelineTrack } from "../timelineTypes";

const props = defineProps<{
  track: TimelineTrack;
  directory: string;
  selectedClipId: string | null;
  pixelsPerSecond: number;
  contentWidth: number;
}>();

const emit = defineEmits<{
  selectClip: [clipId: string];
  moveClip: [clipId: string, timelineStart: number];
  editText: [clipId: string];
  toggleHidden: [trackId: string];
  toggleMuted: [trackId: string];
  removeTrack: [trackId: string];
  addTextClip: [trackId: string];
  seek: [time: number];
}>();

// 类型徽标：一字母标识轨道用途，中性灰，不加彩色。
const trackBadge = computed(() => ({ video: "V", audio: "A", effect: "FX", subtitle: "S", text: "T" }[props.track.type] ?? "?"));

function seekLane(event: PointerEvent) {
  if (event.target !== event.currentTarget) return;
  const lane = event.currentTarget as HTMLElement;
  emit("seek", (event.clientX - lane.getBoundingClientRect().left) / props.pixelsPerSecond);
}

function onMove(clipId: string, timelineStart: number) {
  emit("moveClip", clipId, timelineStart);
}
</script>

<style scoped lang="scss">
.trackRow {
  display: flex;
  height: 72px;
  background: repeating-linear-gradient(90deg, transparent 0, transparent 119px, var(--el-border-color-lighter) 119px, var(--el-border-color-lighter) 120px);
  border-bottom: 1px solid var(--el-border-color-lighter);

  &.hidden {
    opacity: 0.45;
  }

  .trackHeader {
    display: flex;
    // 固定吃满左侧轨道头宽度，内容超出时省略，避免每行被内容撑出不同宽度。
    flex: 0 0 168px;
    width: 168px;
    min-width: 0;
    box-sizing: border-box;
    overflow: hidden;
    align-items: center;
    gap: 2px;
    padding: 0 8px;
    border-right: 1px solid var(--el-border-color-lighter);
    background: var(--el-fill-color-light);

    .trackBadge {
      display: grid;
      flex-shrink: 0;
      place-items: center;
      width: 18px;
      height: 18px;
      color: var(--el-text-color-secondary);
      font-size: var(--fs-caption-2);
      font-weight: 600;
      background: rgb(255 255 255 / 10%);
      border-radius: var(--ui-radius-small);
    }

    // 提示只在悬停 title 里给出，避免把轨道名挤断。
  .trackHint {
    display: none;
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    color: var(--el-text-color-secondary);
    font-size: var(--fs-caption-2);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .trackName {
      flex: 1;
      color: var(--el-text-color-primary);
      min-width: 0;
      overflow: hidden;
      font-size: var(--fs-caption);
      font-weight: 500;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .trackAction {
      width: 24px;
      height: 24px;
      margin: 0;
      padding: 3px;

      // 常驻的只保留开/静音；危险与低频操作悬停行才出现
      &.quiet { opacity: .55; }
      &.reveal { opacity: 0; }
    }

    &:hover .trackAction.reveal { opacity: 1; }
  }

  .trackLane {
    position: relative;
    flex: 0 0 auto;
    min-width: 0;
    overflow: hidden;
    background: var(--el-bg-color);
  }
}
</style>
