<template>
  <section v-if="visible" class="modelSettings" :aria-label="translate('模型设置')">
    <el-segmented v-model="activeType" :options="typeOptions" :ariaLabel="translate('模型分类')" />

    <!-- 当前默认模型卡（产品要求：模型名 + 供应商 + 官方折扣/价格 + 更改） -->
    <section class="defaultCard" aria-labelledby="defaultModelTitle">
      <header class="defaultHead">
        <h3 id="defaultModelTitle">{{ translate('当前默认模型') }} <em class="defaultMode">{{ defaultModeLabel }}</em></h3>
        <el-button size="small" :disabled="loading || !models.length" @click="openPicker">{{ translate('更改') }}</el-button>
      </header>
      <div v-if="defaultModel" class="defaultBody">
        <strong class="defaultName">{{ modelName(defaultModel) }}</strong>
        <span class="defaultMeta">
          <span class="metaProvider">{{ defaultProviderLabel }}</span>
          <span v-if="defaultPriceText" class="metaPrice">{{ defaultPriceText }}</span>
        </span>
      </div>
      <p v-else class="emptyText">{{ loading ? translate('正在读取模型…') : translate('暂无可用模型') }}</p>
      <p v-if="defaultResolution.source === 'fallback' && defaultModel" class="defaultFallbackHint">
        {{ translate('默认清单未命中当前目录，已回退列表首个；可在「更改」里指定。') }}
      </p>
    </section>

    <!-- 默认供应商：文本/图片/视频 = 算力汇；音频 = 豆包 -->
    <section class="vendorRow" aria-label="默认供应商">
      <span class="vendorLabel">{{ translate('默认供应商') }}</span>
      <strong class="vendorName">{{ defaultVendorName }}</strong>
      <span class="vendorHint">{{ activeType === "audio" ? translate('音频默认由豆包语音合成提供') : translate('文本/图片/视频默认由算力汇提供') }}</span>
    </section>

    <!-- 高级开关：默认「平台优先 + 本地补齐」（用户第一天就能用全部模型）；开启后只列官方模型 -->
    <section class="vendorRow" aria-label="模型来源">
      <span class="vendorLabel">{{ translate('只显示官方模型') }}</span>
      <el-switch :model-value="officialModelsOnly" :aria-label="translate('只显示官方模型')" @change="toggleOfficialOnly" />
      <span class="vendorHint">{{ translate('关闭时=平台模型 + 本地渠道补齐（推荐）；开启后只列平台已发布的模型') }}</span>
    </section>

    <!-- 高价模型默认隐藏：图片 >¥0.5/张、视频 >¥2/次；开启后显示并标红价格 -->
    <section class="vendorRow" aria-label="高价模型">
      <span class="vendorLabel">{{ translate('显示高价模型') }}</span>
      <el-switch :model-value="showExpensiveModels" :aria-label="translate('显示高价模型')" @change="toggleExpensiveModels" />
      <span class="vendorHint">{{ translate('默认隐藏图片 >¥0.5/张、视频 >¥2/次的高价模型') }}</span>
    </section>

    <el-alert v-if="catalogError" :title="catalogError" type="error" :closable="false" showIcon>
      <el-button size="small" @click="refresh(true)">{{ translate('重试') }}</el-button>
    </el-alert>
    <el-empty v-if="!loading && !catalogError && !models.length" :description="translate('暂无模型')" :imageSize="56" />

    <!-- 内置供应商连接配置：内置 seed 不能删除/改代码，但必须能填 App ID / Access Token / Key（否则本地模式无法配置） -->
    <section v-if="builtinSettingsVisible" class="builtinProviderSettings" aria-labelledby="builtinProviderTitle">
      <header class="providerHead">
        <h3 id="builtinProviderTitle">{{ translate('内置供应商') }}</h3>
        <span class="vendorHint">{{ translate('内置供应商只可填写连接配置（App ID、Key、音色等），不能删除或改代码；升级会保留配置') }}</span>
      </header>
      <builtinProviderConfig :kind="activeType === 'text' ? 'language' : 'media'" :type="activeType" :visible="visible" />
    </section>

    <!-- 供应商管理：复用现有 languageModel / mediaModel 的增删改能力；内置 seed 不在列表显示 -->
    <section v-if="providerSettingsVisible" class="providerSettings">
      <header class="providerHead">
        <h3>{{ translate('供应商管理') }}</h3>
        <span class="vendorHint">{{ translate('内置供应商只作种子与升级来源，不在此列出') }}</span>
      </header>
      <languageModel v-if="activeType === 'text'" :visible="visible" hideBuiltin />
      <mediaModel v-else :visible="visible" hideBuiltin />
    </section>

    <!-- 更改默认模型：模型名 + 供应商 + 折扣 -->
    <el-dialog v-model="pickerVisible" :title="translate('选择默认模型')" width="min(520px, calc(100vw - 32px))" appendToBody>
      <el-input v-model="filterText" clearable :placeholder="translate('搜索模型或供应商')" :aria-label="translate('搜索模型或供应商')" />
      <ul v-if="filteredModels.length" class="pickList">
        <li v-for="model in filteredModels" :key="getNodeModelKey(model)">
          <button class="pickItem" type="button" :aria-pressed="isDefault(model)" @click="pickModel(model)">
            <span class="pickName">{{ modelName(model) }}</span>
            <span class="pickMeta">
              <span class="metaProvider">{{ providerLabelOf(model) }}</span>
              <span v-if="priceText(model)" class="metaPrice">{{ priceText(model) }}</span>
            </span>
          </button>
        </li>
      </ul>
      <p v-else class="emptyText">{{ translate('没有匹配的模型') }}</p>
      <template #footer>
        <el-button @click="pickerVisible = false">{{ translate('取消') }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onScopeDispose, ref, shallowRef, watch } from "vue";
import { translate } from "@lumo/i18n/vue";
import { findNodeModel, getNodeModelKey, readNodeModels, subscribeNodeModels, type NodeAiModel, type NodeMediaModel } from "@lumo/nodes-scaffold/nodeAi";
import { publicWeb } from "@/stores/multiTenant";
import { generalSettings, multiTenantEnabled, updateGeneralSettings } from "@/stores/settings";
import { invalidateNodeModels } from "@lumo/nodes-scaffold/nodeAi";
import { resolveDefaultModel, saveDefaultModel, type DefaultModelType } from "./defaultModels";

const props = withDefaults(defineProps<{ visible?: boolean; official?: boolean; maintenance?: boolean }>(), {
  visible: true, official: undefined, maintenance: false,
});
const official = computed(() => props.official ?? publicWeb.value);
const languageModel = defineAsyncComponent(() => import("../languageModel/index.vue"));
const mediaModel = defineAsyncComponent(() => import("../mediaModel/index.vue"));
const builtinProviderConfig = defineAsyncComponent(() => import("../builtinProviderConfig.vue"));
const activeType = ref<DefaultModelType>("text");
const typeOptions = computed(() => [
  { value: "text", label: translate("文本") },
  { value: "image", label: translate("图片") },
  { value: "video", label: translate("视频") },
  { value: "audio", label: translate("音频") },
]);
const catalogType = computed(() => activeType.value === "text" ? "language" : "media");
type CatalogModel = (NodeAiModel | NodeMediaModel) & { displayName?: string; discountPercent?: number; priceLabel?: string };
const catalog = shallowRef<CatalogModel[]>([]);
const loading = ref(false);
const catalogError = ref("");
const models = computed(() => catalog.value.filter(model => ("type" in model ? model.type : "text") === activeType.value));
// 供应商管理只在本地维护模式露出；官方/多租户模式下供应商由算力汇下发。
const providerSettingsVisible = computed(() => props.maintenance && !publicWeb.value && !multiTenantEnabled.value);
// ACT(task-89)：内置供应商配置在平台模式也要露出——豆包 TTS 等本地供应商仍需用户填 Key；
// 算力汇文本在平台模式走账号代理，卡片里会用提示说明「无需填写本地 Key」。
const builtinSettingsVisible = computed(() => props.maintenance && !publicWeb.value);
const officialModelsOnly = computed(() => generalSettings.value.officialModelsOnly);
const showExpensiveModels = computed(() => generalSettings.value.showExpensiveModels);
function toggleExpensiveModels(value: string | number | boolean) {
  updateGeneralSettings({ showExpensiveModels: value === true });
}
function toggleOfficialOnly(value: string | number | boolean) {
  updateGeneralSettings({ officialModelsOnly: value === true });
  // 模型目录按该开关合并：让缓存失效，生成模式与设置页都会重新读取。
  invalidateNodeModels("media");
}
const pickerVisible = ref(false);
const filterText = ref("");

function modelName(model: CatalogModel) {
  const suffix = model.priceLabel ? ` · ${model.priceLabel}` : "";
  return model.displayName ?? (suffix && model.label.endsWith(suffix) ? model.label.slice(0, -suffix.length) : model.label);
}
// 官方模型（providerId=multiTenant）统一显示为算力汇；其余走供应商自己的 label。
function providerLabelOf(model: CatalogModel) {
  return model.providerId === "multiTenant" ? translate("算力汇") : (model.providerLabel || model.providerId);
}
// discountPercent：100 = 原价；否则按官方折扣显示（0.85 → 0.85x）。
function priceText(model: CatalogModel) {
  if (model.discountPercent == null) return model.priceLabel || "";
  if (model.discountPercent === 100) return translate("原价");
  return `${Number((model.discountPercent / 100).toFixed(2))}x`;
}
// 默认模型解析：已保存默认 → 产品清单软匹配 → 回退首个（并提示未命中）
const defaultResolution = computed(() => resolveDefaultModel(activeType.value, models.value as never, official.value));
const defaultModel = computed(() => defaultResolution.value.model as CatalogModel | undefined);
const defaultModeLabel = computed(() => official.value ? translate("官方默认") : translate("本地默认"));
const defaultProviderLabel = computed(() => defaultModel.value ? providerLabelOf(defaultModel.value) : "");
const defaultPriceText = computed(() => defaultModel.value ? priceText(defaultModel.value) : "");
// 默认供应商：文本/图片/视频 = 算力汇；音频 = 豆包（与产品口径一致）。
const defaultVendorName = computed(() => activeType.value === "audio" ? translate("豆包") : translate("算力汇"));
const filteredModels = computed(() => {
  const query = filterText.value.trim().toLowerCase();
  if (!query) return models.value;
  return models.value.filter(model => `${modelName(model)} ${providerLabelOf(model)}`.toLowerCase().includes(query));
});
function isDefault(model: CatalogModel) {
  return !!defaultModel.value && getNodeModelKey(model) === getNodeModelKey(defaultModel.value);
}
function openPicker() {
  filterText.value = "";
  pickerVisible.value = true;
}
function pickModel(model: CatalogModel) {
  if (getNodeModelKey(model) === (defaultModel.value ? getNodeModelKey(defaultModel.value) : "")) {
    pickerVisible.value = false;
    return;
  }
  saveDefaultModel(activeType.value, getNodeModelKey(model), official.value);
  // 让生成器/对话的模型目录缓存失效，立即按新默认重选（无需重启）。
  invalidateNodeModels(activeType.value === "text" ? "language" : "media");
  pickerVisible.value = false;
}

let request: AbortController | undefined;

async function refresh(fresh = false) {
  request?.abort();
  catalogError.value = "";
  if (!props.visible) { loading.value = false; return; }
  const controller = new AbortController();
  request = controller;
  loading.value = true;
  try {
    catalog.value = await readNodeModels<CatalogModel>(catalogType.value, controller.signal, fresh);
  } catch (error) {
    if (!controller.signal.aborted) {
      catalog.value = [];
      catalogError.value = error instanceof Error ? error.message : translate("获取模型列表失败");
    }
  } finally {
    if (request === controller) loading.value = false;
  }
}

watch([() => props.visible, official, catalogType], () => {
  catalog.value = [];
  void refresh();
}, { immediate: true });
const unsubscribe = subscribeNodeModels(type => { if (type === catalogType.value) void refresh(); });
onScopeDispose(() => { request?.abort(); unsubscribe(); });
</script>

<style lang="scss" scoped>
.modelSettings {
  display: grid;
  gap: 16px;
  min-width: 0;
  justify-items: stretch;

  .el-segmented { max-width: 100%; overflow: auto; }
  .el-empty { width: 100%; }
}

.defaultCard {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  background: var(--color-bg-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
}

.defaultHead {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;

  h3 { margin: 0; color: var(--color-text-1); font-size: var(--fs-body-strong); font-weight: 600; }
}

.defaultBody {
  display: flex;
  flex-direction: column;
  gap: 4px;

  .defaultName { color: var(--color-text-1); font-size: var(--fs-title-sm); font-weight: 600; }
}

.defaultMeta {
  display: flex;
  gap: 8px;
  align-items: center;

  .metaProvider { color: var(--color-text-2); font-size: var(--fs-body-sm); }
  .metaPrice { color: var(--color-brand-active); font-size: var(--fs-caption); font-variant-numeric: tabular-nums; }
}

.vendorRow {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;
  padding: 10px 14px;
  background: var(--color-bg-hover);
  border-radius: var(--radius-lg);

  .vendorLabel { color: var(--color-text-3); font-size: var(--fs-caption); }
  .vendorName { color: var(--color-text-1); font-size: var(--fs-body-strong); font-weight: 600; }
  .vendorHint { color: var(--color-text-3); font-size: var(--fs-caption); }
}

.providerSettings {
  width: 100%;
  min-width: 0;
  padding-top: 12px;
  border-top: 1px solid var(--border, var(--el-border-color-lighter));

  .providerHead {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: baseline;
    margin-bottom: 12px;

    h3 { margin: 0; font-size: var(--fs-title-sm); font-weight: 600; }
    .vendorHint { color: var(--color-text-3); font-size: var(--fs-caption); }
  }
}

.emptyText {
  margin: 0;
  color: var(--color-text-3);
  font-size: var(--fs-body-sm);
}

.pickList {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: min(420px, 55vh);
  padding: 8px 0 0;
  margin: 12px 0 0;
  overflow: auto;
  list-style: none;
}

.pickItem {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 10px 12px;
  text-align: start;
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;

  &:hover { background: var(--el-fill-color-light); }
  &[aria-pressed="true"] { background: var(--color-brand-subtle); }

  .pickName { color: var(--color-text-1); font-size: var(--fs-body-sm); font-weight: 500; }
  .pickMeta {
    display: flex;
    gap: 8px;
    align-items: center;

    .metaProvider { color: var(--color-text-3); font-size: var(--fs-caption); }
    .metaPrice { color: var(--color-brand-active); font-size: var(--fs-caption-2); font-variant-numeric: tabular-nums; }
  }
}
</style>
