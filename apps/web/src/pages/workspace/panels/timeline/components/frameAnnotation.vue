<template>
  <div ref="surface" class="frameAnnotation" tabindex="-1" @keydown.stop @keydown.esc.prevent="emit('cancel')">
    <canvas ref="canvas" :width="frame.width" :height="frame.height" :aria-label="translate('画面标注')"
      @pointerdown.prevent="begin" @pointermove="move" @pointerup="finish" @pointercancel="abortStroke" @lostpointercapture="abortStroke" />
    <div class="annotationTools" role="group" :aria-label="translate('画面标注')">
      <button type="button" :title="translate('框选')" :aria-label="translate('框选')" :aria-pressed="tool === 'box'" @click="tool = 'box'"><icon-square-dashed :size="16" /></button>
      <button type="button" :title="translate('画笔')" :aria-label="translate('画笔')" :aria-pressed="tool === 'brush'" @click="tool = 'brush'"><icon-brush :size="16" /></button>
      <button type="button" :title="translate('撤销')" :aria-label="translate('撤销')" :disabled="!count || saving" @click="undo"><icon-arrow-back-up :size="16" /></button>
      <button type="button" @click="emit('cancel')">{{ translate('取消') }}</button>
      <button class="confirmButton" type="button" :disabled="(!count && !preselected) || drawing || saving" @click="save">{{ translate('加入草稿') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onScopeDispose, ref } from "vue";
import { ElMessage } from "element-plus";
import { IconSquareDashed, IconBrush, IconArrowBackUp } from "@tabler/icons-vue";
import { translate } from "@lumo/i18n/vue";

const props = defineProps<{ frame: HTMLCanvasElement; preselected?: boolean; initialTool?: 'brush' | 'box' }>();
type Point = { x: number; y: number };
type Stroke = { tool: 'brush' | 'box'; points: Point[] };
const emit = defineEmits<{ cancel: []; save: [image: File, boxes: { x: number; y: number; w: number; h: number }[]] }>();
const canvas = ref<HTMLCanvasElement>();
const surface = ref<HTMLDivElement>();
const tool = ref<Stroke['tool']>(props.initialTool ?? 'box');
const count = ref(0);
const saving = ref(false);
const drawing = ref(false);
const strokes: Stroke[] = [];
let current: Stroke | undefined;
let pointer: number | undefined;
let disposed = false;
onScopeDispose(() => { disposed = true; });
onMounted(() => { render(); surface.value?.focus(); });
function point(event: PointerEvent) {
  const rect = canvas.value!.getBoundingClientRect();
  return { x: Math.round(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) * props.frame.width), y: Math.round(Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) * props.frame.height) };
}
function bounds(stroke: Stroke) {
  const a = stroke.points[0]!, b = stroke.points.at(-1)!;
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}
function render() {
  const ctx = canvas.value?.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(props.frame, 0, 0);
  ctx.strokeStyle = ctx.fillStyle = '#111111';
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, Math.min(props.frame.width, props.frame.height) / 190);
  for (const stroke of current ? [...strokes, current] : strokes) {
    if (stroke.tool === 'box') { const { x, y, w, h } = bounds(stroke); ctx.strokeRect(x, y, w, h); continue; }
    const a = stroke.points[0]!;
    ctx.beginPath();
    if (stroke.points.length === 1) { ctx.arc(a.x, a.y, ctx.lineWidth / 2, 0, 2 * Math.PI); ctx.fill(); continue; }
    ctx.moveTo(a.x, a.y);
    for (const p of stroke.points.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
}
function begin(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || saving.value || current) return;
  pointer = event.pointerId;
  canvas.value!.setPointerCapture(pointer);
  current = { tool: tool.value, points: [point(event)] };
  drawing.value = true;
  render();
}
function move(event: PointerEvent) {
  if (event.pointerId !== pointer || !current) return;
  const p = point(event), last = current.points.at(-1)!;
  if (p.x === last.x && p.y === last.y) return;
  if (current.tool === 'box') current.points[1] = p;
  else current.points.push(p);
  render();
}
function abortStroke(event: PointerEvent) {
  if (event.pointerId !== pointer) return;
  current = undefined;
  pointer = undefined;
  drawing.value = false;
  render();
}
function finish(event: PointerEvent) {
  if (!current || event.pointerId !== pointer) return;
  move(event);
  if (current.tool !== 'box' || (bounds(current).w && bounds(current).h)) strokes.push(current);
  count.value = strokes.length;
  abortStroke(event);
}
function undo() { strokes.pop(); count.value = strokes.length; render(); }
function save() {
  if (!canvas.value || saving.value || drawing.value || (!count.value && !props.preselected)) return;
  saving.value = true;
  try {
    canvas.value.toBlob(blob => {
      if (disposed) return;
      saving.value = false;
      if (blob) emit('save', new File([blob], 'frame-annotation.png', { type: 'image/png' }), strokes.filter(s => s.tool === 'box').map(bounds));
      else ElMessage.error(translate('剪辑截图失败'));
    }, 'image/png');
  } catch { saving.value = false; ElMessage.error(translate('剪辑截图失败')); }
}
</script>

<style scoped lang="scss">
.frameAnnotation { position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; background: var(--color-dark); container-type: size;
  canvas { display: block; flex: 0 0 auto; width: auto; height: auto; max-width: 100%; max-height: calc(100cqh - 66px); touch-action: none; cursor: crosshair; }
  .annotationTools { display: flex; align-items: center; flex-wrap: wrap; justify-content: center; gap: 4px; }
  button { display: inline-flex; align-items: center; justify-content: center; min-height: 28px; padding: 0 7px; border-radius: var(--radius-sm); color: #fff; background: rgb(30 30 34 / 92%); font-size: var(--fs-caption); cursor: pointer;
    &[aria-pressed=true], &.confirmButton { background: var(--el-color-primary); color: var(--color-brand-ink); } &:disabled { opacity: .45; cursor: default; } }
}
</style>
