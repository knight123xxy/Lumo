<template>
  <el-dialog v-model="visible" :title="translate('动效风格')" width="min(720px, calc(100vw - 32px))" alignCenter appendToBody class="styleLibraryDialog" destroyOnClose>
    <div v-if="card" class="styleDetail">
      <div class="detailHero" :style="{ background: coverGradient(card) }">
        <img v-if="card.cover && !coverFailed" :src="card.cover" :alt="card.name" @error="coverFailed = true" />
        <div v-else class="heroFallback"><strong>{{ card.name }}</strong><em>{{ translate('预览待补') }}</em></div>
      </div>
      <div class="detailMeta">
        <h3 class="detailName">{{ card.name }}</h3>
        <div class="detailTags">
          <el-tag size="small" effect="plain">{{ card.group }}</el-tag>
          <el-tag size="small" type="info" effect="plain">{{ card.source === "ai" ? translate("AI 提示词") : translate("lemo 渲染") }}</el-tag>
          <el-tag v-if="card.needsImage" size="small" type="warning" effect="plain">{{ translate("需先生成参考图") }}</el-tag>
        </div>
        <p v-if="card.summary" class="detailText">{{ card.summary }}</p>
        <dl class="detailFacts">
          <template v-if="card.essence"><dt>{{ translate('风格要点') }}</dt><dd>{{ plainText(card.essence) }}</dd></template>
          <template v-if="card.use"><dt>{{ translate('适合场景') }}</dt><dd>{{ plainText(card.use) }}</dd></template>
          <template v-if="card.mood"><dt>{{ translate('氛围') }}</dt><dd>{{ plainText(card.mood) }}</dd></template>
          <dt>{{ translate('建议规格') }}</dt>
          <dd>{{ card.source === "ai"
            ? translate('生成提示词后由 AI 生图/生视频：时长与画幅在提示词里指定（AI 风格不直接出片）')
            : translate('由 lemo 引擎直接渲染：建议 3-10 秒、16:9 或 9:16') }}</dd>
        </dl>
        <label class="promptLabel" for="styleLibraryPrompt">{{ translate('提示词模板（可直接改）') }}</label>
        <el-input id="styleLibraryPrompt" v-model="promptDraft" type="textarea" :rows="7" resize="vertical" :aria-label="translate('提示词模板')" />
        <p class="promptHint">{{ placeholderHint }}</p>
      </div>
    </div>
    <template #footer>
      <div class="detailFooter">
        <el-button @click="visible = false">{{ translate('关闭') }}</el-button>
        <el-button type="primary" @click="useStyle">{{ translate('使用风格') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { translate } from "@lumo/i18n/vue";
import { buildCardConstraint, buildStylePrompt, coverGradient, type StyleCard } from "./styleCatalog";

const props = defineProps<{ card?: StyleCard }>();
const emit = defineEmits<{ use: [payload: { prompt: string; style: { name: string; constraint: string } }] }>();
const visible = defineModel<boolean>({ default: false });
const promptDraft = ref("");
// ACT：提示文案里有 {{xxx}}，不能直接写在模板插值里（会被 Vue 当成嵌套插值导致构建失败）。
const placeholderHint = translate("{{xxx}} 里是占位符，改成你的文案即可；发送前还能继续改。");
const coverFailed = ref(false);

watch([visible, () => props.card], ([open, card]) => {
  if (!open) return;
  coverFailed.value = false;
  promptDraft.value = card ? buildStylePrompt(card) : "";
});

function plainText(text: string) {
  return text.replace(/\*\*/g, "").replace(/^[-•]\s*/gm, "").trim();
}

function useStyle() {
  const card = props.card;
  if (!card) return;
  emit("use", { prompt: promptDraft.value.trim(), style: { name: card.name, constraint: buildCardConstraint(card) } });
  visible.value = false;
}
</script>

<style scoped lang="scss">
.styleDetail {
  display: grid;
  grid-template-columns: minmax(0, 280px) minmax(0, 1fr);
  gap: 18px;

  @media (max-width: 640px) {
    grid-template-columns: minmax(0, 1fr);
  }

  .detailHero {
    position: relative;
    overflow: hidden;
    height: 170px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius);
    background-size: cover;
    background-position: center;

    img { display: block; width: 100%; height: 100%; object-fit: cover; }

    .heroFallback {
      display: grid;
      height: 100%;
      place-content: center;
      gap: 6px;
      color: #fff;
      text-align: center;

      strong { font-size: var(--fs-body); }
      em { font-style: normal; font-size: var(--fs-caption-2); opacity: .8; }
    }
  }

  .detailMeta {
    min-width: 0;

    .detailName { margin: 0 0 8px; color: var(--el-text-color-primary); font-size: var(--fs-title-sm); font-weight: 600; }
    .detailTags { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .detailText { margin: 0 0 10px; color: var(--el-text-color-regular); font-size: var(--fs-body-sm); line-height: 1.7; }

    .detailFacts {
      display: grid;
      grid-template-columns: 72px minmax(0, 1fr);
      gap: 6px 10px;
      margin: 0 0 12px;
      font-size: var(--fs-body-sm);

      dt { color: var(--el-text-color-secondary); }
      dd { margin: 0; color: var(--el-text-color-regular); line-height: 1.6; }
    }

    .promptLabel { display: block; margin-bottom: 6px; color: var(--el-text-color-primary); font-size: var(--fs-body-sm); }
    .promptHint { margin: 6px 0 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption-2); }
  }
}

.detailFooter { display: flex; justify-content: flex-end; gap: 8px; }
</style>
