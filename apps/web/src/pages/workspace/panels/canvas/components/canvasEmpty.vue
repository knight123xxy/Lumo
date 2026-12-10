<template>
  <div class="canvasEmpty">
    <section class="emptyPanel" aria-labelledby="canvasEmptyTitle">
      <header class="emptyHeader">
        <h2 id="canvasEmptyTitle">{{ translate('从一条成片开始') }}</h2>
        <p>{{ translate('选一个方向，Agent 会接着问清主题与素材；也可以双击画布自由生成节点。') }}</p>
      </header>
      <div class="emptyCards">
        <button v-for="item in starters" :key="item.id" class="emptyCard" type="button"
          :aria-label="`${item.name} · ${item.description}`"
          @pointerdown.stop @dblclick.stop @click.stop="start(item)">
          <span class="cardCover">
            <img :src="item.cover" :alt="item.name" loading="lazy" decoding="async" />
          </span>
          <span class="cardText">
            <strong>{{ item.name }}</strong>
            <span class="cardDesc">{{ item.description }}</span>
          </span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";
import { useWorkspaceStore } from "@/stores/workspace";

// 341 §7.2 + tfnqo51e：空画布不再只放三个灰按钮，改成带真实成片缩略图的卡片网格；
// 点一张卡＝把对应创作方向写进 Agent 草稿（与首页首屏同一条链路），由 Agent 继续追问。
const props = defineProps<{ directory?: string }>();
const store = useWorkspaceStore();

const starters = [
  {
    id: "talkingHead",
    name: "口播成片",
    description: "一段话讲清一件事，自动配字幕与节奏",
    cover: "/covers/talking-head.png",
    prompt: "用口播成片做一条视频：先问清主题、讲稿与出镜方式，再帮我做去停顿、配逐句字幕，出片前给我确认。\n主题：",
  },
  {
    id: "cinematic",
    name: "电影感叙事",
    description: "按分镜讲故事，画面统一风格",
    cover: "/covers/cinematic.png",
    prompt: "用电影感叙事做一条短片：先拆场景与分镜，再逐镜生成画面，保持统一色调与镜头语言。\n故事：",
  },
  {
    id: "screenDemo",
    name: "产品录屏演示",
    description: "录屏加动效，说清一个产品的用法",
    cover: "/covers/screen-demo.png",
    prompt: "用产品录屏做一条演示片：先规划录屏选段与动效字幕，再合成成片。\n产品：",
  },
];

function start(item: (typeof starters)[number]) {
  const directory = props.directory;
  if (!directory) return;
  store.pendingAgentDraft = { directory, mode: "canvas", text: item.prompt };
}
</script>

<style scoped lang="scss">
.canvasEmpty {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  pointer-events: none;
  user-select: none;

  // 338 D2 §十：空态放在大圆角容器里，居中一句主文案 + 一句说明 + 唯一行动入口。
  .emptyPanel {
    display: flex;
    flex-direction: column;
    gap: 20px;
    width: min(720px, 100%);
    padding: 28px;
    pointer-events: auto;
    background: color-mix(in srgb, var(--el-bg-color-overlay) 92%, transparent);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--radius-xl);
    box-shadow: var(--shadow-1);
  }

  .emptyHeader {
    display: flex;
    flex-direction: column;
    gap: 6px;
    text-align: center;

    h2 {
      margin: 0;
      color: var(--el-text-color-primary);
      font-size: var(--fs-title-sm);
      font-weight: 600;
    }

    p {
      margin: 0;
      color: var(--el-text-color-secondary);
      font-size: var(--fs-body-sm);
      line-height: 1.6;
    }
  }

  .emptyCards {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }

  .emptyCard {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    text-align: start;
    background: var(--el-bg-color-overlay);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--radius-lg);
    cursor: pointer;
    transition: transform .12s ease, border-color .12s ease, box-shadow .12s ease;

    &:hover {
      border-color: var(--el-border-color-darker);
      box-shadow: var(--shadow-1);
      transform: translateY(-1px);
    }

    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }

    .cardCover {
      display: block;
      aspect-ratio: 16 / 9;
      overflow: hidden;
      background: var(--el-fill-color-light);
      border-radius: var(--radius-md);

      img { display: block; width: 100%; height: 100%; object-fit: cover; }
    }

    .cardText { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 0 2px 2px; }

    strong {
      overflow: hidden;
      color: var(--el-text-color-primary);
      font-size: var(--fs-body-sm);
      font-weight: 600;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .cardDesc {
      overflow: hidden;
      color: var(--el-text-color-secondary);
      font-size: var(--fs-caption);
      line-height: 1.5;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
  }

  @media (max-width: 720px) {
    .emptyPanel { padding: 20px; }
    .emptyCards { grid-template-columns: minmax(0, 1fr); }
  }

  @media (prefers-reduced-motion: reduce) {
    .emptyCard { transition: none; }
    .emptyCard:hover { transform: none; }
  }
}
</style>
