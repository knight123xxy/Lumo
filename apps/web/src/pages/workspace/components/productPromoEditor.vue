<template>
  <el-dialog :modelValue="true" title="Product Promo" width="min(900px, calc(100vw - 24px))" :closeOnClickModal="false"
    :closeOnPressEscape="!busy" :showClose="!busy" :beforeClose="close" appendToBody>
    <div class="editorBody">
      <div class="inputs">
        <label v-for="field in copyFields" :key="field.key">
          <span>{{ translate(field.label) }}</span>
          <el-input v-model="draft[field.key]" :maxlength="field.maxlength" :disabled="busy" :aria-label="translate(field.label)" />
        </label>
        <div v-for="slot in recordingSlots" :key="slot.key" class="recording">
          <label>
            <span>{{ translate(slot.label) }}</span>
            <input type="file" :accept="recordingExtensions" :disabled="busy" @change="upload(slot.key, $event)" />
          </label>
          <small v-if="draft[slot.key]" :title="draft[slot.key]">{{ recordingName(draft[slot.key]) }}</small>
          <small v-else>{{ translate('缺少录屏，请上传') }}</small>
        </div>
      </div>
      <div v-if="state.preview || state.output" class="results">
        <section v-if="state.preview">
          <h3>{{ translate('最近生成的预览帧') }}</h3>
          <img v-if="previewUrl" :src="previewUrl" :alt="translate('Product Promo 预览帧')" @error="mediaError" />
        </section>
        <section v-if="state.output">
          <h3>{{ translate('最近导出的 MP4') }}</h3>
          <video v-if="outputUrl" :src="outputUrl" controls playsinline preload="metadata" :aria-label="translate('播放导出的 MP4')" @error="mediaError" />
        </section>
      </div>
    </div>
    <p v-if="notice" role="status" class="notice">{{ notice }}</p>
    <p v-if="errorText" role="alert" class="error">{{ errorText }}</p>
    <template #footer>
      <div class="actions">
        <el-button :disabled="busy || !dirty" @click="perform('save')">{{ translate('保存文案和录屏') }}</el-button>
        <el-button :disabled="busy || !hasRecordings" @click="perform('preview')">{{ translate('生成预览') }}</el-button>
        <el-button type="primary" :disabled="busy || !hasRecordings" @click="perform('export')">{{ translate('导出 MP4') }}</el-button>
        <el-button v-if="rendering" @click="taskController?.abort()">{{ translate('取消渲染') }}</el-button>
        <el-button v-if="state.output" :disabled="busy" @click="sendOutput">{{ translate('将最近导出的 MP4 发送到剪辑') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import axios from "axios";
import { computed, onScopeDispose, ref, watch } from "vue";
import { translate } from "@lumo/i18n/vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { emptyProductPromoInput, type ProductPromoAction, type ProductPromoInput, type ProductPromoState } from "@/lib/productPromo";

const props = defineProps<{
  directory: string;
  state: ProductPromoState;
  run: (action: ProductPromoAction, input?: ProductPromoInput, signal?: AbortSignal) => Promise<ProductPromoState>;
  send: (output: string, signal: AbortSignal) => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();
const files = useWorkspaceFiles(props.directory);
const draft = ref<ProductPromoInput>({ ...emptyProductPromoInput, ...props.state.input });
watch(() => props.state.input, input => { if (input) draft.value = { ...emptyProductPromoInput, ...input }; });
const dirty = computed(() => (Object.keys(draft.value) as (keyof ProductPromoInput)[])
  .some(key => draft.value[key] !== (props.state.input?.[key] ?? "")));
const copyFields = [
  { key: "title", label: "标题", maxlength: 100 },
  { key: "subtitle", label: "副标题", maxlength: 200 },
  { key: "ending", label: "结尾文案", maxlength: 100 },
] as const;
const recordingSlots = [
  { key: "operationPath", label: "操作录屏" }, { key: "resultPath", label: "结果录屏" },
] as const;
const recordingExtensions = ".mp4,.mov,.webm,.m4v";
const hasRecordings = computed(() => recordingSlots.every(slot => draft.value[slot.key]));
const pending = ref<Exclude<ProductPromoAction, "get"> | "upload" | "send">();
const busy = computed(() => Boolean(pending.value));
const rendering = computed(() => pending.value === "preview" || pending.value === "export");
const errorText = ref("");
const notice = ref("");
let taskController: AbortController | undefined;
onScopeDispose(() => taskController?.abort());

const previewUrl = ref("");
const outputUrl = ref("");
for (const { path, url, mime } of [
  { path: () => props.state.preview, url: previewUrl, mime: "image/png" },
  { path: () => props.state.output, url: outputUrl, mime: "video/mp4" },
]) {
  watch(path, (value, _, onCleanup) => {
    url.value = "";
    if (!value) return;
    const media = files.acquireUrl(value, mime);
    let active = true;
    onCleanup(() => { active = false; media.release(); });
    void media.url.then(src => { if (active) url.value = src; }, () => { if (active) mediaError(); });
  }, { immediate: true });
}
function mediaError() { errorText.value = translate("无法播放或读取渲染文件"); }

async function withTask<T>(action: NonNullable<typeof pending.value>, operation: (signal: AbortSignal) => Promise<T>) {
  if (busy.value) return;
  pending.value = action;
  const controller = new AbortController();
  taskController = controller;
  errorText.value = "";
  try {
    return await operation(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) {
      notice.value = translate("已取消渲染");
    } else {
      errorText.value = axios.isAxiosError<{ message?: string }>(error)
        ? error.response?.data?.message || error.message
        : error instanceof Error ? error.message : translate("Product Promo 操作失败");
      notice.value = "";
    }
  } finally {
    taskController = undefined;
    pending.value = undefined;
  }
}

function perform(action: "save" | "preview" | "export") {
  return withTask(action, async signal => {
    if (action !== "save" && dirty.value) await props.run("save", { ...draft.value }, signal);
    notice.value = action === "preview" ? translate("正在生成预览帧…") : action === "export" ? translate("正在渲染 MP4…") : "";
    const result = await props.run(action, action === "save" ? { ...draft.value } : undefined, signal);
    signal.throwIfAborted();
    if ((action === "preview" && !result.preview) || (action === "export" && !result.output)) throw new Error(translate("渲染没有返回文件"));
    notice.value = action === "save" ? translate("已保存") : action === "preview" ? translate("预览帧已生成") : translate("MP4 已导出");
    return true;
  });
}

function recordingName(path: string) {
  return (path.split(/[\\/]/).at(-1) ?? path).replace(/^[\da-f-]{36}-/i, "");
}

async function upload(slot: "operationPath" | "resultPath", event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  await withTask("upload", async signal => {
    const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (!recordingExtensions.split(",").includes(extension) || !file.size) throw new Error(translate("请选择有效的 MP4、MOV、WebM 或 M4V 录屏"));
    notice.value = translate("正在上传录屏…");
    await files.mkdir("assets").catch(error => {
      if (!axios.isAxiosError(error) || error.response?.data?.data?.code !== "EEXIST") throw error;
    });
    signal.throwIfAborted();
    const name = file.name.slice(0, -extension.length).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 80);
    const path = `assets/${crypto.randomUUID()}-${name}${extension}`;
    await files.write(path, file, true, signal);
    draft.value[slot] = path;
    await props.run("save", { ...draft.value }, signal);
    notice.value = translate("录屏已上传并保存");
  });
}

async function sendOutput() {
  const output = props.state.output;
  if (!output) return;
  const sent = await withTask("send", async signal => {
    if (dirty.value) await props.run("save", { ...draft.value }, signal);
    notice.value = translate("正在发送到剪辑…");
    await props.send(output, signal);
    return true;
  });
  if (sent) emit("close");
}

async function close() {
  if (busy.value || dirty.value && !await perform("save")) return;
  emit("close");
}
defineExpose({ busy, dirty });
</script>

<style scoped lang="scss">
.editorBody {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 24px;
  max-height: 60vh;
  overflow: auto;

  .inputs, .results { display: grid; align-content: start; gap: 14px; min-width: 0; }
  label { display: grid; gap: 6px; }
  .recording {
    padding: 12px;
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--el-border-radius-base);
    input { max-width: 100%; }
    small { display: block; margin-top: 6px; color: var(--el-text-color-secondary); overflow-wrap: anywhere; }
  }
  h3 { margin: 0 0 8px; font-size: var(--fs-body); }
  img, video { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: #15161a; }
}
.notice, .error { margin-block: 12px 0; }
.error { color: var(--el-color-danger); }
.actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.actions .el-button { margin: 0; }
</style>
