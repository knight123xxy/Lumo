<template>
  <div class="recipeRail" :aria-label="translate('创作设置')">
    <el-popover v-if="part !== 'end'" ref="modePopover" trigger="click" placement="top-start" :width="248" popperClass="railPopper">
      <template #reference>
        <button class="railButton" type="button" :aria-label="translate('创作模式')" :title="translate(`创作模式：${translate(modeLabel)}`)">
          <component :is="modeIcon" :size="17" aria-hidden="true" />
          <span class="modeLabel">{{ translate(modeLabel) }}</span>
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

    <railStylePicker v-if="part !== 'start'" :directory="directory" :styleId="styleId" @select="style => emit('update:styleId', style.slug, style)" />

    <el-popover v-if="part !== 'start'" ref="skillPopover" trigger="click" placement="top-start" :width="296" popperClass="railPopper" @show="skillOpen = true" @hide="skillOpen = false">
      <template #reference>
        <button class="railButton" type="button" :disabled="!directory" :aria-label="translate('使用技能')" :title="translate('使用技能')">
          <icon-book :size="17" aria-hidden="true" />
        </button>
      </template>
      <div class="railMenu">
        <div class="menuHead"><span>{{ translate('技能') }}</span><em>{{ translate('点击插入') }}</em></div>
        <label class="railSearch">
          <icon-search :size="13" aria-hidden="true" />
          <input v-model="skillQuery" type="search" :placeholder="translate('搜索技能')" :aria-label="translate('搜索技能')" />
        </label>
        <button v-for="item in visibleSkills" :key="item.name" class="railRow" type="button" @click="onSkill(item.name)">
          <icon-book :size="15" aria-hidden="true" />
          <span class="railText"><b>{{ item.displayName || item.name }}</b><em>{{ item.description }}</em></span>
        </button>
        <p v-if="!filteredSkills.length" class="railEmpty">{{ translate(skillsError ? '加载技能失败，请重新打开重试' : skillsLoading ? '正在加载技能…' : skills.length ? '没有匹配的技能' : '暂无可用技能') }}</p>
        <div v-if="!skillQuery.trim() && filteredSkills.length > 8" class="menuFoot"><button class="menuAction" type="button" @click="allSkills = !allSkills">{{ translate(allSkills ? '收起' : '浏览全部 Skill') }}</button></div>
      </div>
    </el-popover>

    <button v-if="part !== 'start'" class="railButton annotate" type="button" :disabled="!canRegion" :aria-label="translate('标注')"
      :title="translate(canRegion ? '标注选区' : '当前场景不支持标注：先在画布选中区域，或切到有画面的预览')" @click="emit('annotate', 'region')">
      <icon-crop :size="15" aria-hidden="true" /><span>{{ translate('标注') }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import axios from "axios";
import { ElPopover } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconBook, IconChevronDown, IconCrop, IconMicrophone, IconMovie, IconPhoto, IconSearch, IconSparkles } from "@tabler/icons-vue";
import railStylePicker from "./railStylePicker.vue";
import type { ProjectStyle } from "@/pages/workspace/panels/timeline/timelineTypes";

export type ComposerMode = "agent" | "image" | "video" | "audio";
const props = defineProps<{
  mode: ComposerMode; styleId?: string; directory?: string; part?: "start" | "end";
  canRegion: boolean; canRange: boolean; canSentence: boolean;
}>();
const emit = defineEmits<{
  "update:mode": [mode: ComposerMode]; "update:styleId": [styleId: string, style: ProjectStyle];
  skill: [name: string]; annotate: [kind: "region" | "range" | "sentence"];
}>();

const modes = computed(() => [
  { id: "agent" as const, label: "Agent", hint: "对话里改片", icon: IconSparkles },
  { id: "image" as const, label: "图片生成", hint: "出图再入轨", icon: IconPhoto },
  { id: "video" as const, label: "视频生成", hint: "出片再入轨", icon: IconMovie },
  { id: "audio" as const, label: "音频生成", hint: "出旁白/对白", icon: IconMicrophone },
]);
const modeLabel = computed(() => modes.value.find(item => item.id === props.mode)?.label ?? "Agent");
const modeIcon = computed(() => modes.value.find(item => item.id === props.mode)?.icon ?? IconSparkles);
const skillQuery = ref("");
const skills = ref<{ name: string; displayName: string; description: string }[]>([]);
const skillsLoading = ref(false);

const modePopover = ref<InstanceType<typeof ElPopover>>();
const skillPopover = ref<InstanceType<typeof ElPopover>>();
const skillOpen = ref(false);
const allSkills = ref(false);
const skillsError = ref(false);
const filteredSkills = computed(() => {
  const keyword = skillQuery.value.trim().toLowerCase();
  return skills.value.filter(item => !keyword || `skill:${item.name} ${item.displayName} ${item.description}`.toLowerCase().includes(keyword));
});
const visibleSkills = computed(() => allSkills.value || skillQuery.value.trim() ? filteredSkills.value : filteredSkills.value.slice(0, 8));

watch([skillOpen, () => props.directory], async ([open, directory], _, onCleanup) => {
  skillQuery.value = "";
  allSkills.value = false;
  skills.value = [];
  if (!open || !directory) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  skillsLoading.value = true;
  skillsError.value = false;
  try {
    const { data } = await axios.get("/api/agent/skills", {
      params: { directory }, headers: { "x-lumo-workspace": "1" }, signal: controller.signal,
    });
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error();
    if (!controller.signal.aborted) skills.value = data.data;
  } catch {
    if (!controller.signal.aborted) skillsError.value = true;
  } finally {
    if (!controller.signal.aborted) skillsLoading.value = false;
  }
});

// 选完模式要主动关菜单：el-popover(trigger="click") 点内部按钮不会自动收起。
function onMode(command: ComposerMode) {
  modePopover.value?.hide();
  emit("update:mode", command);
}
function onSkill(name: string) {
  skillPopover.value?.hide();
  emit("skill", name);
}
</script>

<style scoped lang="scss">
.recipeRail {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  align-items: center;

  :deep(.railButton) {
    display: inline-flex;
    gap: 1px;
    align-items: center;
    height: 28px;
    padding: 0 5px;
    color: var(--el-text-color-regular);
    font: inherit;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius);
    cursor: pointer;

    &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
    &:disabled { opacity: .38; cursor: not-allowed; }
    &.annotate { color: var(--color-accent); }
  }

  .modeLabel { white-space: nowrap; }
  .railCaret { color: var(--el-text-color-placeholder); }

}
</style>

<style lang="scss">
.el-popover.railPopper {
  display: block;
  height: auto;
  max-width: calc(100vw - 16px);
  padding: 4px !important;
  border-radius: var(--ui-radius-large) !important;

  .railMenu {
    display: flex;
    flex-direction: column;
    max-height: min(360px, 55dvh);
    overflow-y: auto;
  }

  .menuHead {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px 6px;
    color: var(--el-text-color-secondary);
    font-size: var(--fs-caption);

    em { color: var(--el-text-color-placeholder); font-style: normal; }
  }

  .menuAction { color: var(--color-accent); font: inherit; font-size: var(--fs-caption); background: transparent; border: 0; cursor: pointer; }

  .railRow {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    width: 100%;
    padding: 6px 8px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: var(--fs-caption);
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius);
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-fill-color-light); }
    &.on { background: var(--el-fill-color); }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }
  }

  .railText { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .railText b { color: inherit; font-size: var(--fs-caption); font-weight: 600; }
  .railText em { display: -webkit-box; overflow: hidden; color: var(--el-text-color-placeholder); font-size: var(--fs-caption-2); font-style: normal; line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }

  .railSearch {
    display: flex;
    gap: 5px;
    align-items: center;
    margin: 0 8px 6px;
    padding: 3px 7px;
    color: var(--el-text-color-placeholder);
    background: var(--el-fill-color-light);
    border-radius: var(--ui-radius);

    input { flex: 1; min-width: 0; color: var(--el-text-color-primary); font: inherit; font-size: var(--fs-caption); background: transparent; border: 0; outline: none; }
  }

  .railEmpty { margin: 6px 8px; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); }
  .menuFoot { padding: 4px 8px 2px; border-top: 1px solid var(--el-border-color-lighter); }
}
</style>