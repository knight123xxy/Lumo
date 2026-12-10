<template>
  <div ref="ruler" class="timelineRuler" :style="{ width: `${gutter + rulerContentWidth}px` }"
    @pointerdown="startSeek" @pointermove="moveSeek" @pointerup="endSeek" @pointercancel="endSeek">
    <div class="rulerGutter" :style="{ width: `${gutter}px` }" />
    <div v-for="tick in ticks" :key="tick.seconds" class="tick" :class="{ major: tick.major }" :style="{ left: `${gutter + tick.seconds * pixelsPerSecond}px` }">
      <span v-if="tick.major" class="tickLabel">{{ tick.label }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { formatTime } from "../timelineModel";

const props = defineProps<{ duration: number; pixelsPerSecond: number; gutter: number }>();
const emit = defineEmits<{ seek: [time: number] }>();

const rulerContentWidth = computed(() => Math.max(600, props.duration * props.pixelsPerSecond + 200));

const ticks = computed(() => {
  const seconds = Math.max(Math.ceil(props.duration), 30);
  const result: { seconds: number; major: boolean; label: string }[] = [];
  for (let second = 0; second <= seconds; second++) {
    result.push({ seconds: second, major: second % 5 === 0, label: formatTime(second) });
  }
  return result;
});

const ruler = ref<HTMLElement>();
let dragging = false;

function timeAt(clientX: number) {
  const element = ruler.value;
  if (!element) return 0;
  return Math.max(0, (clientX - element.getBoundingClientRect().left - props.gutter) / props.pixelsPerSecond);
}

// ACT: 只在 pointerdown 生效时无法拖动刷选——必须按住移动；用指针捕获保证移出刻度尺也不断。
function startSeek(event: PointerEvent) {
  if (event.button !== 0) return;
  dragging = true;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  emit("seek", timeAt(event.clientX));
}

function moveSeek(event: PointerEvent) {
  if (!dragging) return;
  emit("seek", timeAt(event.clientX));
}

function endSeek(event: PointerEvent) {
  if (!dragging) return;
  dragging = false;
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
}
</script>

<style scoped lang="scss">
.timelineRuler {
  position: relative;
  display: flex;
  flex: 0 0 28px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-light);
  cursor: text;

  .rulerGutter {
    flex: 0 0 auto;
    border-right: 1px solid var(--el-border-color-lighter);
  }

  .tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--el-border-color);

    &.major {
      background: var(--el-text-color-secondary);
    }

    .tickLabel {
      position: absolute;
      top: 4px;
      left: 4px;
      color: var(--el-text-color-secondary);
      font-size: var(--fs-caption-2);
      line-height: 1;
      white-space: nowrap;
    }
  }
}
</style>
