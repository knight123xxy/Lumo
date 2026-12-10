<template>
  <div class="transcriptPanel" :aria-label="translate('文字稿')">
    <div class="transcriptToolbar">
      <el-popover trigger="click" placement="bottom-start" :width="260" popper-class="pausePopper">
        <template #reference>
          <button class="toolChip" type="button" :aria-label="translate('停顿')" :title="translate('停顿')" :disabled="!sentences.length">
            <icon-clock :size="14" aria-hidden="true" />
            <span>{{ translate('停顿') }}</span>
          </button>
        </template>
        <div class="pausePanel">
          <span class="pauseTitle">{{ translate('停顿时长') }}</span>
          <div class="pauseValue">
            <el-slider v-model="pauseSeconds" :min="0" :max="1.2" :step="0.05" :showTooltip="false" />
            <em>{{ pauseSeconds.toFixed(2) }}s</em>
          </div>
          <p class="pauseHint">{{ translate('设置整段口播的停顿时长。较长的停顿压缩到这个长度，较短的从原始录音恢复。') }}</p>
          <el-button type="primary" class="pauseApply" :loading="busy" :disabled="!sentences.length" @click="applyPause">{{ translate('应用') }}</el-button>
        </div>
      </el-popover>

      <el-dropdown trigger="click" placement="bottom-start" @command="viewMode = $event">
        <button class="toolChip" type="button" :aria-label="translate('视图')" :title="translate('视图')">
          <span>{{ translate(viewMode === 'paragraph' ? '段落视图' : '片段视图') }}</span>
          <icon-chevron-down :size="12" aria-hidden="true" />
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="paragraph"><span class="viewItem" :class="{ on: viewMode === 'paragraph' }">{{ translate('段落视图') }}</span></el-dropdown-item>
            <el-dropdown-item command="fragment"><span class="viewItem" :class="{ on: viewMode === 'fragment' }">{{ translate('片段视图') }}</span></el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>

      <span class="toolbarSpacer" />

      <el-dropdown trigger="click" placement="bottom-end" @command="trackId = $event">
        <button class="toolChip" type="button" :aria-label="translate('选择轨道')" :title="translate('选择轨道')">
          <span>{{ trackLabel }}</span>
          <icon-chevron-down :size="12" aria-hidden="true" />
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-for="item in trackChoices" :key="item.id" :command="item.id">
              <span class="viewItem" :class="{ on: currentTrack?.id === item.id }">{{ trackShort(item.label) }}</span>
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>

    <div v-if="!sentences.length" class="transcriptEmpty">
      <p>{{ translate('当前轨道还没有文字稿。') }}</p>
      <p class="transcriptHint">{{ translate('先识别字幕，或在时间线上添加文字片段，句子会出现在这里。') }}</p>
    </div>

    <div v-else-if="viewMode === 'paragraph'" class="transcriptParagraph">
      <p class="paragraphText">
        <span v-for="sentence in sentences" :key="sentence.id" class="paragraphSentence"
          :class="{ active: sentence.id === activeId, muted: !sentence.text.trim() }" role="button" tabindex="0"
          :title="translate('点击跳到该句')" @click="jump(sentence)" @keydown.enter="jump(sentence)">{{ sentence.text.trim() || translate('（空句）') }}</span>
      </p>
      <p class="paragraphHint">{{ translate('点击任意句子可跳到对应时间点；切到片段视图可以逐句改字。') }}</p>
    </div>

    <div v-else class="transcriptList" role="list">
      <article v-for="sentence in sentences" :key="sentence.id" class="transcriptRow" :class="{ active: sentence.id === activeId }" role="listitem">
        <span class="rowHandle" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>
        <el-input v-model="sentence.text" class="transcriptText" type="textarea" :autosize="{ minRows: 1, maxRows: 5 }"
          :aria-label="translate('句子内容')" @change="writeBack(sentence)" @focus="activeId = sentence.id" />
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElInput, ElPopover, ElSlider } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconChevronDown, IconClock } from "@tabler/icons-vue";
import type { TimelineClip, TimelineProject } from "../timelineTypes";

const props = defineProps<{ project: TimelineProject; playhead: number; busy?: boolean }>();
const emit = defineEmits<{
  seek: [seconds: number];
  updateText: [clipId: string, text: string];
  applyPause: [seconds: number];
}>();

type ViewMode = "paragraph" | "fragment";
const viewMode = ref<ViewMode>("paragraph");
const pauseSeconds = ref(0.25);
const activeId = ref("");
const trackId = ref("");

// 只列带文字的轨道；未选择时回落到字幕轨，再回落到文字轨。
const trackChoices = computed(() => props.project.tracks
  .filter(track => track.type === "subtitle" || track.type === "text")
  .map(track => ({ id: track.id, label: track.name })));
const currentTrack = computed(() => props.project.tracks.find(track => track.id === trackId.value)
  ?? props.project.tracks.find(track => track.type === "subtitle")
  ?? props.project.tracks.find(track => track.type === "text"));
// 顶栏只显示轨道短代号（如 A1、V1），完整名称放 title。
const trackShort = (name?: string) => name?.match(/[AVST]\d+$/)?.[0] ?? name ?? "";
const trackLabel = computed(() => trackShort(currentTrack.value?.name) || translate("选择轨道"));

// ACT: 首期以字幕轨与文字轨的现成句子为准；逐词对齐要等转写接口恢复后再做。
const sentences = computed<TimelineClip[]>(() => (currentTrack.value?.clips ?? [])
  .slice()
  .sort((left, right) => left.timelineStart - right.timelineStart));

defineExpose({ selectedSentence: computed(() => sentences.value.find(sentence => sentence.id === activeId.value)) });

function jump(sentence: TimelineClip) {
  activeId.value = sentence.id;
  emit("seek", sentence.timelineStart + 0.01);
}
function writeBack(sentence: TimelineClip) {
  emit("updateText", sentence.id, sentence.text ?? "");
}
function applyPause() {
  emit("applyPause", pauseSeconds.value);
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
    gap: 4px;
    align-items: center;
    padding: 6px 8px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    .toolbarSpacer { flex: 1; }

    .toolChip {
      display: inline-flex;
      gap: 4px;
      align-items: center;
      height: 26px;
      padding: 0 8px;
      color: var(--el-text-color-regular);
      font: inherit;
      font-size: var(--fs-caption);
      white-space: nowrap;
      background: transparent;
      border: 0;
      border-radius: var(--ui-radius);
      cursor: pointer;

      &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
      &:disabled { opacity: .4; cursor: not-allowed; }
    }
  }

  .transcriptEmpty {
    padding: 20px 14px;
    color: var(--el-text-color-secondary);
    font-size: var(--fs-caption);
    line-height: 1.7;

    p { margin: 0; }
    .transcriptHint { margin-top: 6px; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); }
  }

  // 段落视图：连续成段，句子可点，当前句高亮。
  .transcriptParagraph {
    flex: 1;
    min-height: 0;
    padding: 16px 14px;
    overflow-y: auto;

    .paragraphText { margin: 0; color: var(--el-text-color-primary); font-size: var(--fs-label); line-height: 2; }

    .paragraphSentence {
      border-radius: var(--ui-radius-small);
      cursor: pointer;

      &:hover { background: var(--el-fill-color); }
      &.active { color: var(--color-accent); background: var(--el-color-primary-light-9); box-shadow: 0 0 0 2px var(--el-color-primary-light-9); }
      &.muted { color: var(--el-text-color-placeholder); }
    }

    .paragraphHint { margin: 16px 0 0; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); line-height: 1.6; }
  }

  // 片段视图：一句一行，左侧拖拽点阵。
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
    padding: 4px 6px 4px 2px;
    border-radius: var(--ui-radius);

    &:hover { background: var(--el-fill-color-light); }
    &.active { background: var(--el-fill-color); }
  }

  .rowHandle {
    display: grid;
    flex: 0 0 auto;
    grid-template-columns: repeat(2, 3px);
    gap: 3px;
    padding: 7px 2px;
    cursor: grab;

    i { width: 3px; height: 3px; background: var(--el-border-color); border-radius: 50%; }
  }

  .transcriptText {
    flex: 1;
    min-width: 0;

    :deep(.el-textarea__inner) {
      padding: 2px 4px;
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: var(--fs-label);
      line-height: 1.6;
      background: transparent;
      box-shadow: none;

      &:focus { background: var(--el-bg-color); box-shadow: 0 0 0 1px var(--el-color-primary-light-5) inset; }
    }
  }
}

.el-dropdown-menu__item .viewItem {
  display: inline-flex;
  gap: 7px;
  align-items: center;

  // 当前项用实心圆点标记，与媒体池菜单保持一致。
  &.on::before { content: ""; width: 6px; height: 6px; background: var(--color-accent); border-radius: 50%; }
}

:global(.pausePopper) {
  padding: 12px !important;
  border-radius: var(--ui-radius-large) !important;

  .pausePanel { display: flex; flex-direction: column; gap: 8px; }
  .pauseTitle { color: var(--el-text-color-primary); font-size: var(--fs-title-sm); font-weight: 600; }
  .pauseValue {
    display: flex;
    gap: 10px;
    align-items: center;

    em { color: var(--el-text-color-regular); font-size: var(--fs-caption); font-style: normal; font-variant-numeric: tabular-nums; }
  }
  .pauseHint { margin: 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption); line-height: 1.6; }
  .pauseApply { width: 100%; }
}
</style>