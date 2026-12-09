<template>
  <div class="historyPanel" :aria-label="translate('撤销历史')">
    <div class="historyToolbar">
      <span class="historyCount">{{ translate('最近') }} {{ steps.length }} {{ translate('步') }}</span>
      <el-button class="toolButton" text size="small" :disabled="!steps.length" @click="emit('clear')">{{ translate('清空') }}</el-button>
    </div>
    <div v-if="!steps.length" class="historyEmpty">
      <p>{{ translate('还没有编辑记录。') }}</p>
      <p class="historyHint">{{ translate('裁切、变速、音量、字幕与停顿处理都会记录在这里，可按步骤回退。') }}</p>
    </div>
    <ol v-else class="historyList" reversed>
      <li v-for="step in ordered" :key="step.id" class="historyRow" :class="{ current: step.id === currentId }">
        <button class="historyJump" type="button" :aria-label="translate('回退到这一步之前')" :title="translate('回退到这一步之前')" @click="emit('jump', step.id)">
          <span class="historyLabel">{{ translate(step.label) }}</span>
          <span class="historyTime">{{ timeLabel(step.at) }}</span>
        </button>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElButton } from "element-plus";
import { translate } from "@lumo/i18n/vue";

const props = defineProps<{ steps: { id: string; label: string; at: number }[] }>();
const emit = defineEmits<{ jump: [stepId: string]; clear: [] }>();

// 最新一步在最上，便于直接回退；currentId 标记可回退到的最新位置。
const ordered = computed(() => [...props.steps].reverse());
const currentId = computed(() => props.steps.at(-1)?.id ?? "");

function timeLabel(at: number) {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}`;
}
</script>

<style scoped lang="scss">
.historyPanel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--el-bg-color);

  .historyToolbar {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    .historyCount { color: var(--el-text-color-placeholder); font-size: var(--fs-caption-2); }
    .toolButton { margin: 0; padding: 0 6px; font-size: var(--fs-caption); }
  }

  .historyEmpty {
    padding: 20px 14px;
    color: var(--el-text-color-secondary);
    font-size: var(--fs-caption);
    line-height: 1.7;

    p { margin: 0; }
    .historyHint { margin-top: 6px; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); }
  }

  .historyList {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 4px 0 10px;
    overflow-y: auto;
    list-style: none;
  }

  .historyRow {
    position: relative;
    padding: 0 6px 0 18px;

    &::before {
      content: "";
      position: absolute;
      inset-block-start: 14px;
      inset-inline-start: 8px;
      width: 5px;
      height: 5px;
      background: var(--el-border-color);
      border-radius: 50%;
    }

    &.current::before { background: var(--el-color-primary); box-shadow: 0 0 0 3px var(--el-color-primary-light-8); }
  }

  .historyJump {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    padding: 5px 6px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: var(--fs-caption);
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius);
    cursor: pointer;

    &:hover { background: var(--el-fill-color-light); color: var(--el-text-color-primary); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
  }

  .historyLabel { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .historyTime { flex: 0 0 auto; color: var(--el-text-color-placeholder); font-size: var(--fs-caption-2); font-variant-numeric: tabular-nums; }
}
</style>