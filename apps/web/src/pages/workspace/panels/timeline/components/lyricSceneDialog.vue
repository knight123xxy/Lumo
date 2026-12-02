<template>
  <el-dialog :modelValue="true" :title="readOnly ? translate('查看科普原场景') : translate('编辑原场景歌词')"
    width="min(480px, calc(100vw - 32px))" alignCenter appendToBody
    :showClose="phase !== 'applying'" :closeOnClickModal="false" :closeOnPressEscape="phase !== 'applying'"
    @update:modelValue="visible => { if (!visible) emit('close'); }">
    <p v-if="phase === 'loading'" role="status">{{ translate('正在读取原场景…') }}</p>
    <template v-if="scene">
      <p>{{ translate('原曲时码') }} · {{ sourceTimecode(scene.sourceStartMs) }}–{{ sourceTimecode(scene.sourceEndMs) }}</p>
      <el-input v-model="text" type="textarea" :rows="5" :maxlength="2000" showWordLimit :disabled="phase !== 'editing'"
        :aria-label="translate('场景歌词')" />
    </template>
    <div v-if="filmScene" class="filmScene">
      <p>{{ translate('分镜时码') }} · {{ sourceTimecode(filmScene.startMs) }}–{{ sourceTimecode(filmScene.endMs) }}</p>
      <h3>{{ translate('分镜画面') }}</h3>
      <p>{{ filmScene.visual }}</p>
      <p v-if="filmScene.text">{{ translate('画面文字') }} · {{ filmScene.text }}</p>
      <template v-if="filmScene.script.length">
        <h3>{{ translate('相关脚本') }}</h3>
        <ol>
          <li v-for="line in filmScene.script" :key="line.id">
            <p>{{ line.narration }}</p>
            <p v-if="line.onScreen">{{ translate('画面文字') }} · {{ line.onScreen }}</p>
          </li>
        </ol>
      </template>
    </div>
    <p v-if="phase === 'rendering'" role="status">{{ translate('正在渲染新版场景…') }}</p>
    <p v-if="phase === 'applying'" role="status">{{ translate('正在应用新版场景…') }}</p>
    <p v-if="error" class="sceneError" role="alert">{{ error }}</p>
    <template #footer>
      <el-button :disabled="phase === 'applying'" @click="emit('close')">{{ translate('关闭') }}</el-button>
      <el-button v-if="readOnly && canReferFilmScene && filmScene && phase === 'editing'" type="primary" @click="emit('referFilmScene')">
        {{ translate('回到对话细改') }}
      </el-button>
      <el-button v-if="readOnly && filmScene" :disabled="busy || phase !== 'editing'" @click="emit('applyFilmScene')">
        {{ translate('应用当前成片中的新版镜头') }}
      </el-button>
      <el-button v-if="!readOnly" type="primary" :loading="phase === 'rendering' || phase === 'applying'"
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
export type FilmScene = {
  id: string;
  startMs: number;
  endMs: number;
  visual: string;
  text?: string;
  script: { id: string; narration: string; onScreen?: string }[];
};

const props = defineProps<{
  scene?: LyricScene;
  filmScene?: FilmScene;
  readOnly: boolean;
  canReferFilmScene?: boolean;
  phase: LyricScenePhase;
  busy: boolean;
  error: string;
}>();
const emit = defineEmits<{ close: []; save: [text: string]; referFilmScene: []; applyFilmScene: [] }>();
const text = ref("");
function sourceTimecode(ms: number) {
  return `${formatTime(Math.floor(ms / 1000)).slice(0, -3)}.${String(ms % 1000).padStart(3, "0")}`;
}
watch(() => props.scene, scene => { text.value = scene?.text ?? ""; }, { immediate: true });
</script>

<style scoped>
.filmScene {
  max-height: 55vh;
  overflow: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.sceneError { color: var(--el-color-danger); }
</style>
