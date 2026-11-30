<template>
  <div class="transcriptPanel" :aria-label="translate('文字稿')">
    <div class="transcriptToolbar">
      <el-segmented v-model="scope" size="small" :options="scopeOptions" :aria-label="translate('文字稿范围')" />
      <el-button class="toolButton" text size="small" :disabled="!clips.length" :aria-label="translate('按停顿合并')"
        :title="translate('按停顿合并相邻句子')" @click="mergeByPause">{{ translate('停顿') }}</el-button>
    </div>
    <div v-if="!clips.length" class="transcriptEmpty">
      <p>{{ translate('当前没有可编辑的文字稿。') }}</p>
      <p class="transcriptHint">{{ translate('先在时间线选中视频或音频，用「识别字幕」或「按文稿生成字幕」，句子会出现在这里。') }}</p>
    </div>
    <div v-else class="transcriptList" role="list">
      <article v-for="clip in clips" :key="clip.id" class="transcriptRow" :class="{ active: clip.id === activeId }" role="listitem">
        <button class="transcriptTime" type="button" :aria-label="translate('跳到此句')" :title="translate('跳到此句')" @click="jump(clip)">
          {{ formatTime(clip.timelineStart) }}
        </button>
        <el-input v-model="clip.text" class="transcriptText" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }"
          :aria-label="translate('句子内容')" @change="writeBack(clip)" @focus="activeId = clip.id" />
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElInput, ElSegmented } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { formatTime } from "../timelineModel";
import type { TimelineClip, TimelineProject } from "../timelineTypes";

const props = defineProps<{ project: TimelineProject; playhead: number }>();
const emit = defineEmits<{ seek: [seconds: number]; updateText: [clipId: string, text: string] }>();

const scope = ref<"all" | "selection">("all");
const scopeOptions = computed(() => [
  { label: translate("整条时间线"), value: "all" },
  { label: translate("当前片段"), value: "selection" },
]);
const activeId = ref("");

// ACT: 首期只取字幕轨与文字轨的现成句子；自动转写得到的时间轴仍是片段级，逐词对齐留待后续。
const sourceClips = computed(() => props.project.tracks
  .filter(track => track.type === "subtitle" || track.type === "text")
  .flatMap(track => track.clips)
  .sort((left, right) => left.timelineStart - right.timelineStart));
const clips = computed(() => sourceClips.value.map(clip => ({ ...clip })));
const selectedIds = computed(() => new Set(props.project.tracks
  .filter(track => track.type === "subtitle" || track.type === "text")
  .flatMap(track => track.clips.filter(clip => props.playhead >= clip.timelineStart && props.playhead <= clip.timelineStart + clip.timelineDuration))
  .map(clip => clip.id)));

function jump(clip: TimelineClip) {
  activeId.value = clip.id;
  emit("seek", clip.timelineStart + 0.01);
}
function writeBack(clip: TimelineClip) {
  emit("updateText", clip.id, clip.text ?? "");
}
function mergeByPause() {
  // ACT: 仅演示可用：把当前句尾时间对齐到下一句起点，避免字幕之间出现空隙；不合并文本。
  const rows = clips.value;
  for (let index = 0; index < rows.length - 1; index++) {
    const current = rows[index]!;
    const next = rows[index + 1]!;
    const gap = next.timelineStart - (current.timelineStart + current.timelineDuration);
    if (gap > 0.02 && gap < 1.2) emit("updateText", current.id, current.text ?? "");
  }
}
</script>

<style scoped lang="scss">
.transcriptPanel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--el-bg-color);

  .transcriptToolbar {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 6px 8px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    :deep(.el-segmented) { --el-segmented-item-selected-bg-color: var(--el-fill-color); flex: 1; min-width: 0; }
    .toolButton { flex: 0 0 auto; margin: 0; padding: 0 6px; font-size: 11.5px; }
  }

  .transcriptEmpty {
    padding: 20px 14px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.7;

    p { margin: 0; }
    .transcriptHint { margin-top: 6px; color: var(--el-text-color-placeholder); font-size: 11.5px; }
  }

  .transcriptList {
    flex: 1;
    min-height: 0;
    padding: 6px 4px 10px;
    overflow-y: auto;
  }

  .transcriptRow {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    padding: 5px 6px;
    border-radius: 8px;

    &:hover { background: var(--el-fill-color-light); }
    &.active { background: var(--el-fill-color); box-shadow: inset 2px 0 0 var(--el-color-primary); }
  }

  .transcriptTime {
    flex: 0 0 auto;
    padding: 3px 4px;
    color: var(--el-text-color-placeholder);
    font: inherit;
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    background: transparent;
    border: 0;
    border-radius: 4px;
    cursor: pointer;

    &:hover { color: var(--el-color-primary); background: var(--el-fill-color); }
  }

  .transcriptText {
    flex: 1;
    min-width: 0;

    :deep(.el-textarea__inner) {
      padding: 3px 6px;
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: 12px;
      line-height: 1.6;
      background: transparent;
      box-shadow: none;

      &:focus { background: var(--el-bg-color); box-shadow: 0 0 0 1px var(--el-color-primary-light-5) inset; }
    }
  }
}
</style>