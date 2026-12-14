<template>
  <div class="resourcesPanel">
    <p class="panelHint">{{ translate('大体积模型与二进制不随安装包分发，首次使用某个能力时按需下载。这里可以查看大小/来源/许可，手动下载、续传、切换或删除。') }}</p>
    <div class="panelToolbar">
      <el-button text :icon="IconRefresh" :loading="loading" @click="load">{{ translate('刷新') }}</el-button>
      <span v-if="error" class="panelError" role="alert">{{ error }}</span>
    </div>
    <el-empty v-if="!loading && !entries.length" :description="translate('暂无外部资源')" />
    <div v-for="item in entries" :key="item.id" class="resourceRow">
      <div class="resourceMain">
        <div class="resourceHeading">
          <b>{{ item.name }}</b>
          <el-tag v-if="item.installed" size="small" type="success" effect="plain">{{ translate('已安装') }} v{{ item.installedVersion }}</el-tag>
          <el-tag v-else size="small" type="info" effect="plain">{{ translate('未安装') }}</el-tag>
          <el-tag v-if="item.optional" size="small" type="warning" effect="plain">{{ translate('可选') }}</el-tag>
        </div>
        <div class="resourceMeta">
          <span>{{ formatBytes(item.size) }}<template v-if="item.installSize">（{{ translate('装完约') }} {{ formatBytes(item.installSize) }}）</template></span>
          <span>{{ item.sourceHost || "—" }}</span>
          <span>{{ item.license }}</span>
          <span v-if="item.versions.length">{{ translate('已装版本') }}：{{ item.versions.map(v => v.version).join("、") }}</span>
        </div>
        <p v-if="item.licenseNote" class="resourceLicenseNote">{{ item.licenseNote }}</p>
        <p class="resourceDesc">{{ item.description }}</p>
        <div v-if="statuses[item.id]" class="resourceProgress">
          <el-progress :percentage="percent(statuses[item.id]!)" :stroke-width="6" :show-text="false" />
          <span class="progressText">
            {{ formatBytes(statuses[item.id]!.receivedBytes) }} / {{ formatBytes(statuses[item.id]!.totalBytes) }}
            <template v-if="formatSpeed(statuses[item.id]!.speedBps)"> · {{ formatSpeed(statuses[item.id]!.speedBps) }}</template>
            <template v-if="statuses[item.id]!.resumed"> · {{ translate('已续传') }}</template>
          </span>
        </div>
        <div v-else-if="item.partial" class="resourceProgress">
          <el-progress :percentage="Math.min(100, Math.round(item.partial.receivedBytes / item.partial.totalBytes * 100))" :stroke-width="6" :show-text="false" status="warning" />
          <span class="progressText">{{ translate('有未完成下载') }}：{{ formatBytes(item.partial.receivedBytes) }} / {{ formatBytes(item.partial.totalBytes) }}（{{ translate('继续即从断点续传') }}）</span>
        </div>
      </div>
      <div class="resourceActions">
        <template v-if="statuses[item.id] && statuses[item.id]!.state === 'downloading'">
          <el-button text type="warning" size="small" @click="cancel(item)">{{ translate('取消') }}</el-button>
        </template>
        <template v-else>
          <el-button text type="primary" size="small" :loading="busyId === item.id" @click="download(item)">
            {{ item.installed ? translate('重新下载') : item.partial ? translate('继续下载') : translate('下载') }}
          </el-button>
          <el-popconfirm v-if="item.installed" :title="translate('确定删除这个版本？')" :confirm-button-text="translate('删除')" :cancel-button-text="translate('取消')" @confirm="remove(item)">
            <template #reference><el-button text type="danger" size="small">{{ translate('删除') }}</el-button></template>
          </el-popconfirm>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { IconRefresh } from "@tabler/icons-vue";
import { translate } from "@lumo/i18n/vue";
import {
  cancelResourceDownload, fetchResourceStatus, fetchResources, formatBytes, formatSpeed, removeResource, startResourceDownload,
  type ResourceDownloadStatus, type ResourceListEntry,
} from "@/lib/resourcesClient";

const entries = ref<ResourceListEntry[]>([]);
const statuses = ref<Record<string, ResourceDownloadStatus>>({});
const loading = ref(false);
const busyId = ref("");
const error = ref("");
let poller: ReturnType<typeof setInterval> | undefined;

function percent(status: ResourceDownloadStatus) {
  if (!status.totalBytes) return 0;
  return Math.min(100, Math.round((status.receivedBytes / status.totalBytes) * 100));
}
async function load() {
  loading.value = true;
  try {
    entries.value = await fetchResources();
    error.value = "";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}
async function download(item: ResourceListEntry) {
  busyId.value = item.id;
  try {
    const started = await startResourceDownload(item.id, item.version);
    statuses.value = { ...statuses.value, [item.id]: started };
    poll();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busyId.value = "";
  }
}
async function cancel(item: ResourceListEntry) {
  const status = statuses.value[item.id];
  if (!status) return;
  await cancelResourceDownload(status.taskId).catch(() => false);
  delete statuses.value[item.id];
  await load();
}
async function remove(item: ResourceListEntry) {
  if (!item.installedVersion) return;
  try {
    await removeResource(item.id, item.installedVersion, item.active);
    await load();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}
function poll() {
  if (poller) return;
  poller = setInterval(async () => {
    const active = Object.entries(statuses.value).filter(([, status]) => status.state === "downloading" || status.state === "verifying" || status.state === "installing");
    if (!active.length) {
      if (poller) clearInterval(poller);
      poller = undefined;
      await load();
      return;
    }
    for (const [id, status] of active) {
      const next = await fetchResourceStatus(status.taskId).catch(() => undefined);
      if (next) statuses.value = { ...statuses.value, [id]: next };
    }
  }, 800);
}
onMounted(() => { void load(); });
onBeforeUnmount(() => { if (poller) clearInterval(poller); });
</script>

<style scoped lang="scss">
.resourcesPanel { display: grid; gap: 10px; }
.panelHint { margin: 0; font-size: var(--fs-caption); color: var(--el-text-color-secondary); }
.panelToolbar { display: flex; align-items: center; gap: 10px; }
.panelError { font-size: var(--fs-caption); color: var(--el-color-danger); }
.resourceRow { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--ui-radius); }
.resourceMain { min-width: 0; display: grid; gap: 6px; }
.resourceHeading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: var(--fs-body-sm); }
.resourceMeta { display: flex; flex-wrap: wrap; gap: 12px; font-size: var(--fs-caption-2); color: var(--el-text-color-secondary); }
.resourceLicenseNote { margin: 0; padding: 6px 8px; font-size: var(--fs-caption-2); color: var(--el-color-warning-dark-2); background: var(--el-color-warning-light-9); border-radius: var(--ui-radius-small); }
.resourceDesc { margin: 0; font-size: var(--fs-caption-2); color: var(--el-text-color-secondary); }
.resourceProgress { display: grid; gap: 4px; }
.progressText { font-size: var(--fs-caption-2); color: var(--el-text-color-secondary); }
.resourceActions { display: flex; flex: 0 0 auto; gap: 4px; }
</style>
