<template>
  <el-dialog :modelValue="true" :title="translate('编辑原场景歌词')" width="min(480px, calc(100vw - 32px))" alignCenter appendToBody
    :showClose="phase !== 'applying'" :closeOnClickModal="false" :closeOnPressEscape="phase !== 'applying'"
    @update:modelValue="visible => { if (!visible) emit('close'); }">
    <p v-if="phase === 'loading'" role="status">{{ translate('正在读取原场景…') }}</p>
    <template v-if="scene">
      <p>{{ translate('原曲时码') }} · {{ sourceTimecode(scene.sourceStartMs) }}–{{ sourceTimecode(scene.sourceEndMs) }}</p>
      <el-input v-model="text" type="textarea" :rows="5" :maxlength="2000" showWordLimit :disabled="phase !== 'editing'"
        :aria-label="translate('场景歌词')" />
    </template>
    <p v-if="phase === 'rendering'" role="status">{{ translate('正在渲染新版场景…') }}</p>
    <p v-if="phase === 'applying'" role="status">{{ translate('正在应用新版场景…') }}</p>
    <p v-if="error" class="sceneError" role="alert">{{ error }}</p>
    <template #footer>
      <el-button :disabled="phase === 'applying'" @click="emit('close')">{{ translate('关闭') }}</el-button>
      <el-button type="primary" :loading="phase === 'rendering' || phase === 'applying'"
        :disabled="busy || phase !== 'editing' || !scene || text === scene.text || text.length > 2000" @click="emit('save', text)">
        {{ translate('渲染并应用') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElButton, ElDialog, ElInput } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { formatTime } from "../timelineModel";

export type LyricScene = { id: string; text: string; sourceStartMs: number; sourceEndMs: number };
export type LyricScenePhase = "loading" | "editing" | "rendering" | "applying";

const props = defineProps<{ scene?: LyricScene; phase: LyricScenePhase; busy: boolean; error: string }>();
const emit = defineEmits<{ close: []; save: [text: string] }>();
const text = ref("");
function sourceTimecode(ms: number) {
  return `${formatTime(Math.floor(ms / 1000)).slice(0, -3)}.${String(ms % 1000).padStart(3, "0")}`;
}
watch(() => props.scene, scene => { text.value = scene?.text ?? ""; }, { immediate: true });
</script>

<style scoped>
.sceneError { color: var(--el-color-danger); }
</style>
