<template>
  <span ref="rootEl" class="stylePreviewMedia" :data-motion="state" :data-motion-url="card.motionUrl ?? ''" :data-motion-priority="priority"
    @mouseenter="onEnter" @mouseleave="onLeave" @focusin="onEnter" @focusout="onLeave">
    <img v-if="card.cover && !coverFailed" class="previewImage" :class="{ cssMotion: cssMotion }" :src="card.cover" :alt="card.name" loading="lazy" @error="coverFailed = true" />
    <span v-else class="previewFallback" :class="{ cssMotion: cssMotion }" :style="{ background: coverGradient(card) }">{{ card.name }}</span>
    <!-- 只有真正需要播放时才挂 video（preload=none，进视口才创建），失败/无素材永远不渲染 -->
    <video v-if="videoMounted" ref="videoEl" class="previewVideo" muted loop playsinline preload="none" :src="card.motionUrl"
      @canplay="onCanPlay" @playing="state = 'playing'" @error="onError" />
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { coverGradient, type StyleCard } from "./styleCatalog";
import { registerMotionPauser, releaseMotionPlayback, requestMotionPlayback } from "./styleMotionQueue";

const props = withDefaults(defineProps<{ card: StyleCard; autoplay?: boolean; variant?: "card" | "hero"; hoverOnly?: boolean }>(), {
  autoplay: false, variant: "card", hoverOnly: false,
});

/** static：无动效素材；loading：已挂 video 等首帧；ready：有画面；playing；failed：加载失败已回退；reduced：系统要求减少动效 */
const state = ref<"static" | "loading" | "ready" | "playing" | "failed" | "reduced">("static");
const coverFailed = ref(false);
const videoMounted = ref(false);
const videoEl = ref<HTMLVideoElement>();
const rootEl = ref<HTMLElement>();
const intersecting = ref(false);
const hovering = ref(false);
const reducedMotion = ref(false);
const canHover = ref(true);
const key = computed(() => props.card.key);
const priority = computed(() => (hovering.value || props.autoplay ? "hover" : "viewport"));
// AI 风格 / 无动效素材的风格（如 text-flash-cuts）：用 CSS 微动效代替视频。
const cssMotion = computed(() => props.card.cssMotion === true && !reducedMotion.value);
let observer: IntersectionObserver | undefined;
let unregisterPauser: (() => void) | undefined;

function pauseAndReset() {
  const video = videoEl.value;
  if (video && !video.paused) video.pause();
  if (video) video.currentTime = 0;
  releaseMotionPlayback(key.value);
  if (state.value === "playing") state.value = "ready";
}

function tryPlay() {
  const video = videoEl.value;
  if (!video || !props.card.motionUrl) return;
  const { granted, evicted } = requestMotionPlayback(key.value, priority.value);
  if (evicted) console.info(`[stylePreview] 播放名额不足，暂停 ${evicted}（候选 ${key.value}）`);
  if (!granted) {
    // 两个 hover 占满时不抢；等任一张 hover 离开后由 mouseenter 重试。
    state.value = "ready";
    return;
  }
  void video.play().catch(() => { /* 自动播放被拦截时保持静态图 */ });
}

function onEnter() {
  hovering.value = true;
  // hover 一定在视口内，直接挂 video（IO 仍负责离开视口时暂停）。
  if (props.card.motionUrl && !videoMounted.value && !reducedMotion.value) videoMounted.value = true;
  if (videoMounted.value && !reducedMotion.value) tryPlay();
}

function onLeave() {
  hovering.value = false;
  if (!props.autoplay) pauseAndReset();
}

function onCanPlay() {
  if (state.value === "failed") return;
  state.value = "ready";
  if (hovering.value || props.autoplay) tryPlay();
}

function onError() {
  // 素材缺失/加载失败：立刻回退静态图，不留空白 video。
  state.value = "failed";
  videoMounted.value = false;
  releaseMotionPlayback(key.value);
  console.info(`[stylePreview] 动效预览加载失败，保持静态图：${props.card.slug}（${props.card.motionUrl ?? "无素材"}）`);
}

onMounted(() => {
  reducedMotion.value = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  canHover.value = window.matchMedia("(hover: hover)").matches;
  if (reducedMotion.value) { state.value = "reduced"; return; }
  if (!props.card.motionUrl) { state.value = "static"; return; }
  unregisterPauser = registerMotionPauser(key.value, pauseAndReset);
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      intersecting.value = entry.isIntersecting;
      if (entry.isIntersecting) {
        // 触屏没有 hover / 详情弹窗：进入视口即可尝试播放（仍受 ≤2 并发限制）。
        // hoverOnly（实验库：资源包可能还没下载）不在这里预挂 video，避免一屏 91 个 404。
        if ((!canHover.value || props.autoplay) && !props.hoverOnly) { videoMounted.value = true; if (videoEl.value) tryPlay(); }
      } else {
        pauseAndReset();
      }
    }
  }, { root: null, rootMargin: "150px 0px" });
  if (rootEl.value) observer.observe(rootEl.value);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  unregisterPauser?.();
  releaseMotionPlayback(key.value);
  const video = videoEl.value;
  if (video) video.pause();
});
</script>

<style scoped lang="scss">
.stylePreviewMedia {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--el-fill-color-light);

  .previewImage, .previewFallback {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .previewFallback {
    display: grid;
    place-content: center;
    padding: 0 12px;
    color: #fff;
    font-weight: 600;
    text-align: center;
    text-shadow: 0 1px 3px rgb(0 0 0 / 35%);
  }

  .previewVideo {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
    transition: opacity .25s ease;
    background: #000;
  }

  &[data-motion="ready"] .previewVideo, &[data-motion="playing"] .previewVideo { opacity: 1; }

  // AI 风格没有渲染素材：用 CSS 微动效（尊重 reduced-motion 由父级状态控制）。
  .previewImage.cssMotion, .previewFallback.cssMotion {
    animation: stylePreviewPan 9s ease-in-out infinite alternate;
  }

  &:hover .previewImage.cssMotion, &:hover .previewFallback.cssMotion { animation-duration: 5s; }
}

@keyframes stylePreviewPan {
  from { transform: scale(1) translate3d(0, 0, 0); }
  to { transform: scale(1.045) translate3d(-1.2%, -0.8%, 0); }
}

@media (prefers-reduced-motion: reduce) {
  .stylePreviewMedia .previewImage.cssMotion, .stylePreviewMedia .previewFallback.cssMotion { animation: none; }
}
</style>
