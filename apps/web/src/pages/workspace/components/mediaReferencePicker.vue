<template>
  <el-popover v-model:visible="open" trigger="click" placement="top-start" :width="260" @show="browse('')" @hide="emit('close')">
    <template #reference><button type="button" class="referenceSlot" :disabled="disabled" :aria-label="label" :title="reference?.path || label">
      <mentionThumbnail v-if="reference" :thumbnail="{ url: reference.path, mimeType: reference.mimeType }" :directory="directory" />
      <icon-photo-plus v-else :size="19" aria-hidden="true" /><span>{{ label }}</span>
    </button></template>
    <div class="referencePicker">
      <div class="pickerActions"><strong>{{ translate('引用项目素材') }}</strong><button type="button" @click="upload?.click()">{{ translate('上传') }}</button><input ref="upload" type="file" hidden :accept="accept" @change="uploadFile" /></div>
      <button v-if="folder" type="button" @click="browse(folder.split('/').slice(0, -1).join('/'))">← {{ folder }}</button>
      <div class="entryList"><button v-for="entry in entries" :key="entry.path" type="button" @click="entry.type === 'directory' ? browse(entry.path) : select(entry.path, mime(entry.name))">
        <icon-folder v-if="entry.type === 'directory'" :size="15" /><span>{{ entry.name }}</span></button></div>
      <small v-if="status" role="status">{{ status }}</small>
      <button v-if="reference" type="button" @click="emit('clear'); open = false">{{ translate('移除引用') }}</button>
    </div>
  </el-popover>
</template>
<script setup lang="ts">
import { onScopeDispose, ref, watch } from "vue";
import { ElPopover } from "element-plus";
import { IconPhotoPlus, IconFolder } from "@tabler/icons-vue";
import { translate } from "@lumo/i18n/vue";
import { getMediaMimeType } from "@lumo/node-shared/mediaTypes";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import mentionThumbnail from "@/components/agent/mentionThumbnail.vue";
import type { MediaReference } from "@lumo/tools-scaffold/runtime";
const props = defineProps<{ directory: string; label: string; reference?: MediaReference; accept: string; disabled?: boolean }>();
const emit = defineEmits<{ select: [value: MediaReference]; clear: []; close: [] }>();
const open = ref(false), folder = ref(''), status = ref('');
const upload = ref<HTMLInputElement>();
type WorkspaceEntry = Awaited<ReturnType<ReturnType<typeof useWorkspaceFiles>['list']>>['entries'][number];
const entries = ref<WorkspaceEntry[]>([]);
let controller: AbortController | undefined;
watch([() => props.directory, () => props.disabled], () => { open.value = false; controller?.abort(); });
onScopeDispose(() => controller?.abort());
function mime(name: string) { return getMediaMimeType({ name, type: '' }); }
function allowed(type: string) { return props.accept.split(',').includes(`${type.split('/')[0]}/*`); }
async function browse(path: string) {
  controller?.abort();
  const request = controller = new AbortController();
  entries.value = []; folder.value = path; status.value = translate('正在读取素材');
  try {
    const list = await useWorkspaceFiles(props.directory).list(path, request.signal);
    request.signal.throwIfAborted();
    entries.value = list.entries.filter(item => !item.name.startsWith('.') && (item.type === 'directory' || allowed(mime(item.name))));
    status.value = entries.value.length ? '' : translate('此目录没有可引用素材');
  } catch (error) { if (!request.signal.aborted) status.value = error instanceof Error ? error.message : translate('读取失败'); }
}
function select(path: string, mimeType: string) { if (!props.disabled) emit('select', { path, mimeType }); open.value = false; }
async function uploadFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0]; input.value = '';
  if (!file || props.disabled) return;
  const mimeType = getMediaMimeType(file);
  if (!allowed(mimeType) || !file.size || file.size > 100 * 1024 * 1024) { status.value = translate('请选择支持的媒体文件，大小不超过 100 MB'); return; }
  controller?.abort();
  const request = controller = new AbortController();
  const files = useWorkspaceFiles(props.directory);
  try {
    status.value = translate('正在上传');
    if (!(await files.list('', request.signal)).entries.some(item => item.name === 'assets')) await files.mkdir('assets');
    const path = `assets/${crypto.randomUUID()}-${file.name.replace(/[/\\]/g, '_')}`;
    await files.write(path, file, true, request.signal);
    request.signal.throwIfAborted(); select(path, mimeType);
  } catch (error) { if (!request.signal.aborted) status.value = error instanceof Error ? error.message : translate('上传失败'); }
}
defineExpose({ show: () => { if (!props.disabled) open.value = true; } });
</script>
<style scoped lang="scss">
.referenceSlot { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; min-height: 32px; border: 1px dashed var(--el-border-color); border-radius: var(--radius-lg); font: inherit; font-size: var(--fs-body-sm); color: var(--el-text-color-regular); background: transparent; cursor: pointer; }
.referenceSlot:hover:not(:disabled) { background: var(--el-fill-color-lighter); }
.referenceSlot:disabled { opacity: .5; cursor: not-allowed; }
.referencePicker { display: grid; gap: 6px; .pickerActions, .entryList button { display: flex; gap: 7px; align-items: center; } .pickerActions { justify-content: space-between; } .entryList { max-height: 210px; overflow-y: auto; } button { border: 0; background: transparent; font: inherit; color: inherit; cursor: pointer; text-align: start; overflow-wrap: anywhere; padding: 4px; } button:hover { background: var(--el-fill-color-light); } }
</style>
