<template>
  <div class="materialLibrary" :aria-label="translate('素材库')">
    <div class="libToolbar">
      <label class="libSearch">
        <icon-search :size="14" aria-hidden="true" />
        <input v-model="query" type="search" :placeholder="translate('搜索动效与风格')" :aria-label="translate('搜索素材库')" />
      </label>
      <el-button class="toolButton" text size="small" :class="{ active: onlyFavorites }" :aria-pressed="onlyFavorites"
        :aria-label="translate('只看收藏')" :title="translate('只看收藏')" @click="onlyFavorites = !onlyFavorites">
        <icon-star :size="16" :fill="onlyFavorites ? 'currentColor' : 'none'" />
      </el-button>
    </div>
    <div class="libCategories" role="tablist" :aria-label="translate('素材分类')">
      <button v-for="item in categories" :key="item.id" type="button" role="tab" class="libCategory"
        :class="{ active: category === item.id }" :aria-selected="category === item.id" @click="category = item.id">
        <span>{{ translate(item.label) }}</span><em>{{ countOf(item.id) }}</em>
      </button>
    </div>
    <div class="libGrid">
      <article v-for="item in visibleItems" :key="item.key" class="libCard"
          :class="{ selected: selectedKey === item.key, styled: item.kind === 'style', pending: item.renderable === false }">
        <button class="libThumb" type="button" :aria-label="item.name" :title="item.summary || item.name" @click="select(item)">
          <video v-if="item.kind === 'effect' && previews[item.id]" :src="previews[item.id]" muted loop playsinline autoplay aria-hidden="true" />
          <span v-else class="libThumbFallback" :class="thumbTone(item)" aria-hidden="true">
            <i class="toneBar" /><i class="toneBar" /><i class="toneBar" />
          </span>
          <span v-if="item.seconds" class="libDuration">{{ item.seconds.toFixed(1) }}s</span>
          <span v-if="item.kind === 'style' && item.id === currentStyle?.slug" class="libAppliedBadge">{{ translate('已套用') }}</span>
          <button class="libStar" type="button" :aria-label="translate(isFavorite(item.key) ? '取消收藏' : '收藏')"
            :aria-pressed="isFavorite(item.key)" @click.stop="toggleFavorite(item.key)">
            <icon-star :size="12" :fill="isFavorite(item.key) ? 'currentColor' : 'none'" />
          </button>
        </button>
        <span class="libName">{{ item.name }}</span>
      </article>
      <p v-if="!visibleItems.length" class="libEmpty">{{ translate(onlyFavorites ? '还没有收藏的素材' : '没有匹配的素材') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ElButton, ElInput } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconPalette, IconSearch, IconSparkles, IconStar, IconX } from "@tabler/icons-vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { styleGroups } from "../videoStyles";
import type { ProjectStyle } from "../timelineTypes";

type EffectOption = { id: string; name: string; category: string; summary: string; seconds: number; preview?: string; renderable?: boolean; source?: string; license?: string };
type LibraryItem = {
  key: string; id: string; kind: "effect" | "style"; name: string; summary: string;
  category: string; seconds?: number; style?: ProjectStyle; renderable?: boolean;
};

const props = defineProps<{
  directory: string;
  effects: EffectOption[];
  currentStyle?: ProjectStyle;
  busy: boolean;
  timelineReady: boolean;
}>();
const emit = defineEmits<{
  preview: [item: { kind: "effect" | "style"; id: string; name: string; summary: string; seconds?: number; renderable?: boolean }];
}>();

const favoritesFile = "materialFavorites.json";
const files = computed(() => useWorkspaceFiles(props.directory));
const query = ref("");
const category = ref("all");
const onlyFavorites = ref(false);
const favorites = ref<string[]>([]);
const selectedKey = ref("");
const previews = computed(() => Object.fromEntries(props.effects.filter(item => item.preview).map(item => [item.id, item.preview!])));

// 分类沿用 ChatCut 素材库语义；Lumo 现有条目按此映射，缺类目在条目补齐前不占位。
const categories = [
  { id: "all", label: "全部" },
  { id: "favorites", label: "收藏" },
  { id: "effect", label: "特效" },
  { id: "mg", label: "MG 动画" },
  { id: "sound", label: "音效" },
  { id: "transition", label: "转场" },
  { id: "zoom", label: "缩放" },
  { id: "audio", label: "音频效果" },
];
// 内置可渲染动效按旧分类传入，归档块已带 ChatCut 类目。
const effectCategoryMap: Record<string, string> = { 标题条: "mg", 引述: "mg", 数据: "mg", 字幕: "mg" };
const categoryIds = new Set(["effect", "mg", "sound", "transition", "zoom", "audio"]);

const items = computed<LibraryItem[]>(() => [
  ...props.effects.map(effect => ({
    key: `effect:${effect.id}`, id: effect.id, kind: "effect" as const, name: effect.name,
    summary: effect.summary, category: categoryIds.has(effect.category) ? effect.category : effectCategoryMap[effect.category] ?? "mg",
    seconds: effect.seconds, renderable: effect.renderable !== false,
  })),
  ...styleGroups.flatMap(group => group.styles.map(style => ({
    key: `style:${style.slug}`, id: style.slug, kind: "style" as const, name: style.name,
    summary: style.summary, category: "mg",
    // 工程风格记录分组名，已套用状态才能正确回显。
    style: { ...style, group: group.name } as ProjectStyle,
  }))),
]);

const visibleItems = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  const categoryId = category.value;
  return items.value.filter(item => {
    const byCategory = categoryId === "all" ? true
      : categoryId === "favorites" ? favorites.value.includes(item.key)
      : item.category === categoryId;
    const byFavorite = onlyFavorites.value ? favorites.value.includes(item.key) : true;
    return byCategory && byFavorite && (!keyword || `${item.name}${item.summary}`.toLowerCase().includes(keyword));
  });
});

// ACT: 尚未渲染真实预览时，用分类色板 + 版式示意代替纯灰占位，让卡片可区分即可，不冒充成片。
function thumbTone(item: LibraryItem) {
  const tone = item.kind === "style" ? "style" : item.category === "标题条" ? "title"
    : item.category === "数据" ? "data" : item.category === "引述" ? "quote" : item.category === "字幕" ? "caption" : "plain";
  return `tone-${tone}`;
}

function countOf(id: string) {
  return items.value.filter(item => id === "all" ? true : id === "favorites" ? favorites.value.includes(item.key) : item.category === id).length;
}
function isFavorite(key: string) { return favorites.value.includes(key); }
async function toggleFavorite(key: string) {
  favorites.value = isFavorite(key) ? favorites.value.filter(item => item !== key) : [...favorites.value, key];
  await saveFavorites();
}
function select(item: LibraryItem) {
  selectedKey.value = item.key;
  // ACT: 选中即在预览栏显示该素材的成片或风格说明，套用按钮也在预览栏，不在左栏重复弹层。
  emit("preview", item.kind === "effect"
    ? { kind: "effect", id: item.id, name: item.name, summary: item.summary, seconds: item.seconds ?? 0, renderable: item.renderable !== false }
    : { kind: "style", id: item.id, name: item.name, summary: item.summary });
}

async function saveFavorites() {
  // ACT: 收藏按项目保存，供下次打开恢复；写入失败不影响本次选择。
  await files.value.writeJson(favoritesFile, [...favorites.value]).catch(error => console.warn("素材收藏保存失败", error));
}
watch(() => favorites.value, () => {}, { deep: true });
async function loadFavorites() {
  try {
    const saved = await files.value.readJson<string[]>(favoritesFile);
    if (Array.isArray(saved)) favorites.value = saved.filter(item => typeof item === "string");
  } catch { /* 首次打开无收藏文件 */ }
}
watch(() => props.directory, () => { favorites.value = []; void loadFavorites(); }, { immediate: true });
onMounted(() => { void loadFavorites(); });
defineExpose({ loadFavorites });
</script>

<style scoped lang="scss">
// 素材库：窄栏里以双列缩略图为主，文字只留名称；说明与套用放在底部固定区。
.materialLibrary {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--el-bg-color);

  .libToolbar {
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 8px 8px 6px;
  }

  .libSearch {
    display: flex;
    flex: 1;
    gap: 6px;
    align-items: center;
    height: 28px;
    padding: 0 8px;
    color: var(--el-text-color-placeholder);
    background: var(--el-fill-color-light);
    border: 1px solid transparent;
    border-radius: var(--ui-radius);
    transition: border-color .15s ease, background-color .15s ease;

    &:focus-within { background: var(--el-bg-color); border-color: var(--el-color-primary-light-5); }

    input {
      flex: 1;
      min-width: 0;
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: var(--fs-caption);
      background: transparent;
      border: 0;
      outline: none;

      &::-webkit-search-cancel-button { display: none; }
    }
  }

  .toolButton {
    display: grid;
    flex: 0 0 auto;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    margin: 0;
    color: var(--el-text-color-secondary);
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius);
    cursor: pointer;

    &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
    &.active { color: var(--el-color-warning); background: var(--el-color-warning-light-9); }
  }

  .libCategories {
    display: flex;
    gap: 4px;
    padding: 0 8px 8px;
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar { display: none; }

    .libCategory {
      display: inline-flex;
      flex: 0 0 auto;
      gap: 3px;
      align-items: center;
      height: 24px;
      padding: 0 9px;
      color: var(--el-text-color-regular);
      font: inherit;
      font-size: var(--fs-caption);
      white-space: nowrap;
      background: var(--el-fill-color-light);
      border: 0;
      border-radius: var(--ui-radius-large);
      cursor: pointer;
      transition: color .15s ease, background-color .15s ease;

      em { color: var(--el-text-color-placeholder); font-size: var(--fs-caption-2); font-style: normal; }
      &:hover { color: var(--el-text-color-primary); }
      &.active { color: var(--color-brand-ink); background: var(--el-color-primary); em { color: rgb(255 255 255 / 72%); } }
    }
  }

  .libGrid {
    display: grid;
    flex: 1;
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
    gap: 8px;
    align-content: start;
    min-height: 0;
    padding: 0 8px 10px;
    overflow-y: auto;
  }

  .libCard {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    cursor: pointer;

    &.selected .libThumb { border-color: var(--color-accent); box-shadow: 0 0 0 2px var(--el-color-primary-light-7); }
    &.pending .libThumb { opacity: .55; }
    &.pending .libName { color: var(--el-text-color-placeholder); }
  }

  .libThumb {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 4 / 3;
    padding: 0;
    overflow: hidden;
    color: var(--el-text-color-placeholder);
    background: linear-gradient(160deg, var(--el-fill-color-light), var(--el-fill-color));
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius);
    cursor: pointer;
    transition: border-color .15s ease, transform .15s ease;

    &:hover { border-color: var(--el-border-color); transform: translateY(-1px); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
    video { width: 100%; height: 100%; object-fit: cover; }

    .libThumbFallback {
      display: flex;
      flex-direction: column;
      gap: 4px;
      justify-content: center;
      width: 100%;
      height: 100%;
      padding: 12px 10px;

      .toneBar { display: block; height: 3px; background: currentColor; border-radius: var(--radius-xs); opacity: .9; }
      .toneBar:nth-child(1) { width: 62%; }
      .toneBar:nth-child(2) { width: 88%; opacity: .55; }
      .toneBar:nth-child(3) { width: 46%; opacity: .3; }

      // 占位只用主题中性色与文字色区分，不引入额外色相。
      color: var(--el-text-color-placeholder);
      background: var(--el-fill-color-light);

      &.tone-title { background: var(--el-fill-color); }
      &.tone-data { background: var(--el-fill-color); }
      &.tone-quote { background: var(--el-fill-color-lighter); }
      &.tone-caption { background: var(--el-fill-color-lighter); }
      &.tone-style { background: var(--el-fill-color-light); }
      &.tone-plain { background: var(--el-fill-color-lighter); }
    }

    .libDuration {
      position: absolute;
      inset-block-end: 4px;
      inset-inline-start: 4px;
      padding: 0 4px;
      color: #fff;
      font-size: var(--fs-caption-2);
      font-variant-numeric: tabular-nums;
      background: rgb(0 0 0 / 52%);
      border-radius: var(--ui-radius-small);
    }

    .libAppliedBadge {
      position: absolute;
      inset-block-end: 4px;
      inset-inline-end: 4px;
      padding: 0 5px;
      color: var(--color-brand-ink);
      font-size: var(--fs-caption-2);
      background: var(--el-color-primary);
      border-radius: var(--ui-radius-small);
    }

    .libStar {
      position: absolute;
      inset-block-start: 3px;
      inset-inline-end: 3px;
      display: grid;
      place-items: center;
      width: 20px;
      height: 20px;
      padding: 0;
      color: rgb(255 255 255 / 90%);
      background: rgb(0 0 0 / 28%);
      border: 0;
      border-radius: var(--ui-radius-small);
      opacity: 0;
      cursor: pointer;
      transition: opacity .15s ease, background-color .15s ease;

      &:hover { background: rgb(0 0 0 / 46%); }
      &[aria-pressed="true"] { color: var(--el-color-warning); opacity: 1; background: rgb(0 0 0 / 42%); }
    }

    &:hover .libStar, &:focus-within .libStar { opacity: 1; }
  }

  .libName {
    display: block;
    overflow: hidden;
    padding: 0 1px;
    color: var(--el-text-color-regular);
    font-size: var(--fs-caption);
    line-height: 1.35;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .libCard.selected .libName { color: var(--color-accent); font-weight: 600; }

  .libEmpty {
    grid-column: 1 / -1;
    padding: 24px 14px;
    color: var(--el-text-color-placeholder);
    font-size: var(--fs-caption);
    line-height: 1.7;
    text-align: center;
  }

}
</style>
