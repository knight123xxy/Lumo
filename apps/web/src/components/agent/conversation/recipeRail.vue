<template>
  <div class="recipeRail" :aria-label="translate('创作设置')">
    <el-popover v-if="part !== 'end'" trigger="click" placement="top-start" :width="248" popper-class="railPopper">
      <template #reference>
        <button class="railButton" type="button" :aria-label="translate('创作模式')" :title="translate(`创作模式：${translate(modeLabel)}`)">
          <component :is="modeIcon" :size="17" aria-hidden="true" />
          <icon-chevron-down :size="12" class="railCaret" aria-hidden="true" />
        </button>
      </template>
      <div class="railMenu">
        <div class="menuHead"><span>{{ translate('创作模式') }}</span></div>
        <button v-for="item in modes" :key="item.id" class="railRow" type="button" :class="{ on: mode === item.id }" @click="onMode(item.id)">
          <component :is="item.icon" :size="15" aria-hidden="true" />
          <span class="railText"><b>{{ translate(item.label) }}</b><em>{{ translate(item.hint) }}</em></span>
        </button>
      </div>
    </el-popover>

    <el-popover v-if="part !== 'start'" trigger="click" placement="top-start" :width="268" popper-class="railPopper">
      <template #reference>
        <button class="railButton" type="button" :aria-label="translate('设计风格')" :title="translate(`设计风格：${activeStyleName}`)">
          <span class="styleDot" :style="{ background: activeSwatch }" aria-hidden="true" />
        </button>
      </template>
      <div class="railMenu">
        <div class="menuHead">
          <span>{{ translate('设计风格') }}</span>
          <button class="menuAction" type="button" @click="emit('manageStyle')">{{ translate('新建') }}</button>
        </div>
        <button v-for="item in styleChoices" :key="item.slug" class="railRow" type="button" :class="{ on: item.slug === styleId }" @click="onStyle(item.slug)">
          <span class="styleChip" :style="{ background: item.swatch }" aria-hidden="true" />
          <span class="railText"><b>{{ item.name }}</b><em>{{ item.summary }}</em></span>
        </button>
        <div class="menuFoot"><button class="menuAction" type="button" @click="emit('manageStyle')">{{ translate('浏览全部风格') }}</button></div>
      </div>
    </el-popover>

    <el-popover v-if="part !== 'start'" trigger="click" placement="top-start" :width="268" popper-class="railPopper" @show="loadSkills">
      <template #reference>
        <button class="railButton" type="button" :aria-label="translate('使用技能')" :title="translate('使用技能')">
          <icon-book :size="17" aria-hidden="true" />
        </button>
      </template>
      <div class="railMenu">
        <div class="menuHead"><span>{{ translate('技能') }}</span><em>{{ translate('点击插入') }}</em></div>
        <label class="railSearch">
          <icon-search :size="13" aria-hidden="true" />
          <input v-model="skillQuery" type="search" :placeholder="translate('搜索技能')" :aria-label="translate('搜索技能')" />
        </label>
        <button v-for="item in filteredSkills" :key="item.name" class="railRow" type="button" @click="onSkill(item.name)">
          <icon-book :size="15" aria-hidden="true" />
          <span class="railText"><b>{{ item.displayName || item.name }}</b><em>{{ item.description }}</em></span>
        </button>
        <p v-if="!filteredSkills.length" class="railEmpty">{{ translate(skillsLoading ? '正在加载技能…' : skills.length ? '没有匹配的技能' : '暂无可用技能') }}</p>
        <div class="menuFoot"><button class="menuAction" type="button" @click="emit('browseSkills')">{{ translate('浏览全部 Skill') }}</button></div>
      </div>
    </el-popover>

    <el-popover v-if="part !== 'start'" trigger="click" placement="top-start" :width="184" popper-class="railPopper">
      <template #reference>
        <button class="railButton annotate" type="button" :disabled="!annotatable" :aria-label="translate('标注')" :title="translate('标注选区')">
          <icon-crop :size="17" aria-hidden="true" />
        </button>
      </template>
      <div class="railMenu">
        <button class="railRow" type="button" :disabled="!canRegion" @click="onAnnotate('region')"><span class="railText"><b>{{ translate('选画面区域') }}</b></span></button>
        <button class="railRow" type="button" :disabled="!canRange" @click="onAnnotate('range')"><span class="railText"><b>{{ translate('选时间线区间') }}</b></span></button>
        <button class="railRow" type="button" :disabled="!canSentence" @click="onAnnotate('sentence')"><span class="railText"><b>{{ translate('选文字稿句子') }}</b></span></button>
      </div>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import axios from "axios";
import { ElPopover } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconBook, IconChevronDown, IconCrop, IconMovie, IconPhoto, IconSearch, IconSparkles } from "@tabler/icons-vue";
import { styleGroups } from "@/pages/workspace/panels/timeline/videoStyles";

export type ComposerMode = "agent" | "image" | "video";
const props = defineProps<{
  mode: ComposerMode; styleId?: string; directory?: string; part?: "start" | "end";
  canRegion: boolean; canRange: boolean; canSentence: boolean;
}>();
const emit = defineEmits<{
  "update:mode": [mode: ComposerMode]; "update:styleId": [styleId: string];
  skill: [name: string]; annotate: [kind: "region" | "range" | "sentence"];
  manageStyle: []; browseSkills: [];
}>();

const modes = computed(() => [
  { id: "agent" as const, label: "Agent", hint: "对话里改片", icon: IconSparkles },
  { id: "image" as const, label: "图片生成", hint: "出图再入轨", icon: IconPhoto },
  { id: "video" as const, label: "视频生成", hint: "出片再入轨", icon: IconMovie },
]);
const modeLabel = computed(() => modes.value.find(item => item.id === props.mode)?.label ?? "Agent");
const modeIcon = computed(() => modes.value.find(item => item.id === props.mode)?.icon ?? IconSparkles);
const skillQuery = ref("");
const skills = ref<{ name: string; displayName: string; description: string }[]>([]);
const skillsLoading = ref(false);

// 六种首批配色主题，按风格分组的首项取色，够区分即可。
const styleChoices = computed(() => {
  const palette = ["#2f6fd0", "#12805c", "#b06a2c", "#7a4bc2", "#c2255c", "#111111"];
  return styleGroups.slice(0, 6).flatMap((group, index) => group.styles.slice(0, 1).map(style => ({
    slug: style.slug, name: style.name, summary: style.summary, swatch: palette[index] ?? "#111111",
  })));
});
const activeStyleName = computed(() => styleChoices.value.find(item => item.slug === props.styleId)?.name ?? translate("精选"));
const activeSwatch = computed(() => styleChoices.value.find(item => item.slug === props.styleId)?.swatch ?? "conic-gradient(#e0793f 0 34%, #1f1f1f 34% 100%)");
const filteredSkills = computed(() => {
  const keyword = skillQuery.value.trim().toLowerCase();
  return skills.value.filter(item => !keyword || `skill:${item.name} ${item.displayName} ${item.description}`.toLowerCase().includes(keyword)).slice(0, 8);
});
const annotatable = computed(() => props.canRegion || props.canRange || props.canSentence);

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

function onMode(command: ComposerMode) { emit("update:mode", command); }
function onStyle(command: string) { emit("update:styleId", command); }
function onSkill(command: string) { skillQuery.value = ""; emit("skill", command); }
function onAnnotate(command: "region" | "range" | "sentence") { emit("annotate", command); }
</script>

<style scoped lang="scss">
.recipeRail {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  align-items: center;

  .railButton {
    display: inline-flex;
    gap: 1px;
    align-items: center;
    height: 30px;
    padding: 0 5px;
    color: var(--el-text-color-regular);
    font: inherit;
    background: transparent;
    border: 0;
    border-radius: 8px;
    cursor: pointer;

    &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
    &:disabled { opacity: .38; cursor: not-allowed; }
    &.annotate { color: var(--el-color-primary); }
  }

  .railCaret { color: var(--el-text-color-placeholder); }
  .styleDot {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 10%);
  }
}

:global(.railPopper) {
  padding: 4px !important;
  border-radius: 12px !important;

  .railMenu { display: flex; flex-direction: column; }

  .menuHead {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px 6px;
    color: var(--el-text-color-secondary);
    font-size: 11.5px;

    em { color: var(--el-text-color-placeholder); font-style: normal; }
  }

  .menuAction { color: var(--el-color-primary); font: inherit; font-size: 11.5px; background: transparent; border: 0; cursor: pointer; }

  .railRow {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    width: 100%;
    padding: 6px 8px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 12px;
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: 8px;
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-fill-color-light); }
    &.on { background: var(--el-fill-color); }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }
  }

  .styleChip { flex: 0 0 auto; width: 16px; height: 16px; margin-top: 2px; border-radius: 5px; box-shadow: inset 0 0 0 1px rgb(0 0 0 / 12%); }
  .railText { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .railText b { color: inherit; font-size: 12px; font-weight: 600; }
  .railText em { display: -webkit-box; overflow: hidden; color: var(--el-text-color-placeholder); font-size: 11px; font-style: normal; line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }

  .railSearch {
    display: flex;
    gap: 5px;
    align-items: center;
    margin: 0 8px 6px;
    padding: 3px 7px;
    color: var(--el-text-color-placeholder);
    background: var(--el-fill-color-light);
    border-radius: 7px;

    input { flex: 1; min-width: 0; color: var(--el-text-color-primary); font: inherit; font-size: 12px; background: transparent; border: 0; outline: none; }
  }

  .railEmpty { margin: 6px 8px; color: var(--el-text-color-placeholder); font-size: 11.5px; }
  .menuFoot { padding: 4px 8px 2px; border-top: 1px solid var(--el-border-color-lighter); }
}
</style>