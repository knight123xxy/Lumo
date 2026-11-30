<template>
  <section class="mediaComposer" :aria-label="translate('媒体生成')">
    <div v-if="frameMode" class="references">
      <mediaReferencePicker ref="picker" :label="translate('首帧')" :reference="firstFrame" :directory="directory" accept="image/*" :disabled="busy" @select="firstFrame = $event" @clear="firstFrame = undefined" />
      <mediaReferencePicker :label="translate('尾帧')" :reference="lastFrame" :directory="directory" accept="image/*" :disabled="busy" @select="lastFrame = $event" @clear="lastFrame = undefined" />
    </div>
    <div v-else-if="referenceAccept" class="references">
      <mediaReferencePicker v-for="(item, i) in references" :key="i" :directory="directory" :reference="item" :label="`${translate('参考')} ${i + 1}`" :accept="referenceAccept" :disabled="busy" @select="references[i] = $event" @clear="removeReference(i)" />
      <mediaReferencePicker v-if="videoMode !== 'singleImage' || !references.length" ref="picker" :directory="directory" :label="mode === 'image' ? translate('参考图') : translate('@ 引用素材')" :accept="referenceAccept" :disabled="busy" @select="appendReference" @close="mentionPosition = undefined" />
    </div>
    <textarea v-model="prompt" :disabled="busy" :placeholder="mode === 'image' ? translate('描述你想生成的图片…') : translate('描述画面、动作与镜头…')" :aria-label="translate('生成提示词')" rows="2" @keydown="handleKey" />
    <div class="controls">
      <select :value="mode" :aria-label="translate('创作模式')" :disabled="busy" @change="changeMode"><option value="agent">Agent</option><option value="image">{{ translate('图片生成') }}</option><option value="video">{{ translate('视频生成') }}</option></select>
      <select v-model="form.model" class="modelSelect" :aria-label="translate('模型')" :disabled="busy || !models.length"><option v-if="!models.length" value="">{{ loading ? translate('加载模型中') : translate('无可用模型') }}</option><option v-for="item in models" :key="getNodeModelKey(item)" :value="getNodeModelKey(item)">{{ item.providerLabel }} · {{ item.label }}</option></select>
      <select v-if="mode === 'video' && model?.mode?.length" v-model="videoModeKey" :disabled="busy" :aria-label="translate('视频生成模式')"><option v-for="item in model.mode" :key="JSON.stringify(item)" :value="JSON.stringify(item)">{{ Array.isArray(item) ? translate('混合参考') : translate(modeLabels[item] || item) }}</option></select>
      <select v-if="model" v-model="form.ratio" :disabled="busy" :aria-label="translate('画幅比例')"><option v-for="ratio in ratios" :key="ratio">{{ ratio }}</option></select>
      <select v-if="mode === 'image' && model" v-model="form.size" :disabled="busy" :aria-label="translate('分辨率')"><option v-for="size in sizeOptions" :key="size">{{ size }}</option></select>
      <select v-if="mode === 'video' && durations.length" v-model="duration" :disabled="busy" :aria-label="translate('时长')"><option v-for="n in durations" :key="n" :value="n">{{ n }}s</option></select>
      <select v-if="mode === 'video' && resolutions.length" v-model="resolution" :disabled="busy" :aria-label="translate('分辨率')"><option v-for="r in resolutions" :key="r">{{ r }}</option></select>
      <label v-if="mode === 'video' && model?.audio === 'optional'"><input v-model="audio" type="checkbox" :disabled="busy" />{{ translate('生成音频') }}</label>
      <select v-model="count" :disabled="busy" :aria-label="translate('生成数量')"><option v-for="n in 4" :key="n" :value="n">×{{ n }}</option></select>
      <el-popover v-if="model?.rules?.length" trigger="click" placement="top" :width="260"><template #reference><button type="button" :disabled="busy">{{ translate('模型参数') }}</button></template><modelForm v-model="form.other" :rules="model.rules" :disabled="busy" /></el-popover>
    </div>
    <div class="submitRow"><span role="status" :title="price?.tips">{{ status || validation || quoteLabel }}</span><button v-if="!models.length && !loading" type="button" @click="loadModels">{{ translate('刷新模型') }}</button><button class="submit" type="button" :disabled="!canSubmit" :aria-label="translate('提交生成')" @click="submit"><icon-arrow-up :size="17" /></button></div>
    <div v-if="error" class="error" role="alert">{{ error }}</div>
    <div v-for="item in results" :key="item.path" class="result"><mentionThumbnail :thumbnail="{ url: item.path, mimeType: item.mimeType }" :directory="directory" /><span :title="item.path">{{ item.path.split('/').at(-1) }}</span><button type="button" @click="publish('lumo:composer-add-to-timeline', directory, [item])">{{ translate('加入时间线') }}</button></div>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, shallowRef, watch, onScopeDispose } from 'vue';
import { ElMessageBox, ElPopover } from 'element-plus';
import { IconArrowUp } from '@tabler/icons-vue';
import { translate } from '@lumo/i18n/vue';
import { getNodeModelKey, getNodeModelIdentity, findNodeModel, useNodeAi, type NodeMediaModel, type NodeMediaPrice, type NodeMediaPriceRequest, type NodeImageResult, type NodeVideoResult, type NodeVideoRequest } from '@lumo/nodes-scaffold/nodeAi';
import { useImageModelForm } from '@lumo/node-shared/useModelForm';
import modelForm from '@lumo/node-shared/modelForm';
import type { MediaReference } from '@lumo/tools-scaffold/runtime';
import mentionThumbnail from '@/components/agent/mentionThumbnail.vue';
import mediaReferencePicker from './mediaReferencePicker.vue';

type Mode = 'image' | 'video';
type Result = NodeImageResult | NodeVideoResult;
const props = defineProps<{ mode: Mode; directory: string }>();
const emit = defineEmits<{ 'update:mode': [mode: Mode | 'agent'] }>();
const ai = useNodeAi({ onModelsChanged: loadModels });
const catalog = shallowRef<NodeMediaModel[]>([]);
const models = computed(() => catalog.value.filter(item => item.type === props.mode));
const loading = ref(true), busy = ref(false), status = ref(''), error = ref('');
const form = ref({ model: '', other: {} as Record<string, unknown>, size: '', ratio: '16:9' });
const model = computed(() => findNodeModel(models.value, form.value.model));
const { sizeOptions, ratioOptions } = useImageModelForm(form, model);
const ratios = computed(() => props.mode === 'image' ? ratioOptions.value : ['16:9', '9:16', '1:1', '4:3', '3:4']);
const count = ref(1), audio = ref(true), prompt = ref('');
const videoModeKey = ref('');
const videoMode = computed(() => model.value?.mode?.find(item => JSON.stringify(item) === videoModeKey.value) as NodeVideoRequest['mode']);
const modeLabels: Record<string,string> = { text: '文生视频', singleImage: '单图参考', startEndRequired: '首尾帧必填', endFrameOptional: '尾帧可选', startFrameOptional: '首帧可选' };
const frameMode = computed(() => ['startEndRequired','endFrameOptional','startFrameOptional'].includes(String(videoMode.value)));
const firstFrame = ref<MediaReference>(), lastFrame = ref<MediaReference>(), references = ref<MediaReference[]>([]);
const picker = ref<InstanceType<typeof mediaReferencePicker>>();
const referenceAccept = computed(() => {
  if (props.mode === 'image' || videoMode.value === 'singleImage') return 'image/*';
  if (!Array.isArray(videoMode.value)) return '';
  return videoMode.value.filter(rule => Number(rule.split(':')[1]) > 0).map(rule => rule.split('Reference:')[0] + '/*').join(',');
});
const duration = ref<number>(), resolution = ref<string>();
const mappings = computed(() => model.value?.durationResolutionMap ?? []);
const durations = computed(() => [...new Set(mappings.value.flatMap(rule => rule.duration))].sort((a,b) => a-b));
const resolutions = computed(() => [...new Set(mappings.value.filter(rule => duration.value && rule.duration.includes(duration.value)).flatMap(rule => rule.resolution))]);
watch(durations, values => { if (!values.includes(duration.value!)) duration.value = values[0]; }, { immediate: true });
watch(resolutions, values => { if (!values.includes(resolution.value!)) resolution.value = values[0]; }, { immediate: true });
watch(models, values => { if (!findNodeModel(values, form.value.model)) form.value.model = values[0] ? getNodeModelKey(values[0]) : ''; }, { immediate: true });
watch(model, choice => { const modes = choice?.mode ?? []; if (!modes.some(item => JSON.stringify(item) === videoModeKey.value)) videoModeKey.value = JSON.stringify(modes.find(item => item === 'endFrameOptional' || item === 'startEndRequired' || item === 'startFrameOptional') ?? modes.find(item => item === 'singleImage') ?? modes[0]) ?? ''; });
const results = ref<Result[]>([]);
let operation: AbortController | undefined;
watch([() => props.mode, () => props.directory], () => {
  operation?.abort(); references.value = []; firstFrame.value = lastFrame.value = undefined; prompt.value = ''; results.value = []; error.value = ''; status.value = '';
}, { flush: 'sync' });
onScopeDispose(() => operation?.abort());
async function loadModels() {
  loading.value = true; error.value = '';
  try { catalog.value = await ai.getMediaModels(); }
  catch (failure) { error.value = failure instanceof Error ? failure.message : translate('读取模型失败'); }
  finally { loading.value = false; }
}
void loadModels();
function changeMode(event: Event) { emit('update:mode', (event.target as HTMLSelectElement).value as Mode | 'agent'); }
const validation = computed(() => {
  if (!props.directory) return translate('请先打开项目');
  if (!loading.value && !model.value) return translate('请在模型设置中配置可用模型');
  if (props.mode !== 'video') return '';
  const mode = videoMode.value;
  if (frameMode.value && ((mode !== 'startFrameOptional' && !firstFrame.value) || (mode !== 'endFrameOptional' && !lastFrame.value))) return translate('请补齐当前模式要求的帧');
  if (mode === 'singleImage' && references.value.length !== 1) return translate('请选择一张参考图');
  if (Array.isArray(mode)) {
    if (!references.value.length) return translate('请选择参考素材');
    for (const kind of ['image','video','audio']) {
      const max = Number(mode.find(rule => rule.startsWith(`${kind}Reference:`))?.split(':')[1] ?? 0);
      if (references.value.filter(item => item.mimeType.startsWith(`${kind}/`)).length > max) return translate('参考素材数量超出当前模型限制');
    }
  }
  return '';
});
const request = computed<Exclude<NodeMediaPriceRequest, {mediaType:'audio'}> | undefined>(() => {
  if (!model.value || validation.value) return;
  const common = { ...getNodeModelIdentity(model.value), directory: props.directory, outputDirectory: 'assets/composer', prompt: prompt.value.trim(), ratio: form.value.ratio, other: { ...form.value.other } };
  if (props.mode === 'image') return { ...common, mediaType: 'image', size: form.value.size, images: [...references.value] };
  const input: NodeVideoRequest = { ...common, duration: duration.value, resolution: resolution.value, mode: videoMode.value, generateAudio: model.value.audio === 'optional' ? audio.value : model.value.audio, referenceOrder: [] };
  if (frameMode.value) {
    if (firstFrame.value) { input.firstFrame = firstFrame.value; input.referenceOrder!.push({ type: 'firstFrame' }); }
    if (lastFrame.value) { input.lastFrame = lastFrame.value; input.referenceOrder!.push({ type: 'lastFrame' }); }
  } else if (referenceAccept.value) {
    for (const item of references.value) {
      const type = item.mimeType.split('/')[0] as 'image'|'video'|'audio';
      const group = type === 'image' ? 'images' : type === 'video' ? 'videos' : 'audios';
      const index = (input[group] ??= []).push(item) - 1;
      input.referenceOrder!.push({ type, index });
    }
  }
  return { ...input, mediaType: 'video' };
});
const price = shallowRef<NodeMediaPrice | null>(null), pricing = ref(false), priceError = ref('');
watch(request, (input, _, cleanup) => {
  price.value = null; priceError.value = ''; pricing.value = !!input && !!model.value?.supportsPrice;
  if (!input || !pricing.value) return;
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    try { const quote = await ai.getMediaPrice(input, controller.signal); if (!controller.signal.aborted) price.value = quote; }
    catch (failure) { if (!controller.signal.aborted) priceError.value = failure instanceof Error ? failure.message : translate('报价失败'); }
    finally { if (!controller.signal.aborted) pricing.value = false; }
  }, 350);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true, flush: 'sync' });
const quoteLabel = computed(() => pricing.value ? translate('正在估价…') : price.value ? `${translate('预计扣费')} ${price.value.price} × ${count.value}` : priceError.value || translate('供应商未提供报价'));
const canSubmit = computed(() => !busy.value && !!request.value && !!prompt.value.trim() && !pricing.value);
let mentionPosition: number | undefined;
function appendReference(item: MediaReference) {
  references.value.push(item);
  if (mentionPosition === undefined) return;
  const position = mentionPosition;
  mentionPosition = undefined;
  prompt.value = `${prompt.value.slice(0, position)}{{ref ${references.value.length}}}${prompt.value.slice(position)}`;
}
function removeReference(index: number) {
  references.value.splice(index, 1);
  prompt.value = prompt.value.replace(/\{\{ref (\d+)\}\}/g, (match, n: string) => Number(n) <= index ? match : Number(n) === index + 1 ? '' : `{{ref ${Number(n) - 1}}}`);
}
function handleKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === '@' && picker.value) {
    event.preventDefault();
    if (!frameMode.value) mentionPosition = (event.target as HTMLTextAreaElement).selectionStart;
    picker.value.show();
  }
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); }
}
function publish(event: string, directory: string, results: Result[]) { window.dispatchEvent(new CustomEvent(event, { detail: { directory, results } })); }
async function submit() {
  const input = request.value;
  if (!input || !canSubmit.value) return;
  const quantity = count.value, controller = operation = new AbortController();
  busy.value = true; error.value = '';
  try {
    const ok = await ElMessageBox.confirm(`${model.value!.label} · ${quantity} ${translate('次请求')}\n${quoteLabel.value}`, translate('确认生成用量与报价'), { confirmButtonText: translate('确认生成'), cancelButtonText: translate('取消'), closeOnClickModal: false }).then(() => true, () => false);
    if (!ok) return;
    for (let i = 0; i < quantity; i++) {
      controller.signal.throwIfAborted(); status.value = `${translate('正在生成')} ${i+1}/${quantity}`;
      const generated = input.mediaType === 'image' ? await ai.generateImage(input, controller.signal) : await ai.generateVideo(input, controller.signal);
      controller.signal.throwIfAborted();
      if (!generated.length) throw new Error(translate('供应商未返回素材'));
      results.value.push(...generated); publish('lumo:composer-generated', input.directory, generated);
    }
  } catch (failure) { if (!controller.signal.aborted) error.value = failure instanceof Error ? failure.message : translate('生成失败'); }
  finally { busy.value = false; status.value = ''; operation = undefined; }
}
</script>
<style scoped lang="scss">
.mediaComposer { min-width: 0; width: 100%; box-sizing: border-box; padding: 10px 12px; display: grid; gap: 8px; border-radius: 16px; border: 1px solid var(--el-border-color); background: var(--el-bg-color); color: var(--el-text-color-primary); font-size: 12px;
  .references, .controls, .submitRow, .result { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
  textarea { width: 100%; box-sizing: border-box; resize: vertical; min-height: 44px; max-height: 160px; padding: 2px; border: 0; color: inherit; background: transparent; font: inherit; font-size: 14px; }
  select, button { max-width: 100%; min-width: 0; border: none; border-radius: 7px; padding: 4px 6px; background: var(--el-fill-color-light); color: inherit; font: inherit; cursor: pointer; }
  .modelSelect { max-width: min(180px,100%); }
  .submitRow { span { flex: 1; color: var(--el-text-color-secondary); overflow-wrap: anywhere; } .submit { display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border-radius: 50%; background: #e76d48; color: white; &:disabled { opacity: .5; cursor: default; } } }
  .result span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .error { color: var(--el-color-danger); overflow-wrap: anywhere; }
}
</style>
