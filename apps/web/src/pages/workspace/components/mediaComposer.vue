<template>
  <section class="mediaComposer" :data-mode="mode" :aria-label="translate(mode === 'image' ? '图片生成' : '视频生成')">
    <!-- 参考位：输入框内部左上，虚线按钮 + 已选缩略图 -->
    <div class="referenceRow">
      <template v-if="frameMode">
        <mediaReferencePicker :label="translate('首帧')" :reference="firstFrame" :directory="directory" accept="image/*" :disabled="busy" @select="firstFrame = $event" @clear="firstFrame = undefined" />
        <mediaReferencePicker :label="translate('尾帧')" :reference="lastFrame" :directory="directory" accept="image/*" :disabled="busy" @select="lastFrame = $event" @clear="lastFrame = undefined" />
      </template>
      <template v-else-if="referenceAccept">
        <mediaReferencePicker v-for="(item, index) in references" :key="index" :directory="directory" :reference="item" :label="`${translate('参考')}${index + 1}`" :accept="referenceAccept" :disabled="busy" @select="references[index] = $event" @clear="removeReference(index)" />
        <mediaReferencePicker v-if="videoMode !== 'singleImage' || !references.length" ref="picker" :directory="directory" :label="mode === 'image' ? translate('图片参考') : translate('素材参考')" :accept="referenceAccept" :disabled="busy" @select="appendReference" />
      </template>
      <p v-if="!referenceAccept && !frameMode" class="referenceHint">{{ translate('当前模型不需要参考素材') }}</p>
    </div>

    <textarea ref="input" v-model="prompt" :disabled="busy" :rows="rows" :placeholder="placeholder" :aria-label="translate('生成提示词')" @keydown="handleKey" />

    <div class="composerBar">
      <el-popover trigger="click" placement="top-start" :width="188" popper-class="composerPopper">
        <template #reference>
          <button class="barButton" type="button" :disabled="busy" :aria-label="translate('切换模式')">
            <component :is="mode === 'image' ? IconPhoto : IconMovie" :size="16" aria-hidden="true" />
            <span>{{ translate(mode === 'image' ? '图片生成' : '视频生成') }}</span>
            <icon-chevron-down :size="12" aria-hidden="true" />
          </button>
        </template>
        <div class="popoverMenu">
          <button type="button" @click="emit('update:mode', 'agent')"><icon-sparkles :size="15" aria-hidden="true" /><span>{{ translate('Agent') }}</span></button>
          <button type="button" :class="{ on: mode === 'image' }" @click="emit('update:mode', 'image')"><icon-photo :size="15" aria-hidden="true" /><span>{{ translate('图片生成') }}</span></button>
          <button type="button" :class="{ on: mode === 'video' }" @click="emit('update:mode', 'video')"><icon-movie :size="15" aria-hidden="true" /><span>{{ translate('视频生成') }}</span></button>
        </div>
      </el-popover>

      <el-popover trigger="click" placement="top-start" :width="300" popper-class="composerPopper">
        <template #reference>
          <button class="barButton modelButton" type="button" :disabled="busy || !models.length" :aria-label="translate('选择模型')">
            <span>{{ model?.label ?? (loading ? translate('加载模型中') : translate('无可用模型')) }}</span>
            <icon-chevron-down :size="12" aria-hidden="true" />
          </button>
        </template>
        <div class="popoverMenu modelMenu">
          <p v-if="!models.length" class="menuEmpty">{{ loading ? translate('加载模型中') : translate('请在模型设置中配置可用模型') }}</p>
          <button v-for="item in models" :key="getNodeModelKey(item)" type="button" :class="{ on: form.model === getNodeModelKey(item) }" @click="form.model = getNodeModelKey(item)">
            <span class="menuLabel">{{ item.label }}</span><em>{{ item.providerLabel }}</em>
          </button>
          <button v-if="!models.length && !loading" class="menuAction" type="button" @click="loadModels">{{ translate('刷新模型') }}</button>
        </div>
      </el-popover>

      <el-popover trigger="click" placement="top-end" :width="320" popper-class="composerPopper paramPopper">
        <template #reference>
          <button class="barButton iconOnly" type="button" :disabled="busy || !model" :aria-label="translate('生成参数')" :title="translate('生成参数')">
            <icon-adjustments :size="17" aria-hidden="true" />
          </button>
        </template>
        <div class="paramPanel">
          <div v-if="mode === 'video' && model?.mode?.length" class="paramField">
            <span>{{ translate('生成方式') }}</span>
            <select v-model="videoModeKey" :disabled="busy">
              <option v-for="item in model.mode" :key="JSON.stringify(item)" :value="JSON.stringify(item)">{{ Array.isArray(item) ? translate('混合参考') : translate(modeLabels[item] || item) }}</option>
            </select>
          </div>
          <div v-if="mode === 'image' && ratioOptions.length" class="paramField">
            <span>{{ translate('画幅比例') }}</span>
            <select v-model="form.ratio" :disabled="busy"><option v-for="item in ratioOptions" :key="item">{{ item }}</option></select>
          </div>
          <div v-if="mode === 'video'" class="paramField">
            <span>{{ translate('画幅比例') }}</span>
            <select v-model="form.ratio" :disabled="busy"><option v-for="item in ratios" :key="item">{{ item }}</option></select>
          </div>
          <div v-if="mode === 'image' && sizeOptions.length" class="paramField">
            <span>{{ translate('分辨率') }}</span>
            <select v-model="form.size" :disabled="busy"><option v-for="item in sizeOptions" :key="item">{{ item }}</option></select>
          </div>
          <div v-if="mode === 'video' && durations.length" class="paramField">
            <span>{{ translate('时长') }}</span>
            <select v-model="duration" :disabled="busy"><option v-for="item in durations" :key="item" :value="item">{{ item }}s</option></select>
          </div>
          <div v-if="mode === 'video' && resolutions.length" class="paramField">
            <span>{{ translate('分辨率') }}</span>
            <select v-model="resolution" :disabled="busy"><option v-for="item in resolutions" :key="item">{{ item }}</option></select>
          </div>
          <div v-if="model?.rules?.length" class="paramField">
            <span>{{ translate('模型参数') }}</span>
            <modelForm v-model="form.other" :rules="model.rules" :disabled="busy" />
          </div>
          <div v-if="mode === 'video' && model?.audio === 'optional'" class="paramField">
            <span>{{ translate('生成音频') }}</span>
            <select v-model="audio" :disabled="busy"><option :value="true">{{ translate('生成') }}</option><option :value="false">{{ translate('不生成') }}</option></select>
          </div>
          <div class="paramField">
            <span>{{ translate('数量') }}</span>
            <select v-model="count" :disabled="busy"><option v-for="n in 4" :key="n" :value="n">{{ n }}</option></select>
          </div>
        </div>
      </el-popover>

      <span class="barStatus" role="status">{{ status || validation || quoteLabel }}</span>
      <button class="sendButton" type="button" :disabled="!canSubmit" :aria-label="translate('提交生成')" :title="translate('提交生成')" @click="submit"><icon-arrow-up :size="16" /></button>
    </div>

    <div v-if="error" class="composerError" role="alert">{{ error }}</div>
    <div v-if="results.length" class="resultList">
      <div v-for="item in results" :key="item.path" class="result">
        <mentionThumbnail :thumbnail="{ url: item.path, mimeType: item.mimeType }" :directory="directory" />
        <span :title="item.path">{{ item.path.split('/').at(-1) }}</span>
        <button type="button" @click="publish('lumo:composer-add-to-timeline', directory, [item])">{{ translate('加入时间线') }}</button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { ElMessageBox, ElPopover } from 'element-plus';
import { IconAdjustmentsHorizontal, IconArrowUp, IconChevronDown, IconMovie, IconPhoto, IconSparkles } from '@tabler/icons-vue';
import { translate } from '@lumo/i18n/vue';
import { getNodeModelKey, getNodeModelIdentity, findNodeModel, useNodeAi, type NodeMediaModel, type NodeMediaPrice, type NodeMediaPriceRequest, type NodeImageResult, type NodeVideoRequest, type NodeVideoResult } from '@lumo/nodes-scaffold/nodeAi';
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
const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4'];
const count = ref(1), audio = ref(true), prompt = ref(''), rows = ref(2);
const input = ref<HTMLTextAreaElement>();
const videoModeKey = ref('');
const videoMode = computed(() => model.value?.mode?.find(item => JSON.stringify(item) === videoModeKey.value) as NodeVideoRequest['mode']);
const modeLabels: Record<string, string> = { text: '文生视频', singleImage: '单图参考', startEndRequired: '首尾帧必填', endFrameOptional: '尾帧可选', startFrameOptional: '首帧可选' };
const frameMode = computed(() => ['startEndRequired', 'endFrameOptional', 'startFrameOptional'].includes(String(videoMode.value)));
const firstFrame = ref<MediaReference>(), lastFrame = ref<MediaReference>(), references = ref<MediaReference[]>([]);
const picker = ref<InstanceType<typeof mediaReferencePicker>>();
const referenceAccept = computed(() => {
  if (props.mode === 'image' || videoMode.value === 'singleImage') return 'image/*';
  if (!Array.isArray(videoMode.value)) return '';
  return videoMode.value.filter(rule => Number(rule.split(':')[1]) > 0).map(rule => rule.split('Reference:')[0] + '/*').join(',');
});
const placeholder = computed(() => props.mode === 'image'
  ? translate('描述要生成的图片，回车直接生成并扣积分。提问、剪辑请切到 Agent')
  : translate('描述你想做的视频，也可以上传素材，告诉我想怎么剪…'));

const duration = ref<number>(), resolution = ref<string>();
const mappings = computed(() => model.value?.durationResolutionMap ?? []);
const durations = computed(() => [...new Set(mappings.value.flatMap(rule => rule.duration))].sort((a, b) => a - b));
const resolutions = computed(() => [...new Set(mappings.value.filter(rule => duration.value && rule.duration.includes(duration.value)).flatMap(rule => rule.resolution))]);
watch(durations, values => { if (!values.includes(duration.value!)) duration.value = values[0]; }, { immediate: true });
watch(resolutions, values => { if (!values.includes(resolution.value!)) resolution.value = values[0]; }, { immediate: true });
watch(models, values => { if (!findNodeModel(values, form.value.model)) form.value.model = values[0] ? getNodeModelKey(values[0]) : ''; }, { immediate: true });
watch(model, choice => {
  const modes = choice?.mode ?? [];
  if (modes.some(item => JSON.stringify(item) === videoModeKey.value)) return;
  videoModeKey.value = JSON.stringify(modes.find(item => item === 'endFrameOptional' || item === 'startEndRequired' || item === 'startFrameOptional') ?? modes.find(item => item === 'singleImage') ?? modes[0]) ?? '';
});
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

const validation = computed(() => {
  if (!props.directory) return translate('请先打开项目');
  if (!loading.value && !model.value) return translate('请在模型设置中配置可用模型');
  if (props.mode !== 'video') return '';
  const mode = videoMode.value;
  if (frameMode.value && ((mode !== 'startFrameOptional' && !firstFrame.value) || (mode !== 'endFrameOptional' && !lastFrame.value))) return translate('请补齐当前模式要求的帧');
  if (mode === 'singleImage' && references.value.length !== 1) return translate('请选择一张参考图');
  if (Array.isArray(mode)) {
    if (!references.value.length) return translate('请选择参考素材');
    for (const kind of ['image', 'video', 'audio']) {
      const max = Number(mode.find(rule => rule.startsWith(`${kind}Reference:`))?.split(':')[1] ?? 0);
      if (references.value.filter(item => item.mimeType.startsWith(`${kind}/`)).length > max) return translate('参考素材数量超出当前模型限制');
    }
  }
  return '';
});

const request = computed<Exclude<NodeMediaPriceRequest, { mediaType: 'audio' }> | undefined>(() => {
  if (!model.value || validation.value) return;
  const common = { ...getNodeModelIdentity(model.value), directory: props.directory, outputDirectory: 'assets/composer', prompt: prompt.value.trim(), ratio: form.value.ratio, other: { ...form.value.other } };
  if (props.mode === 'image') return { ...common, mediaType: 'image', size: form.value.size, images: [...references.value] };
  const input: NodeVideoRequest = { ...common, duration: duration.value, resolution: resolution.value, mode: videoMode.value, generateAudio: model.value.audio === 'optional' ? audio.value : model.value.audio, referenceOrder: [] };
  if (frameMode.value) {
    if (firstFrame.value) { input.firstFrame = firstFrame.value; input.referenceOrder!.push({ type: 'firstFrame' }); }
    if (lastFrame.value) { input.lastFrame = lastFrame.value; input.referenceOrder!.push({ type: 'lastFrame' }); }
  } else if (referenceAccept.value) {
    for (const item of references.value) {
      const type = item.mimeType.split('/')[0] as 'image' | 'video' | 'audio';
      const group = type === 'image' ? 'images' : type === 'video' ? 'videos' : 'audios';
      const index = (input[group] ??= []).push(item) - 1;
      input.referenceOrder!.push({ type, index });
    }
  }
  return { ...input, mediaType: 'video' };
});

const price = shallowRef<NodeMediaPrice | null>(null), pricing = ref(false), priceError = ref('');
watch(request, (value, _, cleanup) => {
  price.value = null; priceError.value = ''; pricing.value = !!value && !!model.value?.supportsPrice;
  if (!value || !pricing.value) return;
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    try { const quote = await ai.getMediaPrice(value, controller.signal); if (!controller.signal.aborted) price.value = quote; }
    catch (failure) { if (!controller.signal.aborted) priceError.value = failure instanceof Error ? failure.message : translate('报价失败'); }
    finally { if (!controller.signal.aborted) pricing.value = false; }
  }, 350);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true, flush: 'sync' });
const quoteLabel = computed(() => pricing.value ? translate('正在估价…') : price.value ? `${translate('预计扣费')} ${price.value.price} × ${count.value}` : priceError.value || translate('供应商未提供报价'));
const canSubmit = computed(() => !busy.value && !!request.value && !!prompt.value.trim() && !pricing.value);

function appendReference(item: MediaReference) { references.value.push(item); }
function removeReference(index: number) { references.value.splice(index, 1); }
function handleKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === '@' && picker.value) { event.preventDefault(); picker.value.show(); }
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); }
}
watch(prompt, value => { rows.value = Math.min(8, Math.max(2, value.split('\n').length + Math.floor(value.length / 42))); });
function publish(event: string, directory: string, list: Result[]) { window.dispatchEvent(new CustomEvent(event, { detail: { directory, results: list } })); }

async function submit() {
  const value = request.value;
  if (!value || !canSubmit.value) return;
  const quantity = count.value, controller = operation = new AbortController();
  busy.value = true; error.value = '';
  try {
    const ok = await ElMessageBox.confirm(`${model.value!.label} · ${quantity} ${translate('次请求')}\n${quoteLabel.value}`, translate('确认生成用量与报价'), { confirmButtonText: translate('确认生成'), cancelButtonText: translate('取消'), closeOnClickModal: false }).then(() => true, () => false);
    if (!ok) return;
    for (let index = 0; index < quantity; index++) {
      controller.signal.throwIfAborted(); status.value = `${translate('正在生成')} ${index + 1}/${quantity}`;
      const generated = value.mediaType === 'image' ? await ai.generateImage(value, controller.signal) : await ai.generateVideo(value, controller.signal);
      controller.signal.throwIfAborted();
      if (!generated.length) throw new Error(translate('供应商未返回素材'));
      results.value.push(...generated); publish('lumo:composer-generated', value.directory, generated);
    }
  } catch (failure) { if (!controller.signal.aborted) error.value = failure instanceof Error ? failure.message : translate('生成失败'); }
  finally { busy.value = false; status.value = ''; operation = undefined; }
}

// 生成输入框出现后直接聚焦，和 Agent 输入框保持一致的输入手感。
watch(() => props.mode, async () => { await nextTick(); input.value?.focus(); }, { immediate: true });
</script>

<style scoped lang="scss">
.mediaComposer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 12px 12px 8px;
  color: var(--el-text-color-primary);
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color);
  border-radius: var(--ui-radius-large);

  .referenceRow { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; align-items: center; }
  .referenceHint { margin: 0; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); }

  textarea {
    width: 100%;
    min-height: 44px;
    max-height: 180px;
    box-sizing: border-box;
    padding: 0 2px;
    color: inherit;
    font: inherit;
    font-size: var(--fs-body-sm);
    line-height: 1.6;
    background: transparent;
    border: 0;
    outline: none;
    resize: none;

    &::placeholder { color: var(--el-text-color-placeholder); }
  }

  .composerBar {
    display: flex;
    gap: 2px;
    align-items: center;
    min-width: 0;

    .barButton {
      display: inline-flex;
      flex: 0 0 auto;
      gap: 4px;
      align-items: center;
      height: 26px;
      padding: 0 6px;
      color: var(--el-text-color-regular);
      font: inherit;
      font-size: var(--fs-caption);
      white-space: nowrap;
      background: transparent;
      border: 0;
      border-radius: var(--ui-radius-small);
      cursor: pointer;

      &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
      &:disabled { opacity: .45; cursor: not-allowed; }
      &.iconOnly { padding: 0 5px; }
    }

    .modelButton span { max-width: 118px; overflow: hidden; text-overflow: ellipsis; }
    .barStatus {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      padding-inline-start: 4px;
      color: var(--el-text-color-placeholder);
      font-size: var(--fs-caption-2);
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .sendButton {
      display: grid;
      flex: 0 0 auto;
      place-items: center;
      width: 30px;
      height: 30px;
      padding: 0;
      // 341 §7.2：日常主按钮改中性（浅底深字 + 细边框），橙色只留首次引导与激活态。
      color: var(--el-text-color-primary);
      background: var(--el-bg-color-overlay);
      border: 1px solid var(--el-text-color-placeholder);
      border-radius: 50%;
      cursor: pointer;

      &:hover:not(:disabled) { background: var(--el-fill-color-light); border-color: var(--el-text-color-regular); }
      &:disabled { color: var(--el-text-color-disabled); background: var(--el-fill-color); border-color: var(--el-border-color-lighter); cursor: default; }
    }
  }

  .composerError { margin: 0; color: var(--el-color-danger); font-size: var(--fs-caption); overflow-wrap: anywhere; }

  .resultList { display: flex; flex-direction: column; gap: 4px; }
  .result {
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
    font-size: var(--fs-caption);

    span { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    button { flex: 0 0 auto; padding: 2px 8px; color: var(--color-accent); font: inherit; font-size: var(--fs-caption); background: transparent; border: 0; cursor: pointer; }
  }
}
</style>

<style lang="scss">
.el-popover.composerPopper {

  padding: 6px !important;
  border-radius: var(--ui-radius-large) !important;

  .popoverMenu { display: flex; flex-direction: column; }
  .popoverMenu button {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    padding: 7px 8px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: var(--fs-label);
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius-small);
    cursor: pointer;

    &:hover { background: var(--el-fill-color-light); }
    &.on { color: var(--color-accent); background: var(--el-fill-color); }
    em { margin-inline-start: auto; color: var(--el-text-color-placeholder); font-size: var(--fs-caption-2); font-style: normal; }
  }
  .menuLabel { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .menuEmpty { margin: 6px 8px; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); }
  .menuAction { justify-content: flex-start; color: var(--color-accent); }

  .paramPanel { display: flex; flex-direction: column; gap: 10px; padding: 4px 6px; max-height: min(60vh, 520px); overflow-y: auto; }
  .paramField {
    display: flex;
    flex-direction: column;
    gap: 4px;

    span { color: var(--el-text-color-regular); font-size: var(--fs-caption); }
    select {
      width: 100%;
      height: 30px;
      padding: 0 8px;
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: var(--fs-label);
      background: var(--el-fill-color-lighter);
      border: 1px solid var(--el-border-color-lighter);
      border-radius: var(--ui-radius);
      cursor: pointer;
    }
  }
}
</style>
