<template>
  <div v-if="visible" class="builtinProviders">
    <p v-if="loading" class="builtinEmpty" role="status">{{ translate('正在读取内置供应商…') }}</p>
    <p v-else-if="loadError" class="builtinEmpty error" role="alert">{{ loadError }}</p>
    <p v-else-if="!cards.length" class="builtinEmpty">{{ translate('当前分类没有可配置的内置供应商') }}</p>
    <el-card v-for="item in cards" :key="item.id" class="builtinCard" shadow="never">
      <header class="cardHead">
        <strong class="cardName">{{ item.label }}</strong>
        <el-tag size="small" type="info" effect="plain">{{ translate('内置，可改连接配置') }}</el-tag>
        <el-tag v-if="item.version" size="small" type="info" effect="plain">v{{ item.version }}</el-tag>
        <el-text size="small" type="info">{{ item.models.length }} {{ translate('个模型') }}</el-text>
      </header>
      <el-text v-if="item.loadError" type="danger" size="small">{{ item.loadError }}</el-text>
      <template v-else>
        <!-- 已配置状态一眼可见：敏感字段只显示「已配置（尾号）」，不回显明文 -->
        <div class="configStatus">
          <el-tag v-for="field in item.rules.filter((rule) => isPasswordField(rule))" :key="field.field" size="small"
            :type="item.secrets[field.field] ? 'success' : 'warning'" effect="plain">
            {{ fieldTitle(field) }}：{{ item.secrets[field.field] ? translate('已配置') + `（****${maskTail(item.secrets[field.field])}）` : translate('未配置') }}
          </el-tag>
          <el-tag size="small" :type="item.configuredCount ? 'info' : 'warning'" effect="plain">
            {{ translate('连接配置') }}：{{ item.configuredCount ? translate('已填写') : translate('未填写') }}
          </el-tag>
        </div>
        <!-- 平台模式走账号代理（算力汇子账号 Key），本地 Key 无需填写；避免管理员看到「未配置」误判 -->
        <el-text v-if="multiTenantEnabled && item.id === 'ideamineText'" class="platformHint" type="info" size="small">
          {{ translate('平台模式下该供应商由账号代理（算力汇子账号 Key），这里无需填写本地 Key') }}
        </el-text>
        <form-create v-if="item.rules.length" v-model="item.values" v-model:api="item.api" :rule="item.rules" :option="formOptions" />
        <p v-else class="builtinEmpty">{{ translate('该供应商没有可填写的连接配置') }}</p>
        <div class="cardActions">
          <el-text v-if="item.error" type="danger" size="small">{{ item.error }}</el-text>
          <span class="cardHint">{{ translate('保存后立即生效；内置版本升级不会覆盖这里') }}</span>
          <el-button type="primary" size="small" :loading="item.saving" :disabled="item.saving || (savingId !== '' && savingId !== item.id)" @click="save(item)">
            {{ translate('保存连接配置') }}
          </el-button>
        </div>
      </template>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import formCreate, { copyProviderRules, type Api, type Options } from "@lumo/provider-web/formCreate";
import http from "@/lib/http";
import { multiTenantEnabled, saveSettings, settings } from "@/stores/settings";
import { isBuiltinSeedProvider } from "./builtinProviderSeeds";

type ProviderType = "text" | "image" | "video" | "audio";
type RuleItem = Record<string, unknown> & { field?: string; title?: string; props?: Record<string, unknown>; value?: unknown };
type MediaProviderItem = {
  id: string; label: string; version?: string; readme?: string;
  rules?: RuleItem[]; models?: { id: string; type?: ProviderType }[];
};
type BuiltinCard = {
  id: string; label: string; version?: string; models: { id: string; type?: ProviderType }[];
  // ACT: 用 any[] 存 form-create 规则 —— 模板 v-model 深度展开会把 Rule 联合类型展开成结构体，无法再赋回 Rule[]。
  rules: any[]; values: Record<string, unknown>; api?: any;
  saving: boolean; error: string; loadError: string;
  /** 敏感字段已保存的值：输入框留空表示保持不变，不回显明文。 */
  secrets: Record<string, string>;
  configuredCount: number;
};

const props = withDefaults(defineProps<{ kind: "language" | "media"; type: ProviderType; visible?: boolean }>(), { visible: true });
const emit = defineEmits<{ saved: [id: string] }>();

const cards = ref<BuiltinCard[]>([]);
const loading = ref(false);
const loadError = ref("");
const savingId = ref("");
const formOptions: Options = { form: { labelPosition: "top" }, appendValue: false, submitBtn: false, resetBtn: false };
let controller: AbortController | undefined;

const isPasswordField = (rule: RuleItem) => rule.props?.type === "password" || rule.type === "password";
const fieldTitle = (rule: RuleItem) => (typeof rule.title === "string" && rule.title) || String(rule.field ?? "");
function maskTail(value: unknown) {
  const text = typeof value === "string" ? value : "";
  return text.length > 4 ? text.slice(-4) : text;
}

/** 内置供应商的配置存放位置：文本（language）在 customProviders，媒体在 mediaProviderConfigs。 */
function existingConfig(id: string): Record<string, unknown> {
  const current = settings.value as Record<string, unknown>;
  if (props.kind === "language") {
    const providers = Array.isArray(current.customProviders) ? current.customProviders as Record<string, unknown>[] : [];
    return providers.find(item => item?.id === id) ?? {};
  }
  const configs = current.mediaProviderConfigs as Record<string, Record<string, unknown>> | undefined;
  return configs?.[id] ?? {};
}

function buildCard(id: string, label: string, version: string | undefined, models: BuiltinCard["models"], rulesSource: RuleItem[]): BuiltinCard {
  const existing = existingConfig(id);
  const rules = copyProviderRules({ id, rules: rulesSource as Record<string, unknown>[] }) as RuleItem[];
  const values: Record<string, unknown> = { ...existing };
  const secrets: Record<string, string> = {};
  let configuredCount = 0;
  for (const rule of rules) {
    const field = typeof rule.field === "string" ? rule.field : "";
    const current = field ? existing[field] : undefined;
    if (field && typeof current === "string" && current.trim() && rule.props?.type !== "password") configuredCount++;
    if (!field || !isPasswordField(rule)) continue;
    const secret = typeof current === "string" ? current : "";
    if (secret) { secrets[field] = secret; configuredCount++; }
    rule.value = "";
    rule.props = {
      ...rule.props,
      placeholder: secret
        ? `${translate("已保存")}（${translate("尾号")} ${maskTail(secret)}），${translate("留空保持不变；输入新值覆盖")}`
        : (rule.props?.placeholder ?? ""),
    };
    delete values[field];
  }
  return { id, label, version, models, rules, values, saving: false, error: "", loadError: "", secrets, configuredCount };
}

async function load() {
  controller?.abort();
  controller = new AbortController();
  const signal = controller.signal;
  cards.value = [];
  loadError.value = "";
  if (!props.visible) return;
  loading.value = true;
  try {
    if (props.kind === "language") {
      // 文本内置供应商：配置就是 customProviders 里的 apiKey/apiUrl，规则取自同名内置 provider 文件（有就带上）。
      const current = settings.value as Record<string, unknown>;
      const providers = Array.isArray(current.customProviders) ? current.customProviders as Record<string, unknown>[] : [];
      const list = await http<MediaProviderItem[]>({ method: "GET", url: "/api/providers/media/list", signal }).catch(() => []);
      if (signal.aborted) return;
      const builtin = providers.filter(item => typeof item?.id === "string" && isBuiltinSeedProvider("language", item.id));
      const loaded = builtin.map(item => {
        const id = String(item.id);
        const file = Array.isArray(list) ? list.find(entry => entry.id === id) : undefined;
        const hasTextModel = !file?.models?.length || file.models.some(model => (model.type ?? "text") === "text");
        if (!hasTextModel) return undefined;
        const rules = file?.rules?.length
          ? file.rules
          : [{ type: "input", field: "apiUrl", title: translate("服务地址"), value: "" }, { type: "input", field: "apiKey", title: translate("API Key"), value: "", props: { type: "password" } }];
        return buildCard(id, String(item.label ?? id), typeof item.version === "string" ? item.version : file?.version, file?.models ?? [{ id: "text", type: "text" }], rules as RuleItem[]);
      }).filter(Boolean) as BuiltinCard[];
      cards.value = loaded;
      return;
    }
    // 媒体内置供应商：直接读已安装 provider 文件（含内置 seed）的规则与模型，不依赖云列表。
    const list = await http<MediaProviderItem[]>({ method: "GET", url: "/api/providers/media/list", signal });
    if (signal.aborted) return;
    cards.value = (Array.isArray(list) ? list : [])
      .filter(item => isBuiltinSeedProvider("media", item.id))
      .filter(item => (item.models ?? []).some(model => (model.type ?? "text") === props.type))
      .map(item => buildCard(item.id, item.label, item.version, item.models ?? [], item.rules ?? []));
  } catch (error) {
    if (!signal.aborted) loadError.value = error instanceof Error ? error.message : translate("内置供应商读取失败");
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}

async function save(card: BuiltinCard) {
  if (savingId.value && savingId.value !== card.id) return;
  savingId.value = card.id;
  card.saving = true;
  card.error = "";
  try {
    const values: Record<string, unknown> = { ...(card.api?.formData() ?? card.values) };
    // 密码字段留空 = 保持已保存的值（不回显、不误清空）。
    for (const [field, secret] of Object.entries(card.secrets)) {
      const next = values[field];
      if (typeof next !== "string" || !next.trim()) values[field] = secret;
      else card.secrets[field] = next;
    }
    const saved = await saveSettings(current => {
      if (props.kind === "language") {
        const providers = Array.isArray(current.customProviders) ? [...current.customProviders as Record<string, unknown>[]] : [];
        const index = providers.findIndex(item => item?.id === card.id);
        if (index < 0) return undefined;
        providers[index] = { ...providers[index], ...values };
        return { customProviders: providers as never };
      }
      const configs = { ...(current.mediaProviderConfigs as Record<string, Record<string, unknown>> | undefined ?? {}) };
      configs[card.id] = { ...(configs[card.id] ?? {}), ...values };
      return { mediaProviderConfigs: configs };
    });
    if (saved) {
      ElMessage.success(translate("已保存，立即生效"));
      emit("saved", card.id);
      card.configuredCount = Object.values(values).filter(value => typeof value === "string" && value.trim()).length;
    }
  } catch (error) {
    card.error = error instanceof Error ? error.message : translate("保存失败，请稍后重试");
  } finally {
    card.saving = false;
    savingId.value = "";
  }
}

watch(() => [props.visible, props.kind, props.type], () => { void load(); }, { immediate: true, flush: "post" });
onBeforeUnmount(() => controller?.abort());
</script>

<style scoped lang="scss">
.builtinProviders { display: grid; gap: 10px; }
.builtinEmpty { margin: 4px 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption); }
.builtinEmpty.error { color: var(--el-color-danger); }
.builtinCard {
  :deep(.el-card__body) { padding: 12px 14px; }

  .cardHead { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
  .cardName { color: var(--el-text-color-primary); font-size: var(--fs-body-sm); }
  .configStatus { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
  .platformHint { display: block; margin-bottom: 8px; line-height: 1.6; }
  .cardActions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
  .cardHint { flex: 1; color: var(--el-text-color-secondary); font-size: var(--fs-caption-2); }
}
</style>
