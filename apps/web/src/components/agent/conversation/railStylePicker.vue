<template>
  <button class="railButton" type="button" :aria-label="translate('设计风格')" :title="activeStyle?.name || translate('设计风格')" @click="openDialog">
    <icon-palette :size="17" aria-hidden="true" />
  </button>
  <el-dialog v-model="open" :title="translate('设计风格')" width="min(880px, calc(100vw - 48px))" align-center append-to-body class="styleDialog">
    <div class="styleDialogHead">
      <el-input v-model="query" class="styleSearch" :prefix-icon="IconSearch" clearable :placeholder="translate('搜索风格名称或描述')" :aria-label="translate('搜索风格')" />
      <div v-if="directory" class="styleScopeTabs" role="tablist" :aria-label="translate('风格来源')">
        <button v-for="tab in scopeTabs" :key="tab.id" class="styleScopeTab" :class="{ on: scope === tab.id }" type="button" role="tab"
          :aria-selected="scope === tab.id" @click="scope = tab.id">{{ translate(tab.label) }}<em v-if="tab.id === 'mine'">{{ mine.length }}</em></button>
      </div>
    </div>

    <!-- 新建我的风格（保留原能力，放进弹窗内） -->
    <form v-if="creating" class="styleForm" @submit.prevent="save">
      <b>{{ translate('新建风格') }}</b>
      <label>{{ translate('名称') }}<el-input v-model="name" maxlength="80" :aria-label="translate('风格名称')" /></label>
      <label>{{ translate('风格描述') }}<el-input v-model="summary" type="textarea" :rows="3" maxlength="2000" :aria-label="translate('风格描述')" /></label>
      <p v-if="saveError" class="styleError" role="alert">{{ saveError }}</p>
      <div class="styleFormActions">
        <el-button @click="creating = false">{{ translate('取消') }}</el-button>
        <el-button type="primary" native-type="submit" :loading="saving" :disabled="!name.trim() || !summary.trim()">{{ translate('保存') }}</el-button>
      </div>
    </form>

    <template v-else>
      <p v-if="scope === 'lemo' && !lemoInstalled" class="styleEmpty" role="status">{{ translate('lemo 风格包未安装：请到 设置 → 外部资源 下载（约 0.83MB，CC BY-NC 4.0）') }}</p>
      <p v-if="scope === 'mine' && mineError" class="styleError" role="alert">{{ mineError }}</p>
      <p v-else-if="scope === 'mine' && loading" class="styleEmpty" role="status">{{ translate('正在加载…') }}</p>
      <p v-else-if="!filtered.length" class="styleEmpty" role="status">{{ query.trim() ? translate('没有匹配的风格') : translate('当前工作区暂无风格') }}</p>
      <div v-else class="styleGrid">
        <button v-for="style in filtered" :key="style.slug" class="styleCard" :class="{ on: style.slug === styleId }" type="button"
          :aria-pressed="style.slug === styleId" @click="select(style)">
          <span class="styleSwatch" :style="swatchStyle(style)">
            <img v-if="style.preview" class="styleSwatchImage" :src="style.preview" :alt="`${style.name} 预览`" loading="lazy" decoding="async" />
            <span v-else class="styleSwatchPending">{{ translate('预览待补') }}</span>
            <span v-if="style.slug === styleId" class="styleCheck"><icon-check :size="14" /></span>
          </span>
          <span v-if="scope === 'lemo'" class="styleSourceBadge">{{ (style as { needsImage?: boolean }).needsImage ? translate('需生图') : "lemo" }}</span>
          <b class="styleName">{{ style.name }}</b>
          <em class="styleSummary">{{ style.summary }}</em>
        </button>
      </div>
    </template>

    <template #footer>
      <div class="styleDialogFooter">
        <span class="styleDialogHint">{{ translate('选中后只把风格名称放进输入框，完整约束作为隐藏提示传给模型') }}</span>
        <el-button v-if="directory && scope === 'mine' && !creating" @click="startCreate">{{ translate('新建风格') }}</el-button>
        <el-button @click="open = false">{{ translate('关闭') }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { IconCheck, IconPalette, IconSearch } from "@tabler/icons-vue";
import { translate } from "@lumo/i18n/vue";
import axios from "axios";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { styleGroups, styleSections } from "@/pages/workspace/panels/timeline/videoStyles";
import type { ProjectStyle } from "@/pages/workspace/panels/timeline/timelineTypes";

const props = defineProps<{ directory?: string; styleId?: string }>();
const emit = defineEmits<{ select: [style: ProjectStyle] }>();

const catalog = styleGroups.flatMap(group => group.styles.map(style => ({ ...style, group: group.name, ...styleSections[style.slug] })));
const palettes = Object.fromEntries(catalog.map(style => [style.slug, [...new Set(style.colors?.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi) ?? [])].slice(0, 4)]));

const open = ref(false);
const query = ref("");
const scope = ref<"featured" | "lemo" | "mine">("featured");
const scopeTabs = [{ id: "featured", label: "精选风格" }, { id: "lemo", label: "lemo 渲染" }, { id: "mine", label: "我的风格" }] as const;
// ACT(task-91 M4-C)：lemo 渲染风格（99 个，运行时从已安装风格包读取；双来源不硬合并）
const lemoStyles = ref<{ slug: string; name: string; group: string; summary?: string; needsImage?: boolean; hasStyleMd?: boolean }[]>([]);
const lemoInstalled = ref(false);
async function loadLemoStyles() {
  try {
    const { data } = await axios.get<{ data: { installed: boolean; lemo: typeof lemoStyles.value } }>("/api/resources/styles");
    lemoStyles.value = data.data.lemo ?? [];
    lemoInstalled.value = data.data.installed;
  } catch { lemoStyles.value = []; lemoInstalled.value = false; }
}
const mine = ref<ProjectStyle[]>([]);
const loading = ref(false);
const mineError = ref("");
const creating = ref(false);
const name = ref("");
const summary = ref("");
const saving = ref(false);
const saveError = ref("");
let revision = 0;

const activeStyle = computed(() => [...mine.value, ...catalog].find(style => style.slug === props.styleId));
const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  const source = scope.value === "mine" ? mine.value : scope.value === "lemo"
    ? lemoStyles.value.map(style => ({
        slug: style.slug, name: style.name, group: style.group, summary: style.summary ?? "",
        needsImage: style.needsImage, hasStyleMd: style.hasStyleMd,
        // lemo 风格包不含预览图（我们不分发 demo 海报）；保持键存在，模板与 AI 风格共用同一渲染分支
        preview: undefined as string | undefined,
      }))
    : catalog;
  if (!keyword) return source;
  return source.filter(style => `${style.name} ${style.summary}`.toLowerCase().includes(keyword));
});

function swatchStyle(style: ProjectStyle) {
  const colors = palettes[style.slug] ?? [];
  if (colors.length >= 2) return { background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]} 55%, ${colors[2] ?? colors[0]})` };
  if (colors.length === 1) return { background: `radial-gradient(circle at 30% 25%, ${colors[0]}, color-mix(in srgb, ${colors[0]} 35%, #14121a))` };
  return { background: "linear-gradient(135deg, var(--el-color-primary-light-7), var(--el-fill-color-light))" };
}

function openDialog() {
  query.value = "";
  creating.value = false;
  scope.value = "featured";
  open.value = true;
  void loadLemoStyles();
  if (props.directory && !mine.value.length) void loadMine();
}

function select(style: ProjectStyle) {
  emit("select", style);
  open.value = false;
}

function startCreate() {
  creating.value = true;
  name.value = summary.value = "";
  saveError.value = "";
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
  open.value = false;
  mine.value = [];
  mineError.value = saveError.value = name.value = summary.value = "";
});
</script>

<style scoped lang="scss">
// task-80/90：主体固定高度——切到「我的风格」空态（只有一行字）时弹窗不再塌成一条。
// ACT: el-dialog 会把内容 teleport 到 body，scoped 的 :deep 匹配不到它的 __body，必须用 :global。
:global(.styleDialog .el-dialog__body) {
  display: flex;
  flex-direction: column;
  /* ACT: 用固定 height 而不是 min-height —— 内容少（空态）和多（几十张卡片）都保持同一高度，
     多出来的部分由 .styleGrid 自己滚动。 */
  height: min(460px, 62vh);
  overflow: hidden;
}
:global(.styleDialog .styleEmpty) {
  display: grid;
  flex: 1;
  place-items: center;
  margin: 16px 0;
}
:global(.styleDialog .styleGrid) {
  flex: 1;
  align-content: start;
}
.styleDialogHead { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 12px; }
.styleSearch { flex: 1 1 220px; min-width: 180px; }
.styleScopeTabs { display: flex; gap: 4px; padding: 2px; background: var(--el-fill-color-light); border-radius: 999px; }
.styleScopeTab {
  padding: 5px 12px; font-size: var(--fs-caption); color: var(--el-text-color-secondary); background: transparent; border: 0; border-radius: 999px; cursor: pointer;
  em { margin-left: 4px; font-style: normal; opacity: 0.7; }
  &.on { color: var(--el-text-color-primary); background: var(--el-bg-color); box-shadow: var(--el-box-shadow-lighter); }
}
.styleGrid { display: grid; flex: 1; grid-template-columns: repeat(auto-fill, minmax(186px, 1fr)); align-content: start; gap: 12px; max-height: min(52dvh, 520px); overflow-y: auto; padding: 2px; }
.styleCard {
  display: grid; gap: 6px; padding: 10px; text-align: start; background: var(--el-bg-color); border: 1px solid var(--el-border-color-lighter); border-radius: var(--ui-radius); cursor: pointer;
  transition: border-color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease;
  &:hover { transform: translateY(-1px); box-shadow: var(--el-box-shadow-light); }
  &.on { border-color: var(--el-color-primary); box-shadow: 0 0 0 1px var(--el-color-primary) inset; }
}
.styleSourceBadge { justify-self: start; padding: 1px 6px; font-size: 10px; color: var(--el-color-primary); background: var(--el-color-primary-light-9); border-radius: 999px; }
.styleSwatch { position: relative; display: block; height: 84px; overflow: hidden; border-radius: calc(var(--ui-radius) - 2px); }
.styleSwatchImage { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.styleSwatchPending { position: absolute; inset-block-end: 5px; inset-inline-start: 6px; font-size: 10px; color: var(--el-text-color-secondary); background: rgba(255, 255, 255, 0.72); padding: 1px 5px; border-radius: 999px; }
.styleCheck { position: absolute; inset-block-start: 6px; inset-inline-end: 6px; display: grid; place-items: center; width: 20px; height: 20px; color: #fff; background: var(--el-color-primary); border-radius: 50%; }
.styleName { font-size: var(--fs-body-sm); color: var(--el-text-color-primary); }
.styleSummary { font-size: var(--fs-caption-2); color: var(--el-text-color-secondary); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
// 空态/加载态在定高主体内垂直居中（高度与「精选风格」一致）
.styleEmpty { display: grid; flex: 1; place-items: center; margin: 16px 0; font-size: var(--fs-caption); color: var(--el-text-color-secondary); text-align: center; }
.styleError { margin: 8px 0; font-size: var(--fs-caption); color: var(--el-color-danger); }
.styleForm { display: grid; gap: 12px; }
.styleForm label { display: grid; gap: 6px; font-size: var(--fs-caption); color: var(--el-text-color-regular); }
.styleFormActions { display: flex; justify-content: flex-end; gap: 8px; }
.styleDialogFooter { display: flex; align-items: center; gap: 8px; }
.styleDialogHint { flex: 1; font-size: var(--fs-caption-2); color: var(--el-text-color-secondary); text-align: start; }
</style>
