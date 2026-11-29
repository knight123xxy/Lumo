<template>
  <div class="recipeRail" :aria-label="translate('创作设置')">
    <el-dropdown trigger="click" placement="top-start" @command="onMode">
      <button class="modeButton" type="button" :aria-label="translate('创作模式')" :title="translate('创作模式')">
        <component :is="modeIcon" :size="14" aria-hidden="true" />
        <span>{{ translate(modeLabel) }}</span>
        <icon-chevron-down :size="12" aria-hidden="true" />
      </button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-for="item in modes" :key="item.id" :command="item.id">
            <span class="railItem" :class="{ checked: mode === item.id }">{{ translate(item.label) }}<em>{{ translate(item.hint) }}</em></span>
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    <el-popover trigger="click" placement="top-start" :width="272" popper-class="railPopper">
      <template #reference>
        <button class="railButton" type="button" :aria-label="translate('设计风格')" :title="translate('设计风格')">
          <span class="swatch" :style="{ background: activeSwatch }" aria-hidden="true" />
          <span class="railLabel">{{ activeStyleName }}</span>
        </button>
      </template>
      <div class="railMenu">
        <div class="menuHead">
          <span>{{ translate('设计风格') }}</span>
          <button class="menuAction" type="button" @click="emit('manageStyle')">{{ translate('新建') }}</button>
        </div>
        <button v-for="item in styleChoices" :key="item.slug" class="styleRow" type="button" :class="{ on: item.slug === styleId }" @click="onStyle(item.slug)">
          <span class="styleChip" :style="{ background: item.swatch }" aria-hidden="true" />
          <span class="styleText"><b>{{ item.name }}</b><em>{{ item.summary }}</em></span>
        </button>
        <div class="menuFoot"><button class="menuAction" type="button" @click="emit('manageStyle')">{{ translate('浏览全部风格') }}</button></div>
      </div>
    </el-popover>

    <el-popover trigger="click" placement="top-start" :width="272" popper-class="railPopper" @show="loadSkills">
      <template #reference>
        <button class="railButton" type="button" :aria-label="translate('使用技能')" :title="translate('使用技能')">
          <icon-sparkles :size="15" aria-hidden="true" />
          <span class="railLabel">{{ translate('技能') }}</span>
        </button>
      </template>
      <div class="railMenu">
        <div class="menuHead"><span>{{ translate('技能') }}</span><em>{{ translate('点击插入') }}</em></div>
        <label class="skillSearch">
          <icon-search :size="13" aria-hidden="true" />
          <input v-model="skillQuery" type="search" :placeholder="translate('搜索技能')" :aria-label="translate('搜索技能')" />
        </label>
        <button v-for="item in filteredSkills" :key="item.name" class="skillRow" type="button" @click="onSkill(item.name)">
          <icon-sparkles :size="14" aria-hidden="true" />
          <span class="skillText"><b>{{ item.displayName || item.name }}</b><em>{{ item.description }}</em></span>
        </button>
        <p v-if="!filteredSkills.length" class="skillEmpty">{{ translate(skillsLoading ? '正在加载技能…' : skills.length ? '没有匹配的技能' : '暂无可用技能') }}</p>
        <div class="menuFoot"><button class="menuAction" type="button" @click="emit('browseSkills')">{{ translate('浏览全部 Skill') }}</button></div>
      </div>
    </el-popover>

    <el-popover trigger="click" placement="top-start" :width="184" popper-class="railPopper">
      <template #reference>
        <button class="railButton" type="button" :disabled="!annotatable" :aria-label="translate('标注')" :title="translate('标注')">
          <icon-crop :size="15" aria-hidden="true" />
          <span class="railLabel">{{ translate('标注') }}</span>
        </button>
      </template>
      <div class="railMenu">
        <button class="annotateRow" type="button" :disabled="!canRegion" @click="onAnnotate('region')">{{ translate('选画面区域') }}</button>
        <button class="annotateRow" type="button" :disabled="!canRange" @click="onAnnotate('range')">{{ translate('选时间线区间') }}</button>
        <button class="annotateRow" type="button" :disabled="!canSentence" @click="onAnnotate('sentence')">{{ translate('选文字稿句子') }}</button>
      </div>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import axios from "axios";
import { ElDropdown, ElDropdownItem, ElDropdownMenu, ElPopover } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconChevronDown, IconCrop, IconMovie, IconPhoto, IconSearch, IconSparkles } from "@tabler/icons-vue";
import { styleGroups } from "@/pages/workspace/panels/timeline/videoStyles";

export type ComposerMode = "agent" | "image" | "video";
const props = defineProps<{
  mode: ComposerMode; styleId?: string; directory?: string;
  canRegion: boolean; canRange: boolean; canSentence: boolean;
}>();
const emit = defineEmits<{
  "update:mode": [mode: ComposerMode]; "update:styleId": [styleId: string];
  skill: [name: string]; annotate: [kind: "region" | "range" | "sentence"];
  manageStyle: []; browseSkills: [];
}>();

const modes: { id: ComposerMode; label: string; hint: string }[] = [
  { id: "agent", label: "Agent", hint: "对话里改片" },
  { id: "image", label: "图片生成", hint: "出图再入轨" },
  { id: "video", label: "视频生成", hint: "出片再入轨" },
];
const modeLabel = computed(() => modes.find(item => item.id === props.mode)?.label ?? "Agent");
const modeIcon = computed(() => props.mode === "image" ? IconPhoto : props.mode === "video" ? IconMovie : IconSparkles);
const skillQuery = ref("");
const skills = ref<{ name: string; displayName: string; description: string }[]>([]);
const skillsLoading = ref(false);
const annotatable = computed(() => props.canRegion || props.canRange || props.canSentence);

// 六种首批配色主题，按风格分组的首项取色，够区分即可。
const styleChoices = computed(() => {
  const palette = ["#2f6fd0", "#12805c", "#b06a2c", "#7a4bc2", "#c2255c", "#111111"];
  return styleGroups.slice(0, 6).flatMap((group, index) => group.styles.slice(0, 1).map(style => ({
    slug: style.slug, name: style.name, summary: style.summary, swatch: palette[index] ?? "#111111",
  })));
});
const activeStyleName = computed(() => styleChoices.value.find(item => item.slug === props.styleId)?.name ?? translate("精选"));
const activeSwatch = computed(() => styleChoices.value.find(item => item.slug === props.styleId)?.swatch ?? "var(--el-color-primary)");
const filteredSkills = computed(() => {
  const keyword = skillQuery.value.trim().toLowerCase();
  return skills.value.filter(item => !keyword || `skill:${item.name} ${item.displayName} ${item.description}`.toLowerCase().includes(keyword)).slice(0, 8);
});

// 与 skillMenu 共用 /api/agent/skills，只在这里取一次。
async function loadSkills() {
  if (skills.value.length || skillsLoading.value) return;
  skillsLoading.value = true;
  try {
    const { data } = await axios.get("/api/agent/skills", {
      params: { directory: props.directory }, headers: { "x-lumo-workspace": "1" },
    });
    if (data.code === 200) skills.value = data.data;
  } catch { skills.value = []; } finally { skillsLoading.value = false; }
}

function onMode(command: string) { emit("update:mode", command as ComposerMode); }
function onStyle(command: string) { emit("update:styleId", command); }
function onSkill(command: string) { skillQuery.value = ""; emit("skill", command); }
function onAnnotate(command: string) { emit("annotate", command as "region" | "range" | "sentence"); }
</script>

<style scoped lang="scss">
.recipeRail {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 0 0 6px;

  .modeButton,
  .railButton {
    display: inline-flex;
    flex: 0 0 auto;
    gap: 5px;
    align-items: center;
    height: 26px;
    padding: 0 8px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 12px;
    background: transparent;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
    cursor: pointer;

    &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
    &:disabled { opacity: .45; cursor: not-allowed; }
  }

  .modeButton { color: var(--el-color-primary); border-color: var(--el-color-primary-light-7); background: var(--el-color-primary-light-9); }
  .swatch { width: 10px; height: 10px; border-radius: 3px; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 12%); }
}

:global(.railItem) {
  display: inline-flex;
  flex-direction: column;
  gap: 1px;

  em { color: var(--el-text-color-placeholder); font-size: 11px; font-style: normal; }
  &.checked::before { content: "✓"; margin-inline-end: 4px; color: var(--el-color-primary); }
}

:global(.railMenu) {
  width: 268px;
  max-height: 340px;
  overflow-y: auto;

  .menuHead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px 10px 6px;
    color: var(--el-text-color-secondary);
    font-size: 11.5px;

    em { color: var(--el-text-color-placeholder); font-style: normal; }
  }

  .menuAction { color: var(--el-color-primary); font: inherit; font-size: 11.5px; background: transparent; border: 0; cursor: pointer; }

  .styleRow, .skillRow {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    width: 100%;
    padding: 6px 10px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 12px;
    text-align: start;
    background: transparent;
    border: 0;
    cursor: pointer;

    &:hover { background: var(--el-fill-color-light); }
    &.on { background: var(--el-fill-color); }
  }

  .styleChip { flex: 0 0 auto; width: 16px; height: 16px; margin-top: 2px; border-radius: 5px; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 12%); }
  .styleText, .skillText { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .styleText b, .skillText b { color: var(--el-text-color-primary); font-size: 12px; font-weight: 600; }
  .styleText em, .skillText em { display: -webkit-box; overflow: hidden; color: var(--el-text-color-placeholder); font-size: 11px; font-style: normal; line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }

  .skillSearch {
    display: flex;
    gap: 5px;
    align-items: center;
    margin: 0 10px 6px;
    padding: 3px 7px;
    color: var(--el-text-color-placeholder);
    background: var(--el-fill-color-light);
    border-radius: 7px;

    input { flex: 1; min-width: 0; color: var(--el-text-color-primary); font: inherit; font-size: 12px; background: transparent; border: 0; outline: none; }
  }

  .annotateRow {
    display: block;
    width: 100%;
    padding: 7px 10px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 12px;
    text-align: start;
    background: transparent;
    border: 0;
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-fill-color-light); }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }
  }

  .skillEmpty { margin: 6px 10px; color: var(--el-text-color-placeholder); font-size: 11.5px; }
  .menuFoot { padding: 4px 10px 2px; border-top: 1px solid var(--el-border-color-lighter); }
}
</style>