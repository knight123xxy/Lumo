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
        {{ translate(item.label) }}<em>{{ countOf(item.id) }}</em>
      </button>
    </div>
    <div class="libGrid">
      <article v-for="item in visibleItems" :key="item.key" class="libCard" :class="{ selected: selectedKey === item.key }">
        <button class="libThumb" type="button" :aria-label="item.name" :title="item.name" @click="select(item)">
          <video v-if="item.kind === 'effect' && previews[item.id]" :src="previews[item.id]" muted loop playsinline autoplay aria-hidden="true" />
          <span v-else class="libThumbFallback" aria-hidden="true">{{ item.name.slice(0, 2) }}</span>
          <span v-if="item.seconds" class="libDuration">{{ item.seconds.toFixed(1) }}s</span>
        </button>
        <div class="libText">
          <span class="libName">{{ item.name }}<em v-if="item.kind === 'style' && item.id === currentStyle?.slug" class="libApplied">{{ translate('已套用') }}</em><button class="libStar" type="button" :aria-label="translate(isFavorite(item.key) ? '取消收藏' : '收藏')"
            :aria-pressed="isFavorite(item.key)" @click.stop="toggleFavorite(item.key)">
            <icon-star :size="13" :fill="isFavorite(item.key) ? 'currentColor' : 'none'" />
          </button></span>
          <span class="libSummary">{{ item.summary }}</span>
        </div>
      </article>
      <p v-if="!visibleItems.length" class="libEmpty">{{ translate(onlyFavorites ? '还没有收藏的素材' : '没有匹配的素材') }}</p>
    </div>
    <div v-if="selected" class="libApply">
      <template v-if="selected.kind === 'effect'">
        <div class="applyFields">
          <el-input v-model="kicker" size="small" :aria-label="translate('标签')" :placeholder="translate('标签，如 栏目名')" :maxlength="32" :disabled="busy" />
          <el-input v-model="nameText" size="small" :aria-label="translate('主文案')" :placeholder="translate('主文案')" :maxlength="64" :disabled="busy" />
        </div>
        <p v-if="missingPreview" class="applyHint">{{ translate('该动效的结果尚未生成，渲染耗时较长，暂未上架预览。') }}</p>
        <el-button type="primary" size="small" :loading="busy" :disabled="!timelineReady || !kicker.trim() || !nameText.trim()"
          @click="applyEffect">{{ translate('套用到动效轨') }}</el-button>
      </template>
      <template v-else>
        <p class="applyHint">{{ selected.summary }}</p>
        <el-button type="primary" size="small" :disabled="!timelineReady || busy || !styleGroups.length" @click="applyStyle">{{ translate('套用到项目风格') }}</el-button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ElButton, ElInput } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconSearch, IconStar } from "@tabler/icons-vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { styleGroups } from "../videoStyles";
import type { ProjectStyle } from "../timelineTypes";

type EffectOption = { id: string; name: string; category: string; summary: string; seconds: number; preview?: string };
type LibraryItem = {
  key: string; id: string; kind: "effect" | "style"; name: string; summary: string;
  category: string; seconds?: number; style?: ProjectStyle;
};

const props = defineProps<{
  directory: string;
  effects: EffectOption[];
  currentStyle?: ProjectStyle;
  busy: boolean;
  timelineReady: boolean;
}>();
const emit = defineEmits<{
  applyEffect: [payload: { effectId: string; kicker: string; name: string }];
  applyStyle: [style: ProjectStyle];
}>();

const favoritesFile = "materialFavorites.json";
const files = computed(() => useWorkspaceFiles(props.directory));
const query = ref("");
const category = ref("all");
const onlyFavorites = ref(false);
const favorites = ref<string[]>([]);
const selectedKey = ref("");
const kicker = ref("栏目");
const nameText = ref("标题文案");
const previews = computed(() => Object.fromEntries(props.effects.filter(item => item.preview).map(item => [item.id, item.preview!])));

const categories = [
  { id: "all", label: "全部" },
  { id: "标题条", label: "标题条" },
  { id: "引述", label: "引述" },
  { id: "数据", label: "数据" },
  { id: "字幕", label: "字幕" },
  { id: "风格", label: "风格" },
];

const items = computed<LibraryItem[]>(() => [
  ...props.effects.map(effect => ({
    key: `effect:${effect.id}`, id: effect.id, kind: "effect" as const, name: effect.name,
    summary: effect.summary, category: effect.category, seconds: effect.seconds,
  })),
  ...styleGroups.flatMap(group => group.styles.map(style => ({
    key: `style:${style.slug}`, id: style.slug, kind: "style" as const, name: style.name,
    summary: style.summary, category: "风格",
    // 工程风格记录分组名，已套用状态才能正确回显。
    style: { ...style, group: group.name } as ProjectStyle,
  }))),
]);

const visibleItems = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return items.value.filter(item => (category.value === "all" || item.category === category.value)
    && (!onlyFavorites.value || favorites.value.includes(item.key))
    && (!keyword || `${item.name}${item.summary}`.toLowerCase().includes(keyword)));
});
const selected = computed(() => items.value.find(item => item.key === selectedKey.value));
const missingPreview = computed(() => selected.value?.kind === "effect" && !previews.value[selected.value.id]);

function countOf(id: string) {
  return items.value.filter(item => id === "all" || item.category === id).length;
}
function isFavorite(key: string) { return favorites.value.includes(key); }
async function toggleFavorite(key: string) {
  favorites.value = isFavorite(key) ? favorites.value.filter(item => item !== key) : [...favorites.value, key];
  await saveFavorites();
}
function select(item: LibraryItem) {
  selectedKey.value = item.key;
  if (item.kind === "effect") nameText.value = item.name;
}
function applyEffect() {
  if (selected.value?.kind !== "effect") return;
  emit("applyEffect", { effectId: selected.value.id, kicker: kicker.value.trim(), name: nameText.value.trim() });
}
function applyStyle() {
  if (selected.value?.kind !== "style" || !selected.value.style) return;
  emit("applyStyle", selected.value.style);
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
.materialLibrary {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;

  .libToolbar {
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 6px 8px;
  }

  .libSearch {
    display: flex;
    flex: 1;
    gap: 6px;
    align-items: center;
    padding: 4px 8px;
    color: var(--el-text-color-secondary);
    background: var(--el-fill-color-light);
    border-radius: 7px;

    input { flex: 1; min-width: 0; color: var(--el-text-color-primary); font: inherit; font-size: 12px; background: transparent; border: 0; outline: none; }
  }

  .toolButton {
    padding: 4px;
    margin: 0;
    color: var(--el-text-color-secondary);
    background: transparent;
    border: 0;
    cursor: pointer;

    &.active { color: var(--el-color-warning); }
  }

  .libCategories {
    display: flex;
    gap: 4px;
    padding: 0 8px 8px;
    overflow-x: auto;

    .libCategory {
      flex: 0 0 auto;
      padding: 3px 9px;
      color: var(--el-text-color-secondary);
      font: inherit;
      font-size: 12px;
      background: transparent;
      border: 1px solid var(--el-border-color-lighter);
      border-radius: 999px;
      cursor: pointer;

      em { margin-inline-start: 4px; color: var(--el-text-color-disabled); font-style: normal; }
      &.active { color: var(--el-color-primary); border-color: var(--el-color-primary); }
    }
  }

  .libGrid {
    display: grid;
    flex: 1;
    grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
    gap: 10px;
    align-content: start;
    min-height: 0;
    padding: 0 8px 8px;
    overflow-y: auto;
  }

  .libCard {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;

    &.selected .libThumb { border-color: var(--el-color-primary); }
  }

  .libThumb {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 16 / 10;
    padding: 0;
    overflow: hidden;
    color: var(--el-text-color-secondary);
    background: var(--color-field, var(--el-fill-color));
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
    cursor: pointer;

    video { width: 100%; height: 100%; object-fit: cover; }
    .libDuration { position: absolute; inset-block-end: 4px; inset-inline-end: 4px; padding: 0 4px; color: #fff; font-size: 10px; background: rgb(0 0 0 / 60%); border-radius: 4px; }
  }

  .libThumbFallback { font-size: 15px; font-weight: 700; }

  .libText { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .libName { display: flex; gap: 4px; align-items: center; overflow: hidden; font-size: 12px; font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
  .libApplied { color: var(--el-color-primary); font-size: 10px; font-style: normal; font-weight: 500; }
  .libStar { padding: 0; color: var(--el-text-color-secondary); background: transparent; border: 0; cursor: pointer; }
  .libSummary {
    display: -webkit-box;
    overflow: hidden;
    color: var(--el-text-color-secondary);
    font-size: 11px;
    line-height: 1.4;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  .libEmpty { grid-column: 1 / -1; margin: 10px 4px; color: var(--el-text-color-secondary); font-size: 12px; text-align: center; }

  .libApply {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-top: 1px solid var(--el-border-color-lighter);

    .applyFields { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .applyHint { margin: 0; color: var(--el-text-color-secondary); font-size: 11px; line-height: 1.5; }
  }
}
</style>