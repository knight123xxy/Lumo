<template>
  <el-dialog :model-value="modelValue" :title="translate('编辑供应商代码')" width="min(760px, calc(100vw - 32px))" align-center append-to-body :close-on-click-modal="false"
    @update:model-value="emit('update:modelValue', $event)">
    <p class="codeHint">{{ translate('直接编辑该供应商的配置（JSON）。id 不可修改；保存后立即生效。') }}</p>
    <el-input v-model="draft" type="textarea" :rows="18" spellcheck="false" class="codeInput" :aria-label="translate('供应商配置 JSON')" />
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon class="codeError" />
    <template #footer>
      <el-button @click="close">{{ translate('取消') }}</el-button>
      <el-button type="primary" :loading="saving" :disabled="!provider" @click="save">{{ translate('保存') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { translate } from "@lumo/i18n/vue";
import { saveSettings, type CustomProvider } from "@/stores/settings";

const props = defineProps<{ modelValue: boolean; provider?: CustomProvider }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean]; saved: [] }>();
const draft = ref("");
const error = ref("");
const saving = ref(false);

watch(() => [props.modelValue, props.provider] as const, ([open, provider]) => {
  if (!open || !provider) return;
  error.value = "";
  draft.value = JSON.stringify(provider, null, 2);
}, { immediate: true });

function close() {
  emit("update:modelValue", false);
}

async function save() {
  const provider = props.provider;
  if (!provider || saving.value) return;
  let parsed: CustomProvider;
  try {
    parsed = JSON.parse(draft.value) as CustomProvider;
  } catch (cause) {
    error.value = `${translate("JSON 格式不正确")}：${cause instanceof Error ? cause.message : String(cause)}`;
    return;
  }
  if (!parsed || typeof parsed !== "object" || parsed.id !== provider.id) {
    error.value = translate("id 不可修改；请保持与原供应商一致");
    return;
  }
  if (typeof parsed.label !== "string" || !parsed.label.trim() || !Array.isArray(parsed.models) || !parsed.models.length) {
    error.value = translate("label 与 models 不能为空");
    return;
  }
  saving.value = true;
  error.value = "";
  try {
    await saveSettings(settings => {
      const current = Array.isArray(settings.customProviders) ? settings.customProviders : [];
      return { customProviders: current.map(item => item?.id === provider.id ? parsed : item) };
    });
    emit("saved");
    close();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped lang="scss">
.codeHint { margin: 0 0 8px; font-size: var(--fs-caption); color: var(--el-text-color-secondary); }
.codeInput :deep(textarea) { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.6; }
.codeError { margin-top: 8px; }
</style>
