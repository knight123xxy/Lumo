<template>
  <el-popover ref="popover" trigger="click" placement="top-start" :width="296" popperClass="railPopper" @show="loadMine" @hide="expanded = false; creating = false">
    <template #reference>
      <button class="railButton" type="button" :aria-label="translate('设计风格')" :title="activeStyle?.name || translate('设计风格')">
        <icon-palette :size="17" aria-hidden="true" />
      </button>
    </template>
    <div class="railMenu styleMenu">
      <template v-if="!creating">
        <div class="menuHead">{{ translate('精选') }}</div>
        <div class="featuredList">
          <button v-for="style in expanded ? catalog : featured" :key="style.slug" type="button" class="railRow" :aria-pressed="style.slug === styleId" :class="{ on: style.slug === styleId }" @click="select(style)">
            <span class="stylePreview" aria-hidden="true"><i v-for="hex in palettes[style.slug]" :key="hex" :style="{ background: hex }" /><icon-palette v-if="!palettes[style.slug]?.length" :size="17" /></span>
            <span class="railText"><b>{{ style.name }}</b><em>{{ style.summary }}</em></span>
          </button>
        </div>
        <button class="menuAction" type="button" @click="expanded = !expanded">{{ translate(expanded ? '收起' : '浏览全部风格') }}</button>
        <template v-if="directory">
          <div class="menuHead mineHead"><span>{{ translate('我的风格') }}</span><button class="menuAction" type="button" @click="creating = true">{{ translate('新建') }}</button></div>
          <p v-if="mineError" class="railEmpty" role="alert">{{ mineError }}</p>
          <p v-else-if="!mine.length" class="railEmpty" role="status">{{ translate(loading ? '正在加载…' : '当前工作区暂无风格') }}</p>
          <button v-for="style in mine" :key="style.slug" class="railRow" type="button" :class="{ on: style.slug === styleId }" @click="select(style)">
            <icon-palette :size="17" aria-hidden="true" /><span class="railText"><b>{{ style.name }}</b><em>{{ style.summary }}</em></span>
          </button>
        </template>
      </template>
      <form v-else class="styleForm" @submit.prevent="save">
        <b>{{ translate('新建风格') }}</b>
        <label>{{ translate('名称') }}<input v-model="name" required maxlength="80" /></label>
        <label>{{ translate('风格描述') }}<textarea v-model="summary" required maxlength="2000" rows="3" /></label>
        <p v-if="saveError" role="alert">{{ saveError }}</p>
        <div><button type="button" class="menuAction" @click="creating = false">{{ translate('取消') }}</button><button class="menuAction" :disabled="saving || !name.trim() || !summary.trim()">{{ translate('保存') }}</button></div>
      </form>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElPopover } from "element-plus";
import { IconPalette } from "@tabler/icons-vue";
import { translate } from "@lumo/i18n/vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { styleGroups, styleSections } from "@/pages/workspace/panels/timeline/videoStyles";
import type { ProjectStyle } from "@/pages/workspace/panels/timeline/timelineTypes";

const props = defineProps<{ directory?: string; styleId?: string }>();
const emit = defineEmits<{ select: [style: ProjectStyle] }>();
const catalog = styleGroups.flatMap(group => group.styles.map(style => ({ ...style, group: group.name, ...styleSections[style.slug] })));
const featured = styleGroups.flatMap(group => catalog.filter(style => style.group === group.name).slice(0, 1));
const palettes = Object.fromEntries(catalog.map(style => [style.slug, [...new Set(style.colors?.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi))].slice(0, 4)]));
const popover = ref<InstanceType<typeof ElPopover>>();
const expanded = ref(false);
const creating = ref(false);
const mine = ref<ProjectStyle[]>([]);
const activeStyle = computed(() => [...mine.value, ...catalog].find(style => style.slug === props.styleId));
const loading = ref(false);
const mineError = ref("");
const name = ref("");
const summary = ref("");
const saving = ref(false);
const saveError = ref("");
let revision = 0;

function select(style: ProjectStyle) {
  popover.value?.hide();
  emit("select", style);
}

function isStyle(value: unknown): value is ProjectStyle {
  if (!value || typeof value !== "object") return false;
  const style = value as Record<string, unknown>;
  return ["slug", "name", "group", "summary"].every(key => typeof style[key] === "string" && style[key]) &&
    ["colors", "fonts", "essence", "motion"].every(key => style[key] === undefined || typeof style[key] === "string");
}

async function loadMine() {
  const version = ++revision;
  const directory = props.directory;
  if (!directory) return;
  const files = useWorkspaceFiles(directory);
  loading.value = true;
  mineError.value = "";
  try {
    const { entries } = await files.list();
    const result = await Promise.allSettled(entries.filter(entry => entry.type === "file" && entry.name.endsWith(".style.json")).map(async entry => {
      const value = await files.readJson(entry.path);
      if (!isStyle(value)) throw new Error();
      return value;
    }));
    if (revision !== version) return;
    mine.value = result.flatMap(row => row.status === "fulfilled" ? [row.value] : []);
    if (result.some(row => row.status === "rejected")) mineError.value = translate("部分风格文件无法读取");
  } catch {
    if (revision === version) { mine.value = []; mineError.value = translate("无法读取工作区风格"); }
  } finally {
    if (revision === version) loading.value = false;
  }
}

async function save() {
  const directory = props.directory;
  if (!directory || saving.value || !name.value.trim() || !summary.value.trim()) return;
  const style: ProjectStyle = { slug: `custom-${crypto.randomUUID()}`, name: name.value.trim(), summary: summary.value.trim(), group: translate("我的风格") };
  saving.value = true;
  saveError.value = "";
  try {
    await useWorkspaceFiles(directory).writeJson(`${style.slug}.style.json`, style, true);
    if (directory !== props.directory) return;
    ++revision;
    loading.value = false;
    mine.value = [...mine.value, style];
    creating.value = false;
    name.value = summary.value = "";
    select(style);
  } catch {
    if (directory === props.directory) saveError.value = translate("保存失败，请重试");
  } finally { saving.value = false; }
}

watch(() => props.directory, () => {
  ++revision;
  popover.value?.hide();
  mine.value = [];
  mineError.value = saveError.value = name.value = summary.value = "";
});
</script>

<style scoped lang="scss">
.styleMenu {
  .featuredList { flex: 0 0 auto; max-height: min(220px, 30dvh); overflow-y: auto; }
  .mineHead { margin-top: 6px; padding-top: 8px; border-top: 1px solid var(--el-border-color-lighter); }
  .stylePreview { display: flex; align-items: stretch; justify-content: center; flex: 0 0 38px; height: 26px; align-self: center; overflow: hidden; border-radius: var(--ui-radius-small); background: var(--el-fill-color-light); }
  .stylePreview i { flex: 1; }
  .stylePreview svg { align-self: center; }
  .styleForm { display: grid; gap: 10px; padding: 8px; font-size: var(--fs-caption); }
  .styleForm label { display: grid; gap: 4px; }
  .styleForm input, .styleForm textarea { font: inherit; color: inherit; background: var(--el-fill-color-blank); border: 1px solid var(--el-border-color); border-radius: var(--ui-radius-small); padding: 6px; }
  .styleForm div { text-align: end; }
}
</style>
