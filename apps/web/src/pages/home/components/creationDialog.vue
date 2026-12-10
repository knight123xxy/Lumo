<template>
  <el-dialog v-model="visible" :title="translate('新建项目')"
    width="min(440px, calc(100vw - 32px))" alignCenter appendToBody
    :showClose="!busy" :closeOnClickModal="!busy" :closeOnPressEscape="!busy">
    <div class="creationOptions">
      <button class="modeOption" type="button" :disabled="busy" @click="emit('select', 'canvas')">
        <span class="modeIcon"><icon-vector :size="18" aria-hidden="true" /></span>
        <span>{{ translate('画布项目') }}</span>
        <icon-chevron-right class="modeArrow" :size="15" aria-hidden="true" />
      </button>
      <button class="modeOption" type="button" :disabled="busy" @click="emit('select', 'edit')">
        <span class="modeIcon"><icon-movie :size="18" aria-hidden="true" /></span>
        <span>{{ translate('剪辑项目') }}</span>
        <icon-chevron-right class="modeArrow" :size="15" aria-hidden="true" />
      </button>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";
import { IconChevronRight, IconMovie, IconVector } from "@tabler/icons-vue";
import type { ProjectMode } from "@/stores/workspace";

const visible = defineModel<boolean>({ required: true });
defineProps<{ busy?: boolean }>();
const emit = defineEmits<{ select: [mode: ProjectMode] }>();
</script>

<style scoped lang="scss">
.creationOptions {
  // 两个落点横向并排，一眼可选；原先竖排像列表，容易被当成步骤。
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;

  .modeOption {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 8px;
    min-height: 92px;
    padding: 12px;
    color: var(--el-text-color-primary);
    background: var(--el-bg-color-overlay);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius);
    font: inherit;
    text-align: start;
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-fill-color-light); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); }
    &:disabled { opacity: .55; cursor: default; }

    .modeIcon {
      display: grid;
      place-items: center;
      width: 30px;
      height: 30px;
      border-radius: var(--radius-md);
      background: var(--el-fill-color-light);
    }

    .modeArrow { display: none; }
  }
}
</style>
