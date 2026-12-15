<template>
  <section class="styleLibrary" :aria-label="translate('动效风格')">
    <header class="libraryHeader">
      <div class="libraryTitles">
        <h2>{{ translate('动效风格') }}</h2>
        <p>{{ translate('挑一个风格 → 进 Agent 改文案 → 出片') }}</p>
      </div>
      <label class="librarySearch">
        <icon-search :size="14" aria-hidden="true" />
        <input v-model="query" type="search" :disabled="props.disabled" :placeholder="translate('搜索风格名称或效果')" :aria-label="translate('搜索风格')" />
      </label>
    </header>

    <div class="libraryFilters">
      <div class="sourceTabs" role="tablist" :aria-label="translate('风格来源')">
        <button v-for="tab in sourceTabs" :key="tab.id" class="sourceTab" :class="{ on: source === tab.id }" type="button" role="tab"
          :aria-selected="source === tab.id" @click="source = tab.id">{{ translate(tab.label) }}</button>
      </div>
      <div class="qualityTabs" role="tablist" :aria-label="translate('风格质量')">
        <button v-for="tab in qualityTabs" :key="tab.id" class="qualityTab" :class="{ on: quality === tab.id }" type="button"
          role="tab" :aria-selected="quality === tab.id" @click="quality = tab.id">{{ translate(tab.label) }}</button>
      </div>
      <div class="groupChips" role="group" :aria-label="translate('风格分类')">
        <button class="groupChip" :class="{ on: group === '' }" type="button" @click="group = ''">{{ translate('全部') }}</button>
        <button v-for="name in groupNames" :key="name" class="groupChip" :class="{ on: group === name }" type="button" @click="group = name">{{ name }}</button>
      </div>
    </div>

    <p v-if="loadingLemo" class="libraryStatus" role="status">{{ translate('正在读取 lemo 风格…') }}</p>
    <p v-else-if="!filteredCards.length && !showLemoGuide" class="libraryEmpty">
      {{ query.trim() ? translate('没有匹配的风格') : translate('暂无风格') }}
    </p>
    <div v-else class="styleGrid">
      <!-- task-97：lemo 风格包未安装时给可点引导卡，不让用户「点了没反应」 -->
      <button v-if="showLemoGuide" class="styleCard guideCard" type="button" @click="openLemoResources">
        <span class="cardCover guideCover"><span class="coverText">{{ translate('lemo 渲染风格') }}</span></span>
        <span class="cardBody">
          <strong class="cardName">{{ translate('需下载 lemo 风格包（约 0.83MB）') }}</strong>
          <span class="cardMeta">{{ translate('设置 → 外部资源') }}</span>
          <em class="cardSummary">{{ translate('下载后可浏览 99 个 lemo 渲染风格与预览') }}</em>
        </span>
      </button>
      <button v-for="card in filteredCards" :key="card.key" class="styleCard" type="button" :disabled="props.disabled" @click="openDetail(card)">
        <span class="cardCover" :style="{ background: coverGradient(card) }">
          <img v-if="card.cover && !failedCovers.has(card.key)" :src="card.cover" :alt="card.name" loading="lazy" @error="markFailed(card.key)" />
          <span v-else class="coverText">{{ card.name }}</span>
          <span class="sourceBadge">{{ card.source === "ai" ? translate("AI 提示词") : translate("lemo 渲染") }}</span>
          <span v-if="card.needsImage" class="needsBadge">{{ translate("需生图") }}</span>
        </span>
        <span class="cardBody">
          <strong class="cardName">{{ card.name }}</strong>
          <span class="cardMeta">
            <span>{{ card.group }}</span>
            <span v-if="card.curated" class="qualityBadge curated">{{ translate('精选') }}</span>
            <span v-else-if="card.experimental" class="qualityBadge experimental">{{ translate('实验') }}</span>
          </span>
          <em class="cardSummary">{{ card.summary }}</em>
        </span>
      </button>
    </div>

    <p v-if="!lemoInstalled && lemoCards.length === 0 && !source.startsWith('lemo')" class="libraryNote">
      {{ translate('lemo 渲染风格需在 设置 → 外部资源 下载风格包后显示（约 0.83MB）。') }}
    </p>

    <styleDetailDialog v-model="detailVisible" :card="selectedCard" @use="useSelected" />
  </section>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconSearch } from "@tabler/icons-vue";
import styleDetailDialog from "./styleDetailDialog.vue";
import { aiStyleCards, coverGradient, groupKey, loadLemoStyleCards, styleCategoryNames, type StyleCard, type StyleSource } from "./styleCatalog";

const props = withDefaults(defineProps<{ active?: boolean; disabled?: boolean }>(), { active: true, disabled: false });
const openSettingsPanel = inject<(id: string) => boolean>("openSettingsPanel");
const emit = defineEmits<{ use: [payload: { prompt: string; style: { name: string; constraint: string } }] }>();

const sourceTabs = [
  { id: "all", label: "全部" },
  { id: "ai", label: "AI 提示词" },
  { id: "lemo", label: "lemo 渲染" },
] as const;

const source = ref<"all" | StyleSource>("all");
const quality = ref<"all" | "curated" | "experimental">("all");
const qualityTabs = [
  { id: "all", label: "全部" },
  { id: "curated", label: "精选" },
  { id: "experimental", label: "实验" },
] as const;
const group = ref("");
const query = ref("");
const lemoCards = ref<StyleCard[]>([]);
const lemoInstalled = ref(false);
const loadingLemo = ref(true);
const failedCovers = ref(new Set<string>());
const detailVisible = ref(false);
const selectedCard = ref<StyleCard>();
const controller = new AbortController();

const allCards = computed(() => [...aiStyleCards, ...lemoCards.value]);
const groupNames = computed(() => styleCategoryNames(allCards.value));
const filteredCards = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  const visible = allCards.value.filter(card => {
    if (source.value !== "all" && card.source !== source.value) return false;
    if (quality.value === "curated" && !card.curated) return false;
    if (quality.value === "experimental" && !card.experimental) return false;
    if (group.value && groupKey(card.group) !== groupKey(group.value)) return false;
    if (!keyword) return true;
    return `${card.name} ${card.summary} ${card.group}`.toLowerCase().includes(keyword);
  });
  // 精选优先（同组内保持原顺序），实验库排在后面
  return [...visible].sort((left, right) => Number(Boolean(right.curated)) - Number(Boolean(left.curated)));
});

void (async () => {
  try {
    const result = await loadLemoStyleCards(controller.signal);
    if (controller.signal.aborted) return;
    lemoCards.value = result.cards;
    lemoInstalled.value = result.installed;
  } catch {
    /* lemo 未安装/接口失败不影响 AI 风格展示 */
  } finally {
    if (!controller.signal.aborted) loadingLemo.value = false;
  }
})();

function markFailed(key: string) {
  const next = new Set(failedCovers.value);
  next.add(key);
  failedCovers.value = next;
}

function openDetail(card: StyleCard) {
  selectedCard.value = card;
  detailVisible.value = true;
}

const showLemoGuide = computed(() => !loadingLemo.value && !lemoInstalled.value && source.value !== "ai" && !query.value.trim());

function openLemoResources() {
  if (!openSettingsPanel?.("resources")) ElMessage.warning(translate("请到 设置 → 外部资源 下载 lemo 风格包"));
}

function useSelected(payload: { prompt: string; style: { name: string; constraint: string } }) {
  // lemo 未安装时不应该走到这里（卡片不会出现），兜底防「点了没反应」。
  if (selectedCard.value?.source === "lemo" && !lemoInstalled.value) {
    ElMessage.warning(translate("需要先下载 lemo 风格包（约 0.83MB）：设置 → 外部资源"));
    openLemoResources();
    return;
  }
  emit("use", payload);
}

onBeforeUnmount(() => controller.abort());
</script>

<style scoped lang="scss">
.styleLibrary {
  display: flex;
  flex-direction: column;
  gap: 14px;

  .libraryHeader {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px;

    .libraryTitles {
      h2 { margin: 0; color: var(--color-text-1); font-size: var(--fs-title-sm); font-weight: 600; }
      p { margin: 6px 0 0; color: var(--color-text-3); font-size: var(--fs-body-sm); }
    }

    .librarySearch {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 34px;
      padding: 0 12px;
      color: var(--color-text-3);
      background: var(--color-bg-panel);
      border: 1px solid var(--color-border);
      border-radius: 999px;

      input {
        width: 220px;
        color: var(--color-text-1);
        font-size: var(--fs-body-sm);
        background: transparent;
        border: 0;
        outline: none;
      }
    }
  }

  .libraryFilters {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 16px;
    align-items: center;

    .sourceTabs {
      display: flex;
      gap: 4px;
      padding: 2px;
      background: var(--el-fill-color-light);
      border-radius: 999px;
    }

    .sourceTab {
      padding: 5px 12px;
      color: var(--el-text-color-secondary);
      font-size: var(--fs-caption);
      background: transparent;
      border: 0;
      border-radius: 999px;
      cursor: pointer;

      &.on { color: var(--el-text-color-primary); background: var(--el-bg-color); box-shadow: var(--el-box-shadow-lighter); }
    }

    .qualityTabs {
      display: flex;
      gap: 4px;
      padding: 2px;
      background: var(--el-fill-color-light);
      border-radius: 999px;

      .qualityTab {
        padding: 4px 10px;
        color: var(--el-text-color-secondary);
        font-size: var(--fs-caption);
        background: transparent;
        border: 0;
        border-radius: 999px;
        cursor: pointer;

        &.on { color: var(--el-text-color-primary); background: var(--el-bg-color); box-shadow: var(--el-box-shadow-lighter); }
      }
    }

    .groupChips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;

      .groupChip {
        padding: 4px 10px;
        color: var(--el-text-color-secondary);
        font-size: var(--fs-caption);
        background: transparent;
        border: 1px solid transparent;
        border-radius: 999px;
        cursor: pointer;

        &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
        &.on { color: var(--el-color-primary); border-color: var(--el-color-primary-light-5); background: var(--el-color-primary-light-9); }
      }
    }
  }

  .libraryStatus, .libraryEmpty, .libraryNote { margin: 4px 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption); }

  .styleGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
    gap: 14px;
  }

  .guideCard {
    .guideCover { background: linear-gradient(135deg, #3a3f4a, #20232a) !important; }
    .cardName { color: var(--el-color-primary); }
  }

  .styleCard {
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
    text-align: start;
    background: var(--color-bg-panel);
    border: 1px solid var(--color-border);
    border-radius: var(--ui-radius);
    cursor: pointer;
    transition: border-color .15s ease, transform .15s ease, box-shadow .15s ease;

    &:hover { border-color: var(--color-brand-active); transform: translateY(-2px); box-shadow: var(--shadow-1); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }

    .cardCover {
      position: relative;
      display: block;
      height: 112px;
      overflow: hidden;

      img { display: block; width: 100%; height: 100%; object-fit: cover; }

      .coverText {
        display: grid;
        height: 100%;
        place-content: center;
        padding: 0 12px;
        color: #fff;
        font-size: var(--fs-body-sm);
        font-weight: 600;
        text-align: center;
        text-shadow: 0 1px 3px rgb(0 0 0 / 35%);
      }

      .sourceBadge, .needsBadge {
        position: absolute;
        top: 8px;
        padding: 1px 6px;
        color: #fff;
        font-size: 10px;
        font-style: normal;
        line-height: 16px;
        background: rgb(0 0 0 / 52%);
        border-radius: 999px;
      }

      .sourceBadge { left: 8px; }
      .needsBadge { right: 8px; background: rgb(180 120 20 / 80%); }
    }

    .cardBody {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 10px 12px 12px;

      .cardName { color: var(--color-text-1); font-size: var(--fs-body-sm); font-weight: 600; }
      .cardMeta { display: flex; align-items: center; gap: 6px; color: var(--color-text-3); font-size: var(--fs-caption-2); }
      .qualityBadge {
        padding: 0 6px;
        font-size: 10px;
        line-height: 16px;
        border-radius: 999px;
      }
      .qualityBadge.curated { color: #8a5a00; background: #fff1d6; border: 1px solid #f0d49a; }
      .qualityBadge.experimental { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); border: 1px solid var(--el-border-color-lighter); }
      .cardSummary { display: -webkit-box; overflow: hidden; color: var(--color-text-2); font-size: var(--fs-caption); font-style: normal; line-height: 1.6; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    }
  }
}
</style>
