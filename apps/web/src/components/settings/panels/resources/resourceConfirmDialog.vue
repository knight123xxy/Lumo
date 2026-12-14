<template>
  <el-dialog :model-value="modelValue" :title="translate('需要下载外部资源')" width="min(560px, calc(100vw - 40px))" align-center append-to-body
    :close-on-click-modal="false" @update:model-value="close">
    <p class="resourceHint">{{ translate('这个能力依赖本地还没有的资源。下载只在你确认后开始，可随时取消，断点下次继续。') }}</p>
    <p v-if="error" class="resourceError" role="alert">{{ error }}</p>
    <div v-for="item in entries" :key="item.id" class="resourceCard">
      <div class="resourceTitle">
        <b>{{ item.name }}</b>
        <el-tag v-if="item.installed" size="small" type="success" effect="plain">{{ translate('已安装') }}</el-tag>
      </div>
      <dl class="resourceMeta">
        <div><dt>{{ translate('大小') }}</dt><dd>{{ formatBytes(item.size) }}</dd></div>
        <div><dt>{{ translate('来源') }}</dt><dd>{{ item.sourceHost || "—" }}</dd></div>
        <div v-if="item.installSize"><dt>{{ translate('装完占用') }}</dt><dd>{{ translate('约') }} {{ formatBytes(item.installSize) }}</dd></div>
        <div><dt>{{ translate('许可') }}</dt><dd :class="{ licenseWarn: item.licenseNote }">{{ item.license }}</dd></div>
      </dl>
      <p v-if="item.licenseNote" class="resourceLicenseNote">{{ item.licenseNote }}</p>
      <p class="resourceDesc">{{ item.description }}</p>
      <div v-if="progress[item.id]" class="resourceProgress">
        <el-progress :percentage="percent(progress[item.id]!)" :stroke-width="8" :show-text="false" />
        <span class="resourceProgressText">
          {{ formatBytes(progress[item.id]!.receivedBytes) }} / {{ formatBytes(progress[item.id]!.totalBytes) }}
          <template v-if="formatSpeed(progress[item.id]!.speedBps)"> · {{ formatSpeed(progress[item.id]!.speedBps) }}</template>
          <template v-if="progress[item.id]!.resumed"> · {{ translate('已续传') }}</template>
          <template v-if="progress[item.id]!.phase"> · {{ progress[item.id]!.phase }}</template>
        </span>
      </div>
    </div>
    <template #footer>
      <el-button :disabled="working" @click="close">{{ translate('取消') }}</el-button>
      <el-button v-if="working" type="warning" plain @click="stop">{{ translate('停止下载') }}</el-button>
      <el-button v-else type="primary" :disabled="!pending.length" @click="run">{{ translate('下载并使用') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { translate } from "@lumo/i18n/vue";
import {
  cancelResourceDownload, fetchResourceStatus, fetchResources, formatBytes, formatSpeed, startResourceDownload,
  type ResourceDownloadStatus, type ResourceListEntry,
} from "@/lib/resourcesClient";

const props = defineProps<{ modelValue: boolean; resourceIds?: string[] }>();
const emit = defineEmits<{ "update:modelValue": [value: boolean]; installed: [] }>();

const all = ref<ResourceListEntry[]>([]);
const progress = ref<Record<string, ResourceDownloadStatus>>({});
const working = ref(false);
const error = ref("");
let timer: ReturnType<typeof setInterval> | undefined;

const entries = computed(() => (props.resourceIds?.length ? all.value.filter(item => props.resourceIds!.includes(item.id)) : all.value));
const pending = computed(() => entries.value.filter(item => !item.installed));

function close() {
  if (working.value) return;
  emit("update:modelValue", false);
}
function percent(status: ResourceDownloadStatus) {
  if (!status.totalBytes) return 0;
  return Math.min(100, Math.round((status.receivedBytes / status.totalBytes) * 100));
}
async function refresh() {
  all.value = await fetchResources().catch(() => []);
}
async function poll(taskId: string, id: string) {
  timer = setInterval(async () => {
    const status = await fetchResourceStatus(taskId).catch(() => undefined);
    if (!status) return;
    progress.value[id] = status;
    if (["installed", "failed", "cancelled"].includes(status.state)) {
      if (timer) clearInterval(timer);
      timer = undefined;
      working.value = false;
      await refresh();
      if (status.state === "installed") {
        if (!pending.value.length) { emit("installed"); emit("update:modelValue", false); }
      } else if (status.state === "failed") error.value = status.error ?? translate("下载失败，请重试");
    }
  }, 700);
}
async function run() {
  error.value = "";
  working.value = true;
  try {
    const targets = pending.value;
    for (const item of targets) {
      const started = await startResourceDownload(item.id, item.version);
      await new Promise<void>(resolve => {
        let localTimer: ReturnType<typeof setInterval> | undefined;
        localTimer = setInterval(async () => {
          const status = await fetchResourceStatus(started.taskId).catch(() => undefined);
          if (!status) return;
          progress.value[item.id] = status;
          if (["installed", "failed", "cancelled"].includes(status.state)) {
            if (localTimer) clearInterval(localTimer);
            if (status.state === "failed") error.value = status.error ?? translate("下载失败，请重试");
            resolve();
          }
        }, 700);
      });
      await refresh();
    }
    if (!error.value) { emit("installed"); emit("update:modelValue", false); }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    working.value = false;
  }
}
async function stop() {
  for (const item of Object.keys(progress.value)) {
    const status = progress.value[item];
    if (status && status.state === "downloading") await cancelResourceDownload(status.taskId).catch(() => false);
  }
  working.value = false;
}
watch(() => props.modelValue, async open => {
  if (!open) { if (timer) clearInterval(timer); timer = undefined; return; }
  error.value = "";
  progress.value = {};
  await refresh();
});
</script>

<style scoped lang="scss">
.resourceHint { margin: 0 0 10px; font-size: var(--fs-caption); color: var(--el-text-color-secondary); }
.resourceError { margin: 0 0 10px; font-size: var(--fs-caption); color: var(--el-color-danger); }
.resourceCard { padding: 12px; margin-bottom: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--ui-radius); }
.resourceTitle { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--fs-body-sm); }
.resourceMeta { display: flex; flex-wrap: wrap; gap: 14px; margin: 8px 0 0; }
.resourceMeta div { display: flex; gap: 4px; }
.resourceMeta dt { color: var(--el-text-color-secondary); font-size: var(--fs-caption-2); }
.resourceMeta dd { margin: 0; font-size: var(--fs-caption-2); color: var(--el-text-color-regular); }
.resourceLicenseNote { margin: 8px 0 0; padding: 6px 8px; font-size: var(--fs-caption-2); color: var(--el-color-warning-dark-2); background: var(--el-color-warning-light-9); border-radius: var(--ui-radius-small); }
.licenseWarn { color: var(--el-color-warning-dark-2); font-weight: 600; }
.resourceDesc { margin: 8px 0 0; font-size: var(--fs-caption-2); color: var(--el-text-color-secondary); }
.resourceProgress { margin-top: 10px; display: grid; gap: 4px; }
.resourceProgressText { font-size: var(--fs-caption-2); color: var(--el-text-color-secondary); }
</style>
