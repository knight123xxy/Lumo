<template>
  <aside class="assetLibrary" :aria-label="translate('素材库')">
    <div class="assetToolbar">
      <label class="assetSearch">
        <icon-search :size="14" aria-hidden="true" />
        <input v-model="query" type="search" :placeholder="translate('搜索')" :aria-label="translate('搜索素材')" />
      </label>
      <el-button class="toolButton" text size="small" :loading="busy" :aria-label="translate('上传')" :title="translate('上传')" @click="pickFiles">
        <icon-upload :size="16" />
      </el-button>
      <el-popover trigger="click" placement="bottom-end" :width="228" popper-class="poolMorePopper">
        <template #reference>
          <button class="toolButton plain" type="button" :aria-label="translate('更多操作')" :title="translate('更多操作')">
            <icon-dots :size="16" aria-hidden="true" />
          </button>
        </template>
        <div class="poolMore">
          <div class="poolMoreRow">
            <button class="poolMoreIcon" type="button" disabled :aria-label="translate('新建文件夹')" :title="translate('新建文件夹暂未开放')"><icon-folder-plus :size="17" aria-hidden="true" /></button>
            <button class="poolMoreIcon" type="button" :class="{ on: more === 'view' }" :aria-label="translate('显示方式')" :title="translate('显示方式')" @click="more = more === 'view' ? '' : 'view'"><icon-layout-grid :size="17" aria-hidden="true" /></button>
            <button class="poolMoreIcon" type="button" :class="{ on: more === 'sort' }" :aria-label="translate('排序')" :title="translate('排序')" @click="more = more === 'sort' ? '' : 'sort'"><icon-arrows-sort :size="17" aria-hidden="true" /></button>
            <button class="poolMoreIcon" type="button" :class="{ on: more === 'filter' }" :aria-label="translate('按分类筛选')" :title="translate('按分类筛选')" @click="more = more === 'filter' ? '' : 'filter'"><icon-filter :size="17" aria-hidden="true" /></button>
          </div>
          <div v-if="more" class="poolMoreList">
            <template v-if="more === 'view'">
              <button v-for="item in viewChoices" :key="item.id" type="button" :class="{ on: view === item.id }" @click="setView(item.id)"><component :is="item.icon" :size="15" aria-hidden="true" /><span>{{ translate(item.label) }}</span></button>
            </template>
            <template v-else-if="more === 'sort'">
              <button v-for="item in sorts" :key="item.id" type="button" :class="{ on: sort === item.id }" @click="setSort(item.id)"><span>{{ translate(item.label) }}</span></button>
            </template>
            <template v-else>
              <button v-for="item in kindCounts" :key="item.kind" type="button" :class="{ off: hiddenKinds.has(item.kind) }" :aria-pressed="!hiddenKinds.has(item.kind)" @click="toggleKind(item.kind)">
                <component :is="hiddenKinds.has(item.kind) ? IconEyeOff : IconEye" :size="15" aria-hidden="true" /><span>{{ translate(item.label) }}</span><em>{{ item.count }}</em>
              </button>
              <button type="button" class="poolMoreReset" @click="showAll">{{ translate('显示全部') }}</button>
            </template>
          </div>
        </div>
      </el-popover>
      <input ref="fileInput" type="file" multiple :accept="fileAccept" class="fileInput" @change="onFiles" />
    </div>
    <div v-if="view === 'table' && visibleAssets.length" class="assetTableHead" role="row">
      <span>{{ translate('名称') }}</span><span>{{ translate('类型') }}</span><span>{{ translate('时长') }}</span><span>{{ translate('大小') }}</span>
    </div>
    <div v-else-if="view === 'table'" />
    <div v-if="!visibleAssets.length && view !== 'table'" class="assetEmpty">{{ translate(assets.length ? '没有符合条件的素材' : '导入素材开始剪辑') }}</div>
    <div v-else-if="view === 'table'" class="assetList table">
      <button v-for="asset in visibleAssets" :key="asset.id" class="assetRow" type="button" draggable="true" :title="asset.name"
        @dragstart="startDrag($event, asset.id)" @click="$emit('addClip', asset)">
        <span class="assetName"><component :is="assetIcon(asset.kind)" :size="14" aria-hidden="true" />{{ asset.name }}</span>
        <span>{{ translate(kindLabel(asset.kind)) }}</span>
        <span>{{ asset.duration ? formatDuration(asset.duration) : '—' }}</span>
        <span>{{ (asset.size / 1024 / 1024).toFixed(1) }}MB</span>
      </button>
    </div>
    <div v-else class="assetList" :class="view">
      <button
        v-for="asset in visibleAssets"
        :key="asset.id"
        class="assetItem"
        type="button"
        draggable="true"
        :title="asset.name"
        @dragstart="startDrag($event, asset.id)"
        @click="$emit('addClip', asset)">
        <span class="assetThumb" :class="`kind-${asset.kind}`">
          <img v-if="asset.kind === 'image' && thumbs[asset.id]" :src="thumbs[asset.id]" alt="" loading="lazy" decoding="async" />
          <video v-else-if="asset.kind === 'video' && thumbs[asset.id]" :src="thumbs[asset.id]" muted playsinline preload="metadata" aria-hidden="true" />
          <component :is="assetIcon(asset.kind)" v-else :size="15" aria-hidden="true" />
          <em v-if="asset.duration">{{ formatDuration(asset.duration) }}</em>
        </span>
        <span class="assetText">
          <span class="assetName">{{ asset.name }}</span>
          <span class="assetMeta">{{ assetMeta(asset) }}</span>
        </span>
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import {
  IconArrowsSort, IconDots, IconEye, IconEyeOff, IconFilter, IconFolderPlus, IconLayoutGrid, IconLayoutList, IconTable,
  IconMusic, IconPhoto, IconSearch, IconSubtitles, IconUpload, IconVideo,
} from "@tabler/icons-vue";
import type { AssetItem } from "../timelineTypes";
import { timelineAssetMime } from "../timelineModel";

const props = defineProps<{ directory: string; assets: AssetItem[]; busy: boolean }>();
const emit = defineEmits<{
  importFiles: [files: File[]];
  addClip: [asset: AssetItem];
}>();

const fileInput = ref<HTMLInputElement>();
// ACT: 缩略图用项目文件直读，生成 object URL；离开组件时统一释放。
const files = useWorkspaceFiles(props.directory);
const thumbs = ref<Record<string, string>>({});
const held: { release(): void }[] = [];
function thumbMime(asset: AssetItem) {
  if (asset.kind === "image") return asset.mimeType || "image/png";
  return asset.mimeType || "video/mp4";
}
watch(() => props.assets.map(asset => asset.id).join(","), () => {
  for (const asset of props.assets) {
    if (thumbs.value[asset.id] || (asset.kind !== "video" && asset.kind !== "image")) continue;
    const handle = files.acquireUrl(asset.path, thumbMime(asset));
    held.push(handle);
    void handle.url.then(url => { thumbs.value = { ...thumbs.value, [asset.id]: url }; }, () => {});
  }
}, { immediate: true });
onScopeDispose(() => { held.forEach(handle => handle.release()); held.length = 0; });
const fileAccept = "video/*,audio/*,image/*,.srt";
const query = ref("");
const view = ref<"list" | "grid" | "table">("list");
// 更多菜单先横行图标，再按所选展开对应选项。
const more = ref<"" | "view" | "sort" | "filter">("");
const sort = ref<"added" | "name" | "duration" | "size">("added");
const hiddenKinds = ref(new Set<AssetItem["kind"]>());
const kinds: { kind: AssetItem["kind"]; label: string }[] = [
  { kind: "video", label: "视频" },
  { kind: "audio", label: "音频" },
  { kind: "image", label: "图片" },
  { kind: "srt", label: "字幕" },
];
const viewChoices = [
  { id: "list", label: "列表视图", icon: IconLayoutList },
  { id: "grid", label: "缩略图视图", icon: IconLayoutGrid },
  { id: "table", label: "表格视图", icon: IconTable },
] as const;
const sorts = [
  { id: "added", label: "添加顺序" },
  { id: "name", label: "名称" },
  { id: "duration", label: "时长" },
  { id: "size", label: "大小" },
] as const;

const kindCounts = computed(() => kinds.map(item => ({ ...item, count: props.assets.filter(asset => asset.kind === item.kind).length })));

const visibleAssets = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  const list = props.assets.filter(asset => !hiddenKinds.value.has(asset.kind)
    && (!keyword || asset.name.toLowerCase().includes(keyword)));
  const order = [...list];
  if (sort.value === "name") order.sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));
  else if (sort.value === "duration") order.sort((left, right) => (right.duration ?? 0) - (left.duration ?? 0));
  else if (sort.value === "size") order.sort((left, right) => right.size - left.size);
  return order;
});

function setView(value: string) { view.value = value === "grid" ? "grid" : value === "table" ? "table" : "list"; }
function setSort(value: string) { sort.value = value as typeof sort.value; }
function toggleKind(kind: AssetItem["kind"]) {
  const next = new Set(hiddenKinds.value);
  if (next.has(kind)) next.delete(kind); else next.add(kind);
  hiddenKinds.value = next;
}
function showAll() { hiddenKinds.value = new Set(); }

function formatDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function pickFiles() {
  fileInput.value?.click();
}

defineExpose({ openPicker: pickFiles });

function onFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (files.length) emit("importFiles", files);
}

function startDrag(event: DragEvent, id: string) {
  if (!event.dataTransfer) return;
  event.dataTransfer.setData(timelineAssetMime, id);
  event.dataTransfer.effectAllowed = "copy";
}

function assetIcon(kind: AssetItem["kind"]) {
  if (kind === "video") return IconVideo;
  if (kind === "audio") return IconMusic;
  if (kind === "srt") return IconSubtitles;
  return IconPhoto;
}

function kindLabel(kind: AssetItem["kind"]) {
  return kind === "video" ? "视频" : kind === "audio" ? "音频" : kind === "srt" ? "字幕" : "图片";
}

function assetMeta(asset: AssetItem) {
  if (asset.width && asset.height) return `${asset.width}×${asset.height}`;
  return `${(asset.size / 1024 / 1024).toFixed(1)}MB`;
}
</script>

<style scoped lang="scss">
.assetLibrary {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  background: var(--el-bg-color-overlay);

  .assetToolbar {
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 8px 8px 6px;
  }

  .assetSearch {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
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
    border-radius: var(--ui-radius);

    &.plain { background: transparent; border: 0; cursor: pointer; }
    &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
    &:disabled { opacity: .4; cursor: not-allowed; }
  }

  .assetSearch + .toolButton { margin-inline-start: 2px; }

  .fileInput { display: none; }

  .toolButton { flex: 0 0 auto; }

  .assetEmpty {
    margin: 24px 8px;
    color: var(--el-text-color-secondary);
    font-size: var(--fs-caption);
    text-align: center;
  }

  .assetTableHead,
  .assetList.table .assetRow {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 48px 52px 56px;
    gap: 6px;
    align-items: center;
  }

  .assetTableHead {
    padding: 4px 10px;
    color: var(--el-text-color-placeholder);
    font-size: var(--fs-caption-2);
    border-bottom: 1px solid var(--el-border-color-lighter);

    span:not(:first-child) { text-align: end; }
  }

  .assetList.table {
    padding: 2px 0;

    .assetRow {
      width: 100%;
      padding: 5px 10px;
      color: var(--el-text-color-regular);
      font: inherit;
      font-size: var(--fs-caption);
      text-align: start;
      background: transparent;
      border: 0;
      cursor: pointer;

      &:hover { background: var(--el-fill-color-light); }
      span:not(.assetName) { color: var(--el-text-color-placeholder); text-align: end; font-variant-numeric: tabular-nums; }
    }

    .assetName { display: flex; gap: 6px; align-items: center; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  }

  .assetList {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 8px;

    &.grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
      gap: 8px;
      align-content: start;

      .assetItem { flex-direction: column; align-items: stretch; gap: 4px; padding: 0; }
      .assetThumb { aspect-ratio: 4 / 3; border-radius: var(--ui-radius); }
      .assetMeta { display: none; }
      .assetName { font-size: var(--fs-caption); }
    }

    .assetItem {
      display: flex;
      gap: 8px;
      align-items: center;
      width: 100%;
      padding: 5px 6px;
      color: var(--el-text-color-primary);
      font-size: var(--fs-caption);
      text-align: left;
      background: transparent;
      border: 0;
      border-radius: var(--ui-radius);
      cursor: pointer;
      transition: background-color .15s ease;

      &:hover { background: var(--el-fill-color-light); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
    }

    .assetThumb {
      position: relative;
      display: grid;
      flex: 0 0 44px;
      place-items: center;
      height: 30px;
      overflow: hidden;
      color: var(--el-text-color-placeholder);
      background: linear-gradient(160deg, var(--el-fill-color-light), var(--el-fill-color));
      border: 1px solid var(--el-border-color-lighter);
      border-radius: var(--ui-radius);

      img, video { width: 100%; height: 100%; object-fit: cover; }
      &.kind-video { color: #6b7280; }
      &.kind-audio { color: #12805c; }
      &.kind-srt { color: #7a4bc2; }
      &.kind-image { color: #b06a2c; }

      em {
        position: absolute;
        inset-block-end: 2px;
        inset-inline-end: 3px;
        padding: 0 3px;
        color: #fff;
        font-size: var(--fs-caption-2);
        font-style: normal;
        font-variant-numeric: tabular-nums;
        background: rgb(0 0 0 / 52%);
        border-radius: var(--ui-radius-small);
      }
    }

    .assetText { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
    .assetName { color: var(--el-text-color-primary); font-size: var(--fs-caption); line-height: 1.4; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .assetMeta { color: var(--el-text-color-placeholder); font-size: var(--fs-caption-2); font-variant-numeric: tabular-nums; }
  }
}

:global(.menuItem) {
  &.checked::before { content: "✓"; margin-inline-end: 4px; color: var(--color-accent); }
}

:global(.filterMenu) {
  min-width: 210px;
  padding: 4px 0;

  .filterHeader {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 0 10px 6px;
    color: var(--el-text-color-secondary);
    font-size: var(--fs-caption);
  }

  .filterAll {
    color: var(--color-accent);
    font: inherit;
    font-size: var(--fs-caption);
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .filterRow {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    padding: 6px 10px;
    color: var(--el-text-color-primary);
    font: inherit;
    font-size: var(--fs-caption);
    text-align: left;
    background: transparent;
    border: 0;
    cursor: pointer;

    &:hover { background: var(--el-fill-color-light); }
    &.off { color: var(--el-text-color-disabled); }
    em { margin-inline-start: auto; color: var(--el-text-color-secondary); font-style: normal; }
  }
}
</style>

<style lang="scss">
.el-popover.poolMorePopper {

  padding: 6px !important;
  border-radius: var(--ui-radius-large) !important;

  .poolMore { display: flex; flex-direction: column; gap: 4px; }
  .poolMoreRow { display: flex; gap: 2px; align-items: center; }
  .poolMoreIcon {
    display: grid;
    place-items: center;
    width: 32px;
    height: 30px;
    color: var(--el-text-color-regular);
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius);
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-fill-color-light); }
    &.on { color: var(--color-accent); background: var(--el-fill-color); }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }
  }

  .poolMoreList { display: flex; flex-direction: column; padding-block-start: 4px; border-top: 1px solid var(--el-border-color-lighter); }
  .poolMoreList button {
    display: flex;
    gap: 8px;
    align-items: center;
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

    &:hover { background: var(--el-fill-color-light); }
    &.on { color: var(--color-accent); }
    &.off { color: var(--el-text-color-disabled); }
    em { margin-inline-start: auto; color: var(--el-text-color-placeholder); font-style: normal; }
  }
  .poolMoreReset { color: var(--color-accent); }
}
</style>
