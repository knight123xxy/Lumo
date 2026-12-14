<template>
  <div class="modelPopover">
    <el-popover
      v-model:visible="visible"
      trigger="click"
      placement="top-start"
      :width="340"
      :offset="10"
      :showArrow="false"
      popperClass="agentModelPopover"
      :popperStyle="{ padding: '20px', maxWidth: 'calc(100vw - 24px)' }">
      <template #reference>
        <el-button class="modelButton" text :disabled="disabled" aria-label="模型与思考强度设置">
          <modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :size="14" />
          <modelLabel class="modelName" :label="selectedModelChoice ? modelName(selectedModelChoice) : '选择模型'" :providerId="showReasoning ? selectedModelChoice?.providerId : undefined" />
          <template v-if="showReasoning && reasoningLevels.length">
            ·
            <span class="reasoningLabel">{{ reasoningLabel }}</span>
          </template>
          <component :is="visible ? IconChevronUp : IconChevronDown" :size="14" aria-hidden="true" />
        </el-button>
      </template>
      <el-form class="modelOptions" labelPosition="top">
        <el-form-item label="模型">
          <el-select :modelValue="selectedModelChoice ? selectedModel : ''" filterable :disabled="disabled" :teleported="false" placeholder="选择模型" aria-label="选择模型" :noDataText="desktopAccountUser ? '平台尚未发布文本模型，请联系管理员' : '请先在设置中添加模型'" @update:modelValue="selectedModel = $event" @change="reasoningEffort = ''">
            <template #prefix><modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :size="18" /></template>
            <template #label="{ label }"><modelLabel :label="label" :providerId="showReasoning ? selectedModelChoice?.providerId : undefined" /></template>
            <template v-if="!modelChoices.length && !desktopAccountUser && !multiTenantEnabled && !lumoAccountToken && openSettingsPanel" #empty>
              <modelLoginGuide @login="visible = false" />
            </template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option v-for="model in provider.models" :key="model.value" :label="modelName(model)" :value="model.value">
                <div class="modelOption">
                  <modelIcon :model="model.modelId" :size="16" />
                  <modelLabel class="modelOptionLabel" :label="modelName(model)" :providerId="showReasoning ? provider.id : undefined" />
                  <!-- ACT(task-92)：标出计费来源——平台模型扣 Lumo 余额，自建渠道走本地 Key -->
                  <span class="modelBilling">{{ provider.id === 'multiTenant' ? translate('Lumo 余额') : translate('本地 Key') }}</span>
                   <span v-if="showDiscount && provider.id === 'multiTenant'" class="modelDiscount">
                     {{ discountLabel(model) }}
                   </span>
                </div>
              </el-option>
            </el-option-group>
          </el-select>
        </el-form-item>
        <el-form-item v-if="showReasoning && reasoningLevels.length" label="思考强度">
          <div class="reasoningSettings">
            <div class="reasoningGrid" role="radiogroup" aria-label="思考强度" :aria-describedby="`${reasoningId}Hint`" :style="{ gridTemplateColumns: `repeat(${reasoningColumns}, minmax(0, 1fr))` }">
              <label v-for="option in reasoningOptions" :key="option.value" class="reasoningOption">
                <input v-model="reasoningEffort" type="radio" :name="reasoningId" :value="option.value" :disabled="disabled" />
                <span class="reasoningOptionLabel">{{ option.label }}</span>
              </label>
            </div>
            <div :id="`${reasoningId}Hint`" class="reasoningHint">默认由模型决定</div>
          </div>
        </el-form-item>
      </el-form>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, useId, watch } from "vue";
import { IconChevronDown, IconChevronUp } from "@tabler/icons-vue";
import { t, translate } from "@lumo/i18n/vue";
import { modelIcon } from "@lumo/model-icons";
import { useNodeModelSelection } from "@lumo/nodes-scaffold/nodeAi";
import modelLabel from "@lumo/node-shared/modelLabel";
import type { ThinkingLevel } from "@lumo/server/modelReasoning";
import { modelChoices, multiTenantEnabled, refreshModelChoices, lumoAccountToken } from "@/stores/settings";
import modelLoginGuide from "./modelLoginGuide.vue";
import { desktopAccountUser } from "@/lib/lumoAccountService";
import { getDefaultModelKey } from "./settings/panels/model/defaultModels";

const selectedModel = defineModel<string>({ default: "" });
const reasoningEffort = defineModel<string>("reasoningEffort", { default: "" });
// ACT: 折扣与思考强度分开控制——首页只要折扣，不暴露推理档位。
const props = withDefaults(defineProps<{ active?: boolean; disabled?: boolean; showReasoning?: boolean; showDiscount?: boolean }>(), { active: true, disabled: false, showReasoning: true, showDiscount: false });
const visible = ref(false);
const openSettingsPanel = inject<(id: string) => void>("openSettingsPanel");
const reasoningId = useId();
const reasoningLabels: Record<ThinkingLevel, string> = { off: "关闭", minimal: "最小", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高" };
const selectedModelChoice = useNodeModelSelection(modelChoices, selectedModel);
function discountLabel(model: (typeof modelChoices.value)[number]) {
  if (model.discountPercent == null) return model.priceLabel || "";
  if (model.discountPercent === 100) return translate("原价");
  return `${Number((model.discountPercent / 100).toFixed(2))}x`;
}
function modelName(model: (typeof modelChoices.value)[number]) {
  if (props.showReasoning) return model.label;
  if (model.displayName) return model.displayName;
  // 兼容仍把价格拼进标签的旧目录。
  const suffix = model.priceLabel ? ` · ${model.priceLabel}` : "";
  return suffix && model.label.endsWith(suffix) ? model.label.slice(0, -suffix.length) : model.label;
}
const modelGroups = computed(() => {
  const groups = new Map<string, { id: string; label: string; models: Array<(typeof modelChoices.value)[number]> }>();
  for (const model of modelChoices.value) {
    const group = groups.get(model.providerId);
    if (group) group.models.push(model);
    else groups.set(model.providerId, { id: model.providerId, label: model.providerId === "multiTenant" ? translate("Lumo") : model.providerLabel, models: [model] });
  }
  return [...groups.values()];
});
const reasoningLevels = computed(() => selectedModelChoice.value?.reasoningLevels ?? []);
const reasoningOptions = computed(() => [{ label: "默认", value: "" }, ...reasoningLevels.value.map(value => ({ label: reasoningLabels[value], value }))]);
const reasoningColumns = computed(() => Math.min(4, reasoningOptions.value.length > 4 ? Math.ceil(reasoningOptions.value.length / 2) : reasoningOptions.value.length));
const reasoningLabel = computed(() => reasoningOptions.value.find(item => item.value === reasoningEffort.value)?.label ?? "默认");

watch(modelChoices, items => {
  if (!selectedModel.value || !selectedModelChoice.value) selectedModel.value = getDefaultModelKey("text", items);
}, { immediate: true });
watch([() => selectedModelChoice.value?.reasoningLevels, reasoningEffort], ([levels, effort]) => {
  if (levels && effort && !levels.includes(effort as ThinkingLevel)) reasoningEffort.value = "";
}, { immediate: true, flush: "post" });
watch(() => !props.active || props.disabled, close => { if (close) visible.value = false; });
watch(visible, value => { if (value) void refreshModelChoices().catch(() => {}); });
</script>

<style lang="scss">
.modelPopover {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;

  .modelButton {
    max-width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    color: var(--el-text-color-regular);

    > span {
      display: flex;
      gap: 6px;
      min-width: 0;
    }
    svg {
      flex-shrink: 0;
    }

    .reasoningLabel {
      flex-shrink: 0;
      color: var(--el-text-color-secondary);
      font-size: var(--fs-caption);
    }

    .modelName {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
    }
  }
}

.agentModelPopover {
  .modelOptions {
    .el-form-item {
      margin-bottom: 20px;

      &:last-child {
        margin-bottom: 0;
      }
      .el-form-item__label {
        margin-bottom: 8px;
        font-weight: 500;
        color: var(--el-text-color-primary);
      }
      .el-select {
        width: 100%;

        .modelOption {
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;

          .modelBilling {
    flex-shrink: 0;
    padding: 1px 6px;
    color: var(--el-text-color-secondary);
    font-size: 10px;
    line-height: 16px;
    background: var(--el-fill-color-light);
    border-radius: 999px;
  }

  .modelOptionLabel {
            flex: 1;
          }

          .modelDiscount {
            flex-shrink: 0;
            color: var(--el-text-color-secondary);
            font-size: var(--fs-caption);
            font-variant-numeric: tabular-nums;
          }
        }
      }
      .reasoningSettings {
        width: 100%;

        .reasoningGrid {
          display: grid;
          gap: 6px;

          .reasoningOption {
            position: relative;
            min-width: 0;

            input {
              position: absolute;
              width: 1px;
              height: 1px;
              overflow: hidden;
              clip-path: inset(50%);

              &:checked + .reasoningOptionLabel {
                border-color: var(--el-color-primary-light-5);
                background: var(--el-color-primary-light-9);
                color: var(--el-color-primary);
                font-weight: 600;
              }
              &:focus-visible + .reasoningOptionLabel {
                outline: 2px solid var(--el-color-primary);
                outline-offset: 2px;
              }
              &:disabled + .reasoningOptionLabel {
                opacity: .5;
                cursor: not-allowed;
              }
            }
            .reasoningOptionLabel {
              display: flex;
              align-items: center;
              justify-content: center;
              min-height: 32px;
              padding: 4px 8px;
              border: 1px solid var(--el-border-color-lighter);
              border-radius: var(--el-border-radius-base);
              background: var(--el-fill-color-light);
              color: var(--el-text-color-regular);
              font-size: var(--fs-caption);
              line-height: 20px;
              cursor: pointer;
              transition: background-color .15s, border-color .15s, color .15s;
            }
            &:hover input:not(:disabled) + .reasoningOptionLabel {
              border-color: var(--el-color-primary-light-5);
              color: var(--el-color-primary);
            }
          }
        }
        .reasoningHint {
          margin-top: 8px;
          color: var(--el-text-color-secondary);
          font-size: var(--fs-caption);
          line-height: 18px;
        }
      }
    }
  }
}
</style>
