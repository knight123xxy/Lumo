<template>
  <section class="timelinePanel" aria-label="时间线剪辑" :inert="savingAgentEdit" tabindex="0" @keydown="handleKeydown">
    <p v-if="hostOnly && !openFilmUrl && !openFilmAvailable" class="timelineError" role="alert">
      {{ translate("这个构建没有 OpenFilm 运行时，剪辑功能不可用；请使用带运行时的安装包") }}
    </p>
    <section v-if="openFilmUrl" class="embeddedEditor" :aria-label="translate('剪辑工作区')">
      <!-- 浮动操作组：浮在 Studio 自己那组工具图标右侧，同一水平线，不占布局高度 -->
      <div class="studioFloatActions" role="toolbar" :aria-label="translate('剪辑操作')">
        <button v-if="studioClipUndo" class="studioFloatButton" type="button" :title="translate('撤销片段修改')" :aria-label="translate('撤销片段修改')" @click="undoStudioClipEdit">
          <icon-arrow-back-up :size="14" aria-hidden="true" />
        </button>
        <el-popover trigger="click" placement="bottom-end" :width="240" :showArrow="false" popper-class="studioMenuPopper">
          <template #reference>
            <button class="studioFloatButton" type="button" :title="translate('更多操作')" :aria-label="translate('更多操作')">
              <icon-dots :size="14" aria-hidden="true" />
            </button>
          </template>
          <div class="studioMenu" role="menu">
            <button v-if="canvasDraftReady" type="button" role="menuitem" :disabled="canvasDraftSending" @click="sendCanvasDraft">{{ translate('把画布成片发送到 OpenFilm') }}</button>
            <button v-if="studioEditorSlow" type="button" role="menuitem" :disabled="openFilmLoading" @click="openStudio()">{{ translate('重新加载剪辑编辑器') }}</button>
            <p v-if="!canvasDraftReady && !studioEditorSlow" class="studioMenuEmpty">{{ translate('暂无可用的额外操作') }}</p>
          </div>
        </el-popover>
      </div>
      <!-- 拖拽投放区：跨源 iframe 会吞掉 dragover/drop，拖动媒体卡片时用透明盾接住落点 -->
      <div v-if="mediaDragActive" class="studioDropShield" :class="{ over: mediaDropInside }" @dragover.prevent="onMediaDragOver" @dragleave="onMediaDragLeave" @drop.prevent="onMediaDrop">
        <span class="studioDropHint">{{ mediaDropInside ? dropHintText : translate('拖到剪辑台即可插入时间线') }}</span>
      </div>
      <!-- 加载状态：居中浮层，不占一条高度，加载完自动消失 -->
      <div v-if="!studioEditorReady" class="studioLoading" role="status" aria-live="polite">
        <span class="studioLoadingText">{{ translate(studioEditorSlow ? '剪辑编辑器加载时间较长' : '正在加载剪辑时间线…') }}</span>
      </div>
      <iframe :key="`${openFilmUrl}:${studioFrameRevision}`" ref="studioFrame" :src="openFilmUrl" :title="translate('时间线编辑器')" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" referrerpolicy="no-referrer" class="editorFrame" />
      <!-- 选区浮动条：上下文操作，保留浮动（仅选中时出现） -->
      <div v-if="studioSelectedIds.length || studioRange || studioRegion" class="studioSelectionBar" role="group" :aria-label="translate('选区操作')">
        <span class="studioSelectionInfo">
          <template v-if="studioRegion">{{ translate('已框选画面') }} · {{ studioRegion.time.toFixed(2) }}s</template>
          <template v-else-if="studioRange">{{ translate('选中时间范围') }} {{ studioRange.start.toFixed(2) }}–{{ studioRange.end.toFixed(2) }}s</template>
          <template v-else>{{ translate('已选') }} {{ studioSelectedIds.length }} {{ translate('个片段') }}</template>
        </span>
        <button type="button" :disabled="capturingRegion" @click="referStudioSelection()">{{ translate('将选区加入 Agent 草稿') }}</button>
        <button v-if="studioRegion" type="button" @click="referStudioSelection(false)">{{ translate('仅选区信息') }}</button>
        <button v-if="studioRange" type="button" :disabled="openFilmLoading" @click="renderStudioRange">{{ translate('渲染选区并发送到画布') }}</button>
        <button v-if="studioRegion" type="button" @click="cancelStudioRegion">{{ translate('取消框选') }}</button>
      </div>
    </section>
    <templateDialog v-if="marketTemplate" v-model="marketTemplateVisible" :directory="directory" :assets="assets" :busy="busy"
      :initialTemplate="marketTemplate" :initialTheme="marketTheme" :importFiles="timeline.importFiles" :saveVideo="timeline.appendCanvasVideo" @closed="marketTemplate = undefined" />
    <exportDialog v-model="exportVisible" :directory="directory" :project="project" :duration="duration" />
  </section>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, onScopeDispose, reactive, ref, shallowRef, watch } from "vue";
import { ElButton, ElInput, ElMessage, ElMessageBox, ElOption, ElPopover, ElSelect, ElTooltip } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { resolvedThemeMode } from "@/lib/appearance";
import { isBrowserAudioAsrSupported, transcribeBrowserAudio } from "@lumo/asr";
import http from "@/lib/http";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { exportTimeline } from "./timelineExport";
import templateDialog from "./components/templateDialog.vue";
import { caseThemes, templateCatalog, type CaseThemeId, type TemplateStructure } from "@lumo/server/templateCatalog";
import {
  IconArrowBackUp,
  IconDots,
  IconArrowsHorizontal,
  IconArrowForwardUp,
  IconChevronLeft,
  IconDownload,
  IconEraser,
  IconGauge,
  IconMagnet,
  IconMusic,
  IconMaximize,
  IconPlayerPause,
  IconPlayerPlay,
  IconMicrophone,
  IconPalette,
  IconPlayerSkipForward,
  IconPointer,
  IconRefresh,
  IconScissors,
  IconSubtitles,
  IconTrash,
  IconHome,
  IconX,
  IconMovie,
  IconLibraryPhoto,
  IconLayoutGrid,
  IconDeviceDesktop,
  IconAdjustments,
  IconBook,
  IconHistory,
} from "@tabler/icons-vue";
import { useRoute, useRouter } from "vue-router";
import { styleGroups } from "./videoStyles";
import { useWorkspaceStore } from "@/stores/workspace";
import { modelChoices } from "@/stores/settings";
import { getDefaultModelKey } from "@/components/settings/panels/model/defaultModels";
import { useTimeline } from "./useTimeline";
import { formatTime, pixelsPerSecond, timelineAssetMime, trackGutter } from "./timelineModel";
import { buildStyleConstraint } from "./stylePrompt";
import assetLibrary from "./components/assetLibrary.vue";
import frameAnnotation from "./components/frameAnnotation.vue";
import previewPlayer, { type PreviewAudioClip, type PreviewClip } from "./components/previewPlayer.vue";
import trackRow from "./components/trackRow.vue";
import timelineRuler from "./components/timelineRuler.vue";
import propertyPanel from "./components/propertyPanel.vue";
import exportDialog from "./components/exportDialog.vue";
import materialLibrary from "./components/materialLibrary.vue";
import transcriptPanel from "./components/transcriptPanel.vue";
import historyPanel from "./components/historyPanel.vue";
import { type SilenceEditMode } from "./timelineSilence";
import type { AssetItem, FilmImportDraft, ProjectStyle, TimelineClip, TrackType } from "./timelineTypes";
import {
  applyDeskPreset as applyDeskPresetLayout, deskDefaults, deskLimits, deskPanels, deskPresets,
  normalizeDeskState, type DeskPanel, type DeskPreset, type DeskState,
} from "./editingDesk";

import {
  cancelPendingStudioRequests, requestStudioBridge, studioBridgeAvailable, studioHost,
  type OpenFilmMessage, type StudioAction, type StudioClip, type StudioClipEdit, type StudioClipField,
  type StudioClipTransfer, type StudioClipValue, type StudioHostRequest, type StudioRegion,
  type StudioTimeRange, type StudioVideo,
} from "@/pages/workspace/openFilmBridge";

const props = defineProps<{ directory: string; openFilmAvailable?: boolean; canvasKey?: string; hostOnly?: boolean }>();
const emit = defineEmits<{ sendToCanvas: [video?: StudioVideo, directory?: string, canvasKey?: string] }>();

const workspaceStore = useWorkspaceStore();
const router = useRouter();
const openFilmAvailable = computed(() => props.openFilmAvailable === true && studioBridgeAvailable());
const openFilmLoading = ref(false);
const preparingLegacyImport = ref(false);
let legacyImportAttempt: symbol | undefined;
const openFilmUrl = ref("");
// Studio（OpenFilm）支持 ?theme=light|dark|system（构建期给它的 index.html 打的补丁）：
// 打开时把 Lumo 当前主题带进去，避免「外壳浅色、编辑器深色」的割裂。
function withStudioTheme(url: string) {
  try {
    const next = new URL(url);
    next.searchParams.set("theme", resolvedThemeMode());
    return next.toString();
  } catch {
    return url;
  }
}
const studioFrameRevision = ref(0);
const studioEditorReady = ref(false);
const studioEditorSlow = ref(false);
let studioEditorTimer: ReturnType<typeof setTimeout> | undefined;
const studioClips = ref<StudioClip[]>([]);
const studioClipId = ref("");
const studioFrame = ref<HTMLIFrameElement>();
const studioSelectedIds = ref<string[]>([]);
type StudioClipTiming = { id: string; start: number; end: number; sourceIn: number; speed: number; disabled?: boolean };
const studioClipTimings = ref<StudioClipTiming[]>([]);
const studioSelectedId = computed(() => studioSelectedIds.value.length === 1 ? studioSelectedIds.value[0] ?? "" : "");
const studioRange = ref<StudioTimeRange>();
const studioRegion = ref<StudioRegion>();
const capturingRegion = ref(false);
function readStudioClipIds(ids: unknown) {
  return Array.isArray(ids) ? ids.slice(0, 32).filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 128) : [];
}
function receiveStudioSelection(event: MessageEvent) {
  if (!openFilmUrl.value || !studioFrame.value || event.source !== studioFrame.value.contentWindow) return;
  const url = new URL(openFilmUrl.value);
  const selection = event.data;
  if (event.origin !== url.origin || typeof selection?.projectId !== "string"
    || `/projects/${encodeURIComponent(selection.projectId)}` !== url.searchParams.get("to")) return;
  if (selection.type === "lumoStudioRegion") {
    const { time, box, stage } = selection;
    if (!box || !stage || ![time, box.x, box.y, box.w, box.h, stage.w, stage.h].every(Number.isFinite)
      || time < 0 || box.x < 0 || box.y < 0 || box.w <= 0 || box.h <= 0 || stage.w <= 0 || stage.h <= 0
      || box.x + box.w > stage.w + 1 || box.y + box.h > stage.h + 1) return;
    cancelStudioRegion();
    studioRegion.value = { time, box: { x: box.x, y: box.y, w: box.w, h: box.h }, stage: { w: stage.w, h: stage.h },
      clipIds: readStudioClipIds(selection.clipIds) };
    return;
  }
  if (selection.type !== "lumoStudioSelection") return;
  studioEditorReady.value = true;
  clearTimeout(studioEditorTimer);
  const previousId = studioSelectedId.value;
  studioSelectedIds.value = readStudioClipIds(selection.clipIds);
  const timings: unknown = selection.clips;
  studioClipTimings.value = Array.isArray(timings) ? timings.slice(0, 32).flatMap(clip => {
    if (!clip || !studioSelectedIds.value.includes(clip.id)) return [];
    const { id, start, end, sourceIn, speed } = clip;
    if (![start, end, sourceIn, speed].every(Number.isFinite) || start < 0 || end <= start || sourceIn < 0 || speed <= 0) return [];
    return [{ id, start, end, sourceIn, speed, ...(typeof clip.disabled === "boolean" ? { disabled: clip.disabled } : {}) }];
  }) : [];
  const selectedId = studioSelectedId.value;
  if (selectedId !== previousId) studioClipId.value = studioClips.value.some(clip => clip.id === selectedId) ? selectedId : "";
  const range = selection.range;
  studioRange.value = range && Number.isFinite(range.start) && Number.isFinite(range.end) && range.start >= 0 && range.end > range.start
    ? { start: range.start, end: range.end } : undefined;
}
const studioEditSelection = ref<{ projectId: string; clipIds: string[] }>();
const studioClipUndo = ref<(StudioClipEdit & { projectId: string })>();
function studioEditAvailable() {
  return Boolean(studioEditSelection.value?.clipIds.length);
}
function awaitStudioResponse(request: Omit<StudioHostRequest, "directory" | "requestId">, timeout: number) {
  if (!openFilmAvailable.value || workspaceStore.project?.directory !== props.directory) throw new Error("剪辑项目已切换");
  const directory = props.directory;
  return requestStudioBridge({
    directory, request, timeout,
    isCurrent: current => workspaceStore.project?.directory === current && props.directory === current,
  });
}
async function sendStudioClipEdit(projectId: string, clipId: string, field: StudioClipField, value: StudioClipValue, expectedValue?: StudioClipValue): Promise<StudioClipEdit> {
  const response = await awaitStudioResponse({ action: "setClipProperty", projectId, clipId, field, value, expectedValue }, 50_000);
  if (!response.clipEdit) throw new Error(response.error ?? "剪辑片段修改失败");
  const editorRoute = openFilmUrl.value && new URL(openFilmUrl.value).searchParams.get("to");
  if (editorRoute === `/projects/${encodeURIComponent(projectId)}`) studioFrameRevision.value++;
  return response.clipEdit;
}
async function setStudioClipProperty(field: StudioClipField, args: Record<string, unknown>, signal?: AbortSignal) {
  const selection = studioEditSelection.value;
  const { projectId, clipId } = args;
  if (!selection || projectId !== selection.projectId || typeof clipId !== "string" || !selection.clipIds.includes(clipId)) throw new Error("请先引用要修改的剪辑片段");
  let value: StudioClipValue;
  let label: string;
  let title: string;
  if (field === "disabled") {
    if (typeof args.disabled !== "boolean") throw new Error("剪辑片段停用状态无效");
    value = args.disabled;
    label = value ? translate("停用片段") : translate("恢复片段");
    title = translate("确认修改剪辑片段状态");
  } else if (field === "time") {
    const { start, end } = args;
    if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new Error("剪辑裁切范围无效");
    value = [start, end];
    label = `${start}–${end} s`;
    title = translate("确认裁切剪辑视频片段（源素材时间）");
  } else {
    const scalar = args[field];
    if (typeof scalar !== "number" || !Number.isFinite(scalar) || (field === "volume" ? scalar < 0 || scalar > 2 : scalar < 0.1 || scalar > 16)) throw new Error("剪辑片段参数无效");
    value = scalar;
    label = field === "volume" ? `${Math.round(value * 100)}%` : `${value}×`;
    title = field === "volume" ? translate("确认修改剪辑片段音量") : translate("确认修改剪辑片段倍速");
  }
  signal?.throwIfAborted();
  await ElMessageBox.confirm(`${clipId} · ${label}`, title);
  signal?.throwIfAborted();
  if (selection !== studioEditSelection.value) throw new Error("剪辑选区已切换");
  const result = await sendStudioClipEdit(selection.projectId, clipId, field, value);
  if (workspaceStore.project?.directory === props.directory) studioClipUndo.value = { ...result, projectId: selection.projectId };
  return result;
}
async function undoStudioClipEdit() {
  const edit = studioClipUndo.value;
  if (!edit) return;
  try {
    await sendStudioClipEdit(edit.projectId, edit.clipId, edit.field, edit.previousValue, edit.value);
    if (studioClipUndo.value === edit) studioClipUndo.value = undefined;
  } catch (error) { ElMessage.error(error instanceof Error ? error.message : translate("撤销剪辑片段修改失败")); }
}
const previewRef = ref<InstanceType<typeof previewPlayer>>();
const transcriptRef = ref<InstanceType<typeof transcriptPanel>>();
const studioSnapshot = shallowRef<{ frame: HTMLCanvasElement; text: string; projectId: string; clipIds: string[] }>();
let regionCaptureAttempt = 0;
function cancelStudioRegion() {
  regionCaptureAttempt++;
  capturingRegion.value = false;
  studioSnapshot.value = undefined;
  studioRegion.value = undefined;
}
function saveStudioAnnotation(file: File) {
  const selection = studioSnapshot.value;
  if (!selection) return;
  studioEditSelection.value = { projectId: selection.projectId, clipIds: selection.clipIds };
  appendDraft(selection.text, [file]);
  cancelStudioRegion();
}

watch([openFilmUrl, studioFrameRevision], ([url]) => {
  clearTimeout(studioEditorTimer);
  studioEditorReady.value = false;
  studioEditorSlow.value = false;
  if (url) studioEditorTimer = setTimeout(() => { studioEditorSlow.value = true; }, 15_000);
  cancelStudioRegion();
  studioClips.value = [];
  studioClipId.value = "";
  studioSelectedIds.value = [];
  studioClipTimings.value = [];
  studioRange.value = undefined;
  studioRegion.value = undefined;
  // 片段列表属于当前弹层，已发出的画布回传可在关闭后继续完成。
  if (openFilmRequest?.action === "listVideos") {
    openFilmRequest = undefined;
    clearTimeout(openFilmTimer);
    openFilmLoading.value = false;
  }
}, { flush: "sync" });
async function referStudioSelection(withImage = true) {
  const studioUrl = openFilmUrl.value;
  if (!studioUrl || (withImage && capturingRegion.value) || workspaceStore.project?.directory !== props.directory) return;
  const projectPath = new URL(openFilmUrl.value).searchParams.get("to");
  if (!projectPath?.startsWith("/projects/")) return;
  const clips = studioRegion.value?.clipIds ?? studioSelectedIds.value;
  const range = studioRange.value;
  const region = studioRegion.value;
  if (!clips.length && !range && !region) return;
  const context = {
    projectId: decodeURIComponent(projectPath.slice("/projects/".length)),
    clipIds: clips,
    clipTimings: studioClipTimings.value.filter(clip => clips.includes(clip.id)),
    ...(range ? { range } : {}),
    ...(region ? { region } : {}),
  };
  const attempt = ++regionCaptureAttempt;
  const text = `${translate("剪辑选区")}\n${JSON.stringify(context)}`;

  if (region && withImage) {
    capturingRegion.value = true;
    try {
      const response = await awaitStudioResponse({ action: "captureRegion", projectId: context.projectId, region }, 75_000);
      if (!response.regionPng) throw new Error(response.error ?? translate("剪辑截图失败"));
      const bytes = Uint8Array.from(atob(response.regionPng), character => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      try {
        if (attempt !== regionCaptureAttempt || workspaceStore.project?.directory !== props.directory) return;
        const frame = document.createElement("canvas");
        frame.width = bitmap.width;
        frame.height = bitmap.height;
        const ctx = frame.getContext("2d");
        if (!ctx) throw new Error();
        ctx.drawImage(bitmap, 0, 0);
        studioSnapshot.value = { frame, text, projectId: context.projectId, clipIds: [...clips] };
      } finally { bitmap.close(); }
      return;
    } catch {
      if (attempt === regionCaptureAttempt && openFilmUrl.value === studioUrl && workspaceStore.project?.directory === props.directory) {
        ElMessage.warning(translate("剪辑截图失败，已保留选区信息"));
      }
      return;
    } finally {
      if (attempt === regionCaptureAttempt) capturingRegion.value = false;
    }
  }
  if (attempt !== regionCaptureAttempt || openFilmUrl.value !== studioUrl || workspaceStore.project?.directory !== props.directory) return;
  capturingRegion.value = false;
  studioEditSelection.value = { projectId: context.projectId, clipIds: [...clips] };
  appendDraft(text);
}
function appendDraft(text: string, images: File[] = []) {
  if (!timelineActive.value || workspaceStore.project?.directory !== props.directory) return;
  const pending = workspaceStore.pendingAgentDraft;
  workspaceStore.pendingAgentDraft = pending?.directory === props.directory && pending.mode === "edit"
    ? { directory: props.directory, mode: "edit", text: `${pending.text}\n\n${text}`, images: [...(pending.images ?? []), ...images] }
    : { directory: props.directory, mode: "edit", text, images };
}
let openFilmTimer: ReturnType<typeof setTimeout> | undefined;
let openFilmRequest: { id: string; action: StudioAction; directory: string; draftId?: string; canvasKey?: string; initialOpen?: boolean; stayOnLegacyTimeline?: boolean } | undefined;
function resetStudioWorkspace() {
  legacyImportAttempt = undefined;
  preparingLegacyImport.value = false;
  openFilmRequest = undefined;
  clearTimeout(openFilmTimer);
  openFilmLoading.value = false;
  openFilmUrl.value = "";
  studioClips.value = [];
  studioClipId.value = "";
  studioSelectedIds.value = [];
  studioClipTimings.value = [];
  studioRange.value = undefined;
  studioRegion.value = undefined;
  studioEditSelection.value = undefined;
  studioClipUndo.value = undefined;
  cancelPendingStudioRequests();
}
watch(() => workspaceStore.project?.directory, resetStudioWorkspace, { flush: "sync" });
function receiveOpenFilm(event: Event) {
  const result = (event as CustomEvent<OpenFilmMessage>).detail;
  const request = openFilmRequest;
  if (!request || result?.requestId !== request.id) return;
  if (request.directory !== props.directory || request.directory !== workspaceStore.project?.directory) {
    resetStudioWorkspace();
    return;
  }
  openFilmRequest = undefined;
  clearTimeout(openFilmTimer);
  openFilmLoading.value = false;
  if (result.url) {
    if (request.draftId) void timeline.acknowledgeFilmImport(request.draftId).catch(error => {
      ElMessage.error(error instanceof Error ? error.message : translate("保存成片导入状态失败"));
    });
    // 返回旧版时间线后仍确认已完成的导入，但保留用户选中的视图。
    if (request.stayOnLegacyTimeline) return;
    // 同一工程写入后仍返回原地址，重载内嵌视图以读取已保存的时间线。
    if (openFilmUrl.value === result.url) studioFrameRevision.value++;
    openFilmUrl.value = withStudioTheme(result.url);
  } else if (result.clips) {
    studioClips.value = result.clips;
    const preferredId = studioClipId.value || studioSelectedId.value;
    studioClipId.value = result.clips.some(clip => clip.id === preferredId) ? preferredId : "";
    if (!result.clips.length) ElMessage.info(translate("剪辑时间线没有可发送的视频"));
  } else if (result.video) {
    emit("sendToCanvas", result.video, request.directory, request.canvasKey);
  } else ElMessage.error(result.error ?? translate("剪辑编辑器请求失败"));
}
function releaseInitialStudioOpen() {
  // 自动打开空剪辑器时，优先处理用户主动发送的素材。
  if (!openFilmRequest?.initialOpen) return;
  openFilmRequest = undefined;
  clearTimeout(openFilmTimer);
  openFilmLoading.value = false;
}
function openStudio(videoPath?: string) {
  if (videoPath) releaseInitialStudioOpen();
  if (!requestStudio("open", { videoPath })) return false;
  legacyTimelineSelected.value = false;
  return true;
}
async function sendProjectVideo(video: StudioVideo) {
  if (!openFilmAvailable.value) {
    await timeline.appendCanvasVideo(video);
    return { timeline: "embedded" as const };
  }
  releaseInitialStudioOpen();
  if (openFilmLoading.value) throw new Error(translate("剪辑工程正在处理，请稍后重试"));
  openFilmLoading.value = true;
  try {
    const result = await awaitStudioResponse({ action: "open", videoPath: video.path }, 150_000);
    if (!result.url) throw new Error(result.error || translate("发送到剪辑失败"));
    legacyTimelineSelected.value = false;
    if (openFilmUrl.value === result.url) studioFrameRevision.value++;
    openFilmUrl.value = withStudioTheme(result.url);
    return { timeline: "openFilm" as const };
  } finally {
    openFilmLoading.value = false;
  }
}
async function importStudioLegacy() {
  const directory = props.directory;
  if (legacyImportAttempt || !timeline.ready.value || busy.value || openFilmLoading.value || workspaceStore.project?.directory !== directory) return;
  const attempt = Symbol();
  legacyImportAttempt = attempt;
  preparingLegacyImport.value = true;
  const isCurrent = () => legacyImportAttempt === attempt && props.directory === directory && workspaceStore.project?.directory === directory;
  try {
    const confirmed = await ElMessageBox.confirm(translate("先保存当前旧时间线，再复制到空白剪辑工程。原工程仍可在旧剪辑器中打开。"), translate("复制旧时间线到剪辑编辑器")).then(() => true, () => false);
    if (!confirmed || !isCurrent() || busy.value || openFilmLoading.value) return;
    await timeline.flushSave();
    if (isCurrent() && !busy.value) requestStudio("importLegacy");
  } catch (error) {
    if (isCurrent()) ElMessage.error(error instanceof Error ? error.message : translate("保存旧时间线失败"));
  } finally {
    if (legacyImportAttempt === attempt) {
      legacyImportAttempt = undefined;
      preparingLegacyImport.value = false;
    }
  }
}
function renderStudioRange() {
  const range = studioRange.value;
  if (!openFilmUrl.value || !range) return;
  const route = new URL(openFilmUrl.value).searchParams.get("to");
  if (!route?.startsWith("/projects/")) return;
  requestStudio("renderRange", { projectId: decodeURIComponent(route.slice("/projects/".length)), range: { ...range } });
}
// ACT: 画布（知识讲解）工程与 OpenFilm 并行期间，工作台要能一键把画布成片按草稿送进 Studio。
// 适配层在服务端（/api/openFilm/draft），这里只负责探测有没有画布工程、把草稿交给 Studio 通道。
const canvasDraftAvailable = ref(false);
const canvasDraftSending = ref(false);

async function probeCanvasDraft() {
  const directory = props.directory;
  if (!directory || workspaceStore.project?.directory !== directory) { canvasDraftAvailable.value = false; return; }
  try {
    await http<unknown>({ method: "POST", url: "/api/openFilm/get", data: { directory } });
    canvasDraftAvailable.value = true;
  } catch {
    canvasDraftAvailable.value = false;
  }
}

// 没有 OpenFilm 桥接（包内缺运行时）时不要露出这个按钮，否则点了只会静默失败。
// 老工程没有画布工程，但有我们自己的时间线：同样可以生成草稿（视频编码结果 + 我方字幕走 timeline 源）。
const timelineHasClips = computed(() => tracks.value.some(track => track.clips.length > 0));
const canvasDraftReady = computed(() => (canvasDraftAvailable.value || timelineHasClips.value) && openFilmAvailable.value && !!props.directory);

async function sendCanvasDraft() {
  const directory = props.directory;
  if (!directory || canvasDraftSending.value || openFilmLoading.value) return;
  canvasDraftSending.value = true;
  try {
    // 先按画布工程取；没有画布工程（老剪辑工程）就改用时间线源，覆盖视频编码结果与我方字幕。
    let draft: FilmImportDraft & { summary?: { shots: number; audio: number; cues: number } };
    try {
      draft = await http({ method: "POST", url: "/api/openFilm/draft", data: { directory } });
    } catch (error) {
      if (!timelineHasClips.value) throw error;
      draft = await http({ method: "POST", url: "/api/openFilm/draft", data: { directory, source: "timeline" } });
    }
    ElMessage.success(translate(`已生成草稿：${draft.summary?.shots ?? draft.video.length} 段画面、${draft.summary?.audio ?? draft.audio.length} 段配音、${draft.summary?.cues ?? draft.subtitles.length} 条字幕`));
    requestStudio("importDraft", { draft });
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("画布草稿生成失败"));
  } finally {
    canvasDraftSending.value = false;
  }
}

function requestStudio(action: StudioAction, options: { videoPath?: string; clipTiming?: StudioClipTransfer; clipId?: string; draft?: FilmImportDraft; overlayAt?: number; projectId?: string; range?: StudioTimeRange } = {}) {
  const directory = props.directory;
  if (!openFilmAvailable.value || openFilmLoading.value || !directory || workspaceStore.project?.directory !== directory) return false;
  if (action === "listVideos" || action === "copyVideo" || action === "renderVideo") {
    const route = openFilmUrl.value && new URL(openFilmUrl.value).searchParams.get("to");
    if (!route?.startsWith("/projects/")) return;
    options.projectId = decodeURIComponent(route.slice("/projects/".length));
  }
  const returnsVideo = action === "copyVideo" || action === "renderVideo" || action === "renderRange";
  const canvasKey = returnsVideo ? props.canvasKey : undefined;
  if (returnsVideo && !canvasKey) {
    ElMessage.error(translate("画布尚未就绪"));
    return;
  }
  const requestId = crypto.randomUUID();
  openFilmRequest = { id: requestId, action, directory, draftId: options.draft?.id, canvasKey, initialOpen: action === "open" && !options.videoPath && !openFilmUrl.value };
  openFilmLoading.value = true;
  openFilmTimer = setTimeout(() => {
    openFilmRequest = undefined;
    openFilmLoading.value = false;
    ElMessage.error(translate("剪辑编辑器请求超时"));
  }, options.draft || action === "importLegacy" ? 450_000 : (action === "renderVideo" || action === "renderRange") ? 210_000 : options.videoPath ? 150_000 : 50_000);
  try {
    studioHost().lumoRequestOpenFilm?.({ directory, requestId, action, ...options });
    return true;
  } catch (error) {
    if (openFilmRequest?.id !== requestId) return false;
    openFilmRequest = undefined;
    clearTimeout(openFilmTimer);
    openFilmLoading.value = false;
    ElMessage.error(error instanceof Error ? error.message : translate("剪辑编辑器请求失败"));
    return false;
  }
}
onMounted(() => {
  window.addEventListener("lumo:open-film-studio", receiveOpenFilm);
  window.addEventListener("message", receiveStudioSelection);
});
onScopeDispose(() => {
  clearTimeout(studioEditorTimer);
  resetStudioWorkspace();
  window.removeEventListener("lumo:open-film-studio", receiveOpenFilm);
  window.removeEventListener("message", receiveStudioSelection);
});
const timeline = useTimeline(props.directory);
const route = useRoute();
const marketTemplate = ref<TemplateStructure["id"]>();
const marketTemplateVisible = ref(false);
const marketTheme = ref<CaseThemeId>();
watch([() => route.query.template, timeline.ready], ([template, ready]) => {
  if (!ready || route.path !== "/workspace" || workspaceStore.project?.directory !== props.directory) return;
  const item = templateCatalog.find(item => item.id === template);
  if (!item) return;
  marketTemplate.value = item.id;
  marketTheme.value = caseThemes.find(theme => theme.id === route.query.theme)?.id;
  marketTemplateVisible.value = true;
  const { template: _template, theme: _theme, ...query } = route.query;
  void router.replace({ query });
}, { immediate: true });
const studioDraft = computed(() => timeline.project.value.pendingFilmImports?.[0]);
const {
  project,
  tracks,
  assets,
  duration,
  selectedClip,
  selection,
  playhead,
  snapEnabled,
  playing,
  busy,
  canUndo,
  canRedo,
} = timeline;

const studioSilenceOutput = computed(() => {
  const clip = selectedClip.value;
  if (!clip || (clip.kind !== "video" && clip.kind !== "audio")) return "";
  // 已保存的口播成品使用固定文件名格式，兼容此前写入的时间线。
  const output = /^assets\/timeline\/(?:tighten|speedUp)-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.(mp4|mp3)$/i.exec(clip.source);
  return output?.[1]?.toLowerCase() === (clip.kind === "video" ? "mp4" : "mp3") ? clip.source : "";
});

function sendStudioEffect() {
  const clip = selectedClip.value;
  if (clip?.kind !== "effect") return;
  const { source, timelineStart, inPoint, outPoint, speed } = clip;
  requestStudio("open", { videoPath: source, overlayAt: timelineStart, clipTiming: { inPoint, outPoint, speed, volume: 0 } });
}

function sendStudioSilence() {
  const clip = selectedClip.value;
  const track = tracks.value.find(item => item.id === selection.value?.trackId);
  if (!clip || !track || !studioSilenceOutput.value) return;
  const { inPoint, outPoint, speed } = clip;
  const clipTiming: StudioClipTransfer = { inPoint, outPoint, speed, volume: track.muted ? 0 : clip.volume };
  if (clip.kind === "audio") {
    clipTiming.fadeIn = clip.fadeIn;
    clipTiming.fadeOut = clip.fadeOut;
  }
  requestStudio("open", { videoPath: studioSilenceOutput.value, clipTiming });
}

// 剪辑台布局：预设只在七个面板间重排，随项目保存到 editingDesk.json。
const deskFile = "editingDesk.json";
const desk = ref<DeskState>({ ...deskDefaults, panels: { ...deskDefaults.panels } });
const tallTimeline = computed(() => desk.value.preset === "finecut" || desk.value.preset === "nle");
const previewSourceLabel = computed(() => libraryPreview.value?.name ?? (() => {
  const clip = selectedClip.value;
  if (!clip) return project.value.name;
  return clip.text || clip.source.split(/[\\/]/).at(-1) || project.value.name;
})());
let deskSaveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleDeskSave() {
  clearTimeout(deskSaveTimer);
  deskSaveTimer = setTimeout(() => {
    void useWorkspaceFiles(props.directory).writeJson(deskFile, desk.value).catch(() => console.warn("剪辑台布局保存失败"));
  }, 300);
}
async function loadDeskLayout() {
  try {
    desk.value = normalizeDeskState(await useWorkspaceFiles(props.directory).readJson(deskFile));
  } catch {
    // 首次打开或文件损坏时使用默认布局。
  }
}
function applyDeskPreset(preset: string) {
  desk.value = applyDeskPresetLayout(desk.value, preset as DeskPreset);
  scheduleDeskSave();
}
const panelMenuOpen = ref(false);
// 面板菜单图标，与 ChatCut 的面板列表保持同一套线性图标语义。
const panelIcons = {
  media: IconLibraryPhoto,
  library: IconLayoutGrid,
  preview: IconDeviceDesktop,
  timeline: IconMovie,
  inspector: IconAdjustments,
  transcript: IconBook,
  history: IconHistory,
};
function toggleDeskPanel(id: string) {
  const panel = deskPanels.find(item => item.id === id);
  if (!panel || panel.phase) return;
  desk.value = { ...desk.value, panels: { ...desk.value.panels, [panel.id]: !desk.value.panels[panel.id] } };
  scheduleDeskSave();
}
function startDeskResize(side: "left" | "right", event: PointerEvent) {
  event.preventDefault();
  const startX = event.clientX;
  const start = side === "left" ? desk.value.leftWidth : desk.value.rightWidth;
  const [min, max] = side === "left" ? [deskLimits.leftMin, deskLimits.leftMax] : [deskLimits.rightMin, deskLimits.rightMax];
  const move = (moveEvent: PointerEvent) => {
    const delta = side === "left" ? moveEvent.clientX - startX : startX - moveEvent.clientX;
    const next = Math.min(max, Math.max(min, Math.round(start + delta)));
    desk.value = side === "left" ? { ...desk.value, leftWidth: next } : { ...desk.value, rightWidth: next };
  };
  const finish = () => {
    window.removeEventListener("pointermove", move);
    scheduleDeskSave();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", finish, { once: true });
}
watch(() => props.directory, () => { void loadDeskLayout(); void probeCanvasDraft(); });
void probeCanvasDraft();
const exportVisible = ref(false);
const timelineScrollRef = ref<HTMLElement>();
const timelineInnerRef = ref<HTMLElement>();

// 时间线缩放：像素每秒在 16–160 之间，适配视图按可视宽度换算。
const minPps = 16, maxPps = 160;
const pps = ref(pixelsPerSecond);
const contentWidth = computed(() => Math.max(600, duration.value * pps.value + 200));
const playheadLeft = computed(() => trackGutter + playhead.value * pps.value);
function zoomTimeline(direction: number) {
  pps.value = Math.min(maxPps, Math.max(minPps, Math.round(pps.value * (direction > 0 ? 1.25 : 0.8))));
}
// 导入长素材后默认 48px/s 会把时间线拉得很长；这时自动适配视图一次，之后保持用户手动缩放。
watch(() => project.value.tracks.reduce((sum, track) => sum + track.clips.length, 0), async () => {
  await nextTick();
  const width = timelineScrollRef.value?.clientWidth ?? 0;
  if (width && duration.value * pps.value > width * 1.2) fitTimeline();
});

function fitTimeline() {
  const width = timelineScrollRef.value?.clientWidth ?? 0;
  if (!width || duration.value <= 0) return;
  pps.value = Math.min(maxPps, Math.max(minPps, Math.round((width - trackGutter - 24) / duration.value)));
}
const canSilenceEdit = computed(() => !!selectedClip.value && (selectedClip.value.kind === "video" || selectedClip.value.kind === "audio"));

// 逐层取当前播放头命中的视频片段：数组顺序即叠放顺序，末尾在最上层。
const previewLayers = computed<PreviewClip[]>(() => project.value.tracks
  .filter(track => track.type === "video" && !track.hidden)
  .flatMap(track => {
    const layers: PreviewClip[] = [];
    const toLayer = (clip: TimelineClip, opacity?: number): PreviewClip => ({
      id: clip.id, source: clip.source, inPoint: clip.inPoint, outPoint: clip.outPoint,
      timelineStart: clip.timelineStart, speed: clip.speed,
      muted: track.muted || clip.detachedAudio === true, volume: clip.volume, opacity, transform: clip.transform,
    });
    const current = track.clips.find(item => item.kind === "video"
      && playhead.value >= item.timelineStart && playhead.value < item.timelineStart + item.timelineDuration);
    if (current) layers.push(toLayer(current));
    // 转场窗口内把下一段提前叠上来，按进度给不透明度。
    for (const clip of track.clips) {
      const transition = clip.transitionIn;
      if (!transition || clip.kind !== "video") continue;
      const from = clip.timelineStart - transition.duration;
      if (playhead.value < from || playhead.value >= clip.timelineStart) continue;
      layers.push(toLayer(clip, Math.max(0, Math.min(1, (playhead.value - from) / transition.duration))));
    }
    return layers;
  }));
const previewClip = computed<PreviewClip | null>(() => previewLayers.value.at(-1) ?? null);
const previewUnderlays = computed(() => previewLayers.value.slice(0, -1));
const previewAudioClips = computed<PreviewAudioClip[]>(() => tracks.value
  .filter(track => track.type === "audio" && !track.hidden && !track.muted)
  .flatMap(track => track.clips.filter(clip => clip.kind === "audio" && clip.source).map(clip => ({
    id: clip.id, source: clip.source, inPoint: clip.inPoint, outPoint: clip.outPoint,
    timelineStart: clip.timelineStart, timelineEnd: clip.timelineStart + clip.timelineDuration,
    speed: clip.speed, volume: clip.volume,
  }))));

const previewEffects = computed(() => tracks.value.filter(track => track.type === "effect" && !track.hidden)
  .flatMap(track => track.clips).filter(clip => playhead.value >= clip.timelineStart && playhead.value < clip.timelineStart + clip.timelineDuration));
// 素材库选中项在预览栏显示；套用后再写回时间线或项目风格。
type LibraryPreview = { kind: "effect" | "style"; id: string; name: string; summary: string; seconds?: number; renderable?: boolean };
const libraryPreview = ref<LibraryPreview>();
const libraryKicker = ref("栏目");
const libraryName = ref("标题文案");
function previewLibraryItem(item: LibraryPreview) {
  libraryPreview.value = item;
  if (item.kind === "effect") libraryName.value = item.name;
}
function applyPreviewedItem() {
  const item = libraryPreview.value;
  if (!item) return;
  if (item.kind === "style") {
    const style = styleGroups.flatMap(group => group.styles.map(entry => ({ ...entry, group: group.name })))
      .find(entry => entry.slug === item.id) as ProjectStyle | undefined;
    if (style) onApplyStyle(style);
    libraryPreview.value = undefined;
    return;
  }
  void applyLibraryEffect({ effectId: item.id, kicker: libraryKicker.value.trim(), name: libraryName.value.trim() });
}

type EffectOption = { id: string; name: string; category: string; summary: string; seconds: number };
const effects = ref<EffectOption[]>([]);


async function loadEffects() {
  try {
    const list = await http<EffectOption[]>({ method: "GET", url: "/api/effect/render" });
    effects.value = list;
  } catch { /* 目录读不到时保留默认两项，添加仍可用 */ }
}

async function applyLibraryEffect(payload: { effectId: string; kicker: string; name: string }) {
  try { await timeline.addLowerThird(payload.effectId, payload.kicker, payload.name); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : translate("动效生成失败")); }
}

function onStudioCommand(command: string) {
  switch (command) {
    case "open": openStudio(); break;
    case "draft": requestStudio("importDraft", { draft: studioDraft.value }); break;
    case "silence": sendStudioSilence(); break;
    case "effect": sendStudioEffect(); break;
    case "undo": void undoStudioClipEdit(); break;
    case "legacy": void importStudioLegacy(); break;
  }
}

function onImportFiles(files: File[]) {
  void timeline.importFiles(files).catch(error => ElMessage.error(error instanceof Error ? error.message : translate("导入失败")));
}

function onAddAsset(asset: AssetItem) {
  timeline.addClip(asset, asset.kind === "audio" ? "audio" : "video");
}

// ACT: 字幕和文字的修改要立即落盘，避免重开时间线后丢失逐条编辑。
const timelineHistory = computed(() => timeline.history.value.map(step => ({ id: step.id, label: step.label, at: step.at })));
async function jumpHistory(stepId: string) {
  timeline.jumpToHistory(stepId);
  await timeline.flushSave().catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}
async function clearHistory() {
  timeline.clearHistory();
  await timeline.flushSave().catch(() => {});
}

// 录制旁白：边播边录，停止后把录音作为音频片段放到开始录制的位置。
const recording = ref(false);
let recorder: MediaRecorder | undefined;
let recordStream: MediaStream | undefined;
let recordStart = 0;
async function toggleVoiceRecord() {
  if (recording.value) { recorder?.stop(); return; }
  try {
    recordStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    ElMessage.error(translate("无法访问麦克风，请检查系统权限"));
    return;
  }
  const chunks: Blob[] = [];
  recorder = new MediaRecorder(recordStream);
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = async () => {
    recording.value = false;
    recordStream?.getTracks().forEach(track => track.stop());
    recordStream = undefined;
    setPlaying(false);
    if (!chunks.length) return;
    try {
      const blob = new Blob(chunks, { type: "audio/webm" });
      const file = new File([blob], `旁白-${Date.now()}.webm`, { type: "audio/webm" });
      const [asset] = await timeline.importFiles([file]);
      if (asset) {
        timeline.addClip(asset, "audio", recordStart);
        await timeline.flushSave();
        ElMessage.success(translate("旁白已放入音频轨"));
      }
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : translate("旁白保存失败"));
    }
  };
  recordStart = playhead.value;
  recording.value = true;
  setPlaying(true);
  recorder.start();
}

// CC：字幕轨显示开关，直接复用轨道可见性，预览与导出一起生效。
const subtitleTrack = computed(() => project.value.tracks.find(track => track.type === "subtitle"));
const subtitleVisible = computed(() => project.value.tracks.some(track => track.type === "subtitle" && !track.hidden));
const previewSubtitles = computed(() => project.value.tracks
  .filter(track => track.type === "subtitle" && !track.hidden)
  .flatMap(track => track.clips.filter(clip => clip.kind === "text" && clip.text.trim()
    && clip.timelineStart <= playhead.value && playhead.value < clip.timelineStart + clip.timelineDuration)));
function toggleSubtitles() {
  void timeline.setSubtitleTracksHidden(subtitleVisible.value)
    .catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}

// 画幅预设与帧率：改工程设置，预览、导出、时码一起跟随。
const ratioOptions = [
  { label: "16:9", width: 1920, height: 1080 },
  { label: "9:16", width: 1080, height: 1920 },
  { label: "1:1", width: 1080, height: 1080 },
  { label: "4:5", width: 1080, height: 1350 },
  { label: "4:3", width: 1440, height: 1080 },
];
const fpsOptions = [24, 25, 30, 50, 60];
const ratioLabel = computed(() => ratioOptions.find(item => item.width === project.value.width && item.height === project.value.height)?.label
  ?? `${project.value.width}×${project.value.height}`);
function onRatio(width: number, height: number) {
  void timeline.setCanvasSize(width, height).catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}
function onFps(fps: number) {
  void timeline.setFps(fps).catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}

// 同一轨道上紧贴在本片段左侧的片段，用于判断能否设置转场。
const hasPrecedingClip = computed(() => {
  const clip = selectedClip.value;
  if (!clip) return false;
  const track = project.value.tracks.find(item => item.clips.some(item => item.id === clip.id));
  if (!track) return false;
  return track.clips.some(item => item.id !== clip.id && Math.abs(item.timelineStart + item.timelineDuration - clip.timelineStart) < 0.02);
});
function onUpdateTransform(transform: { x: number; y: number; scale: number }) {
  if (!selectedClip.value) return;
  timeline.setTransform(selectedClip.value.id, transform);
  void timeline.flushSave().catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}
function onUpdateTransition(duration: number) {
  if (!selectedClip.value) return;
  timeline.setTransition(selectedClip.value.id, duration);
  void timeline.flushSave().catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}

// 只有带声音、尚未分离的视频片段可以分离音频。
const canDetachAudio = computed(() => !!selectedClip.value && selectedClip.value.kind === "video" && !selectedClip.value.detachedAudio);
function onDetachAudio() {
  const clip = selectedClip.value;
  if (!clip || !canDetachAudio.value) return;
  timeline.detachAudio(clip.id);
  void timeline.flushSave().catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
  ElMessage.success(translate("已分离音频，之后移动与修剪会联动"));
}

// 停顿：沿用时间线既有的剪沉默能力，压缩到所选时长。
async function onApplyPause(seconds: number) {
  try { await timeline.silenceEdit("tighten", undefined, undefined, undefined, seconds); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : translate("停顿处理失败")); }
}

function onTranscriptText(clipId: string, text: string) {
  timeline.setText(clipId, text);
  void timeline.flushSave().catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}

function onUpdateText(text: string) {
  if (!selectedClip.value) return;
  timeline.setText(selectedClip.value.id, text);
  void timeline.flushSave().catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}

function onApplyStyle(style: ProjectStyle) {
  timeline.setStyle(style);
  void timeline.flushSave();
}

// 按已套用风格走 Agent 重新生成：把风格约束拼进 prompt，走 pendingAgentMessage 推给已打开的 Agent。
function regenerateWithStyle() {
  const style = project.value.style;
  if (!style) return;
  const model = getDefaultModelKey("text", modelChoices.value);
  workspaceStore.pendingAgentMessage = {
    directory: props.directory,
    prompt: `请按以下风格约束重新生成：\n\n${buildStyleConstraint(style)}`,
    model,
    reasoningEffort: "",
  };
}


function setPlayhead(value: number) {
  playhead.value = value;
}

function setPlaying(value: boolean) {
  playing.value = value;
}

function seek(time: number) {
  playhead.value = Math.max(0, Math.min(duration.value, time));
  playing.value = false;
  timeline.clearSelection();
}

function onDrop(event: DragEvent) {
  const rect = timelineInnerRef.value?.getBoundingClientRect();
  if (!rect) return;
  const time = Math.max(0, (event.clientX - rect.left - trackGutter) / pixelsPerSecond);
  const id = event.dataTransfer?.getData(timelineAssetMime);
  const asset = id ? assets.value.find(item => item.id === id) : undefined;
  if (asset) timeline.addClip(asset, asset.kind === "audio" ? "audio" : "video", time);
}

function editText(clipId: string) {
  timeline.select("", clipId);
  desk.value = { ...desk.value, panels: { ...desk.value.panels, inspector: true } };
}

function onMoveClip(clipId: string, timelineStart: number) {
  timeline.moveClipTo(clipId, timelineStart);
}

function onUpdateFade(fadeIn: number, fadeOut: number) {
  const clip = selectedClip.value;
  if (clip) timeline.setFade(clip.id, fadeIn, fadeOut);
}

function onUpdateRange(inPoint: number, outPoint: number) {
  const clip = selectedClip.value;
  if (clip) timeline.setClipRange(clip.id, inPoint, outPoint);
}

function onGenerateSubtitles() {
  const clip = selectedClip.value;
  if (!clip) return;
  void timeline.generateSubtitles(clip.id).catch(error => ElMessage.error(error instanceof Error ? error.message : translate("识别字幕失败")));
}

// ACT: 变速/调色/配音原来只把右栏打开，但右栏可能停在历史等其他页签，看起来像没反应；
// 这里同时切到「检查器」，没选片段时直接告诉用户要先选。
function openInspector() {
  desk.value = { ...desk.value, panels: { ...desk.value.panels, inspector: true }, rightTab: "inspector" };
  if (!selectedClip.value) ElMessage.info(translate("先在时间线上选中一个片段，再在检查器里调整"));
}

// ACT: 切割原来在播放头不在片段内时静默 return，用户会以为按钮坏了；这里明确提示怎么切。
function onSplit() {
  const result = timeline.splitSelected();
  if (!result.ok && result.reason === "playheadOutside") ElMessage.warning(translate("先把播放头移到片段中间，再切割"));
}

function onSilenceEdit(mode: SilenceEditMode) {
  const directory = props.directory;
  const isCurrent = () => props.directory === directory && workspaceStore.project?.directory === directory;
  void timeline.silenceEdit(mode)
    .then(result => {
      if (!isCurrent()) return;
      if (!result.silenceCount) {
        ElMessage.info(translate("未检测到静音"));
        return;
      }
      ElMessage.success(translate("口播剪辑完成"));
    })
    .catch(error => {
      if (isCurrent()) ElMessage.error(error instanceof Error ? error.message : translate("口播剪辑失败"));
    });
}

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

function restoreTimelineHistory(action: "undo" | "redo") {
  if (savingAgentEdit.value || !(action === "undo" ? canUndo.value : canRedo.value)) return;
  timeline[action]();
  void timeline.flushSave().catch(error => ElMessage.error(error instanceof Error ? error.message : translate("保存失败")));
}

function handleKeydown(event: KeyboardEvent) {
  if (isEditableTarget(event.target)) return;
  const command = event.metaKey || event.ctrlKey;
  if (event.code === "Space") {
    event.preventDefault();
    playing.value = !playing.value;
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    event.preventDefault();
    timeline.removeSelected();
    return;
  }
  if (command && !event.shiftKey && event.key.toLowerCase() === "z") {
    event.preventDefault();
    restoreTimelineHistory("undo");
    return;
  }
  if (command && event.shiftKey && event.key.toLowerCase() === "z") {
    event.preventDefault();
    restoreTimelineHistory("redo");
    return;
  }
  if (event.shiftKey && event.key.toLowerCase() === "s") {
    event.preventDefault();
    timeline.toggleSnap();
    return;
  }
  if ((command && event.key.toLowerCase() === "k") || (!command && event.key.toLowerCase() === "s")) {
    event.preventDefault();
    onSplit();
    return;
  }
  if (event.key === "Home") {
    event.preventDefault();
    playhead.value = 0;
    return;
  }
  if (event.key === "End") {
    event.preventDefault();
    playhead.value = duration.value;
    return;
  }
  if (event.key === "Escape") {
    timeline.clearSelection();
  }
}

const timelineActive = ref(false);
const legacyTimelineSelected = ref(false);
function showLegacyTimeline() {
  if (openFilmRequest) openFilmRequest.stayOnLegacyTimeline = true;
  legacyTimelineSelected.value = true;
  openFilmUrl.value = "";
  studioEditSelection.value = undefined;
}
let timelineOperations = new AbortController();
onActivated(() => { timelineActive.value = true; });
onDeactivated(() => {
  cancelStudioRegion();
  timelineActive.value = false;
  timelineOperations.abort();
  timelineOperations = new AbortController();
});
onScopeDispose(() => timelineOperations.abort());
watch([timelineActive, openFilmAvailable, timeline.ready], ([active, available, ready]) => {
  if (!active || !available || openFilmUrl.value || legacyTimelineSelected.value || openFilmLoading.value) return;
  // 宿主模式（336 步骤三）：剪辑工作台整块就是 OpenFilm，进入即打开，旧工程也一样。
  if (props.hostOnly) { openStudio(); return; }
  if (!ready) return;
  // 旧工程先显示已有素材和轨道，用户可使用原有入口打开内嵌编辑器或迁移。
  if (marketTemplateVisible.value || route.query.template || timeline.error.value || studioDraft.value || assets.value.length || tracks.value.some(track => track.clips.length)) return;
  openStudio();
}, { flush: "post" });
onMounted(() => { void loadDeskLayout(); void timeline.load(); void loadEffects(); });
onScopeDispose(() => timeline.dispose());

const savingAgentEdit = ref(false);
function embeddedTimelineAvailable() {
  // 336 步骤三：剪辑台换成 OpenFilm 后，Agent 的时间线操作改走 Studio 桥接。
  if (openFilmUrl.value) return studioEditorReady.value && !openFilmLoading.value;
  return timelineActive.value && timeline.ready.value && !timeline.error.value && !openFilmLoading.value;
}

/** OpenFilm 工程的 id（来自内嵌地址的 `to=/projects/<id>`）。 */
function studioProjectId() {
  const url = openFilmUrl.value && new URL(openFilmUrl.value);
  const route = url ? url.searchParams.get("to") : "";
  return route?.startsWith("/projects/") ? decodeURIComponent(route.slice("/projects/".length)) : "";
}

/** 发一条 Studio 动作并等回执（Agent 的时间线工具都走这里）。 */
function callStudioAction<T>(action: StudioAction, extra: Record<string, unknown>, timeout = 60_000, signal?: AbortSignal): Promise<T> {
  const directory = props.directory;
  const projectId = studioProjectId();
  if (!projectId) throw new Error("OpenFilm 工程还没打开");
  const isCurrent = (current: string) => current === directory && workspaceStore.project?.directory === current && studioProjectId() === projectId;
  return requestStudioBridge({ directory, request: { action, projectId, ...extra }, timeout, isCurrent })
    .then(result => {
      if (result.error) throw new Error(result.error);
      // ACT: 主进程有两种返回形态——走 studio 方法的动作（readClips/insertClip/removeClip/splitClip）
      // 包在 result.result 里；其余动作把结果放在**顶层字段**（renderRange/copyVideo→video、
      // captureRegion→regionPng、setClipProperty→clipEdit、listVideos→clips、importDraft→url）。
      // 只取 result.result 会让 renderRange 返回 undefined（真机：undefined is not an object … .video）。
      return (result.result !== undefined ? result.result : result) as T;
    });
}

type StudioClipInfoLite = { id: string; track: number; at: number; inPoint: number; outPoint: number; speed: number; volume: number; src: string };
type StudioMediaItem = { name: string; path: string; kind: "video" | "audio" | "image" | "other"; size?: number; workspacePath?: string };

/** 项目目录统一成不带结尾斜杠的绝对路径，用于拼可点击的绝对路径。 */
function directoryRoot() {
  return props.directory.replace(/\\/g, "/").replace(/\/$/, "");
}

/** 把项目内素材导入 OpenFilm 剪辑台：Agent 工具与聊天「发送到剪辑台」共用同一条通道。 */
// 用媒体元素读取素材真实时长（视频/音频）；不依赖 ffmpeg，桌面与网页环境一致。
// 图片是静帧：没有时长，入轨时给固定默认时长（秒）。
const IMAGE_STILL_SECONDS = 5;
const IMAGE_SOURCE_PATTERN = /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i;

async function probeSourceDuration(source: string): Promise<number> {
  const root = directoryRoot();
  const normalized = source.replace(/\\/g, "/");
  const relative = normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
  if (!relative || relative.startsWith("/")) throw new Error("素材不在当前项目内，无法自动探测时长");
  const kind = /\.(mp4|mov|webm|m4v)$/i.test(relative) ? "video"
    : /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(relative) ? "audio" : "";
  if (!kind) throw new Error("仅支持视频/音频自动探测时长，请显式指定 outPoint");
  const preview = useWorkspaceFiles(props.directory).acquireUrl(relative, kind === "video" ? "video/mp4" : "audio/mpeg");
  try {
    const url = await preview.url;
    return await new Promise<number>((done, fail) => {
      const element = document.createElement(kind) as HTMLMediaElement;
      element.preload = "metadata";
      element.onloadedmetadata = () => {
        const duration = Number(element.duration);
        element.removeAttribute("src");
        element.load();
        if (!Number.isFinite(duration) || duration <= 0) { fail(new Error("素材时长无效")); return; }
        // ACT(task-55)：浏览器 duration 常比容器真实时长略大（mp4 edit list / 音轨比视频轨长），
        // 直接当 outPoint 会被 Studio 的 ffprobe 判越界（5.088 > 5.054）。留 0.08s 余量并向下取整到 10ms。
        const safe = Math.floor((duration - 0.08) * 100) / 100;
        done(safe > 0 ? safe : duration);
      };
      element.onerror = () => fail(new Error("无法读取素材时长"));
      element.src = url;
    });
  } finally {
    preview.release();
  }
}

// ── 媒体卡片拖拽投放（task-56）──────────────────────────────────────────────
// 卡片在对话区（父页面）里拖出，Studio 是跨源 iframe：指针进入 iframe 后父页面收不到 dragover，
// 所以在 dragstart 时立刻铺一层透明盾盖住 iframe，落点一律由父页面接住。
const MEDIA_DRAG_TYPE = "application/x-lumo-media";
const mediaDragActive = ref(false);
const mediaDropInside = ref(false);
const mediaDropAt = ref<number | undefined>(undefined);
// 时间线总长：跨源只能通过 readClips 拿；拖拽时懒刷新一次，落点换算 at 用。
const studioTimelineSeconds = ref(0);
let timelineSecondsRefreshing = false;
async function refreshStudioTimelineSeconds() {
  if (timelineSecondsRefreshing || !studioProjectId()) return;
  timelineSecondsRefreshing = true;
  try {
    const { clips } = await callStudioAction<{ clips: StudioClipInfoLite[] }>("readClips", {}, 30_000);
    const total = clips.reduce((end, clip) => Math.max(end, Number(clip?.at) + (Number(clip?.outPoint) - Number(clip?.inPoint)) / Math.max(0.1, Number(clip?.speed) || 1)), 0);
    if (Number.isFinite(total) && total >= 0) studioTimelineSeconds.value = total;
  } catch { /* Studio 未就绪时保持 0，落点退化为追加到末尾 */ }
  finally { timelineSecondsRefreshing = false; }
}
const dropHintText = computed(() => mediaDropAt.value === undefined
  ? translate("松手追加到时间线末尾")
  : `${translate("松手插入到")} ${mediaDropAt.value.toFixed(2)} s`);
let mediaDragPayload: { path?: string; absolutePath?: string; mediaType?: string; durationSeconds?: number } | undefined;

function onDocumentDragStart(event: DragEvent) {
  const types = event.dataTransfer?.types ?? [];
  if (!Array.from(types).includes(MEDIA_DRAG_TYPE)) return;
  mediaDragActive.value = true;
  mediaDropInside.value = false;
}
function onDocumentDragEnd() {
  mediaDragActive.value = false;
  mediaDropInside.value = false;
}
// 落点 x → 时间：优先用已读到的时间线总长；未知时按末尾插入（at 交给 importTimelineSource 默认尾部）。
function dropTimeFromEvent(event: DragEvent): number | undefined {
  const frame = studioFrame.value;
  const rect = frame?.getBoundingClientRect();
  if (!rect || rect.width <= 0) return undefined;
  const total = studioTimelineSeconds.value;
  if (!Number.isFinite(total) || total <= 0) return undefined;
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  return Math.round(ratio * total * 1000) / 1000;
}
function onMediaDragOver(event: DragEvent) {
  if (!event.dataTransfer) return;
  event.dataTransfer.dropEffect = "copy";
  mediaDropInside.value = true;
  if (!studioTimelineSeconds.value) void refreshStudioTimelineSeconds();
  mediaDropAt.value = dropTimeFromEvent(event);
}
function onMediaDragLeave(event: DragEvent) {
  const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
  if (!rect) return;
  const { clientX, clientY } = event;
  if (clientX <= rect.left || clientX >= rect.right || clientY <= rect.top || clientY >= rect.bottom) mediaDropInside.value = false;
}
async function onMediaDrop(event: DragEvent) {
  const raw = event.dataTransfer?.getData(MEDIA_DRAG_TYPE);
  mediaDropInside.value = false;
  if (!raw) return;
  try { mediaDragPayload = JSON.parse(raw) as typeof mediaDragPayload; } catch { mediaDragPayload = undefined; }
  const payload = mediaDragPayload;
  mediaDragActive.value = false;
  if (!payload) return;
  await refreshStudioTimelineSeconds();
  const at = dropTimeFromEvent(event);
  const source = payload.absolutePath || payload.path;
  if (!source) return;
  try {
    await importTimelineSource(source, { ...(at === undefined ? {} : { at }), ...(payload.durationSeconds ? { outPoint: payload.durationSeconds } : {}) });
    ElMessage.success(translate("已插入剪辑台"));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("插入剪辑台失败"));
  }
}
onMounted(() => {
  document.addEventListener("dragstart", onDocumentDragStart);
  document.addEventListener("dragend", onDocumentDragEnd);
});
onBeforeUnmount(() => {
  document.removeEventListener("dragstart", onDocumentDragStart);
  document.removeEventListener("dragend", onDocumentDragEnd);
});

async function importTimelineSource(source: string, options: { at?: number; inPoint?: number; outPoint?: number; speed?: number; volume?: number } = {}, signal?: AbortSignal) {
  // 聊天按钮进来时工程可能还没打开，先打开 Studio 再等工程 id。
  if (!openFilmUrl.value) {
    await openStudio();
    const deadline = Date.now() + 20_000;
    while (!studioProjectId() && Date.now() < deadline) await new Promise(done => setTimeout(done, 200));
  }
  if (!studioProjectId()) throw new Error("OpenFilm 工程还没打开，请先在剪辑台打开工程");
  // ACT: 真机报过「插入片段参数无效」——数值字段任何一个是 NaN 都会被桥接拒绝。
  // 这里统一按「能转成有限数字才采用」兜底，并在 web 层给出可读错误，避免把 NaN 传到桌面。
  const finite = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : undefined);
  const inPoint = finite(options.inPoint) ?? 0;
  // A：只知道路径也能导入——outPoint 缺省时自动探测素材真实时长（视频/音频）。
  // 图片是静帧、没有时长：按默认 5 秒入轨，不探测也不报错。
  const isStillImage = IMAGE_SOURCE_PATTERN.test(source.replace(/\\/g, "/"));
  const rawOutPoint = finite(options.outPoint)
    ?? (isStillImage ? IMAGE_STILL_SECONDS : await probeSourceDuration(source).catch(error => {
      throw new Error(`需要素材的源区间终点（outPoint，秒）才能导入剪辑台：${error instanceof Error ? error.message : "自动探测失败"}`);
    }));
  const outPoint = rawOutPoint;
  if (inPoint < 0) throw new Error("入点必须是 ≥0 的数字（秒）");
  if (outPoint <= inPoint) throw new Error("出点必须晚于入点");
  const speed = Math.min(16, Math.max(0.1, finite(options.speed) ?? 1));
  const volume = Math.min(2, Math.max(0, finite(options.volume) ?? 1));
  const root = directoryRoot();
  const normalized = source.replace(/\\/g, "/");
  const absolutePath = /^(?:\/|[a-z]:\/)/i.test(normalized);
  let copiedFrom: string | undefined;
  // 桌面桥接只接受项目内相对路径（insertClip 会校验并 /files/bring 进 Studio 媒体库）。
  // ACT: 跨目录素材（Studio exports/、其他 workspace）不直接报错，先复制进本项目 assets 再插入。
  let relativeSource: string;
  if (absolutePath && !normalized.startsWith(`${root}/`)) {
    const files = useWorkspaceFiles(props.directory);
    await files.mkdir("assets").catch(() => {});
    const baseName = normalized.split("/").at(-1) || `clip-${crypto.randomUUID().slice(0, 8)}`;
    relativeSource = `assets/${baseName}`;
    try {
      await files.copy(normalized, relativeSource);
    } catch {
      // 同名文件已存在或跨盘复制失败时换一个名字，再退化为按字节读写。
      relativeSource = `assets/${crypto.randomUUID().slice(0, 8)}-${baseName}`;
      await files.copy(normalized, relativeSource).catch(async () => {
        await files.write(relativeSource, await files.read(normalized), true);
      });
    }
    copiedFrom = normalized;
  } else {
    relativeSource = normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
  }
  if (!relativeSource || relativeSource.startsWith("/") || /^[a-z][a-z\d+.-]*:\/\//i.test(relativeSource)) {
    throw new Error("素材必须在当前项目目录内");
  }
  const { clips } = await callStudioAction<{ clips: StudioClipInfoLite[] }>("readClips", {}, 30_000, signal);
  // ACT: 逐字段兜底——桥接返回的片段可能缺 at/outPoint/speed（旧工程或仍在写入），
  // 原来的 Math.max(0, NaN) 会得到 NaN 并一路传给 insertClip，真机表现为「插入片段参数无效」。
  const clipNumber = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const tail = clips.reduce((end, clip) => {
    const start = Math.max(0, clipNumber(clip?.at, 0));
    const sourceIn = Math.max(0, clipNumber(clip?.inPoint, 0));
    const sourceOut = Math.max(sourceIn, clipNumber(clip?.outPoint, sourceIn));
    const rate = Math.max(0.1, clipNumber(clip?.speed, 1));
    return Math.max(end, start + (sourceOut - sourceIn) / rate);
  }, 0);
  const requestedAt = finite(options.at);
  const at = requestedAt !== undefined && requestedAt >= 0
    ? Math.round(requestedAt * 1000) / 1000
    : Number.isFinite(tail) ? Math.round(tail * 1000) / 1000 : 0;
  const name = relativeSource.split("/").at(-1) || relativeSource;
  const confirmed = await ElMessageBox.confirm(
    `${name} · 起点 ${at} s · 源 ${inPoint}–${outPoint} s`,
    translate("导入到剪辑台"),
  ).then(() => true, () => false);
  if (!confirmed) return { status: "cancelled" };
  if (![at, inPoint, outPoint, speed, volume].every(Number.isFinite)) {
    throw new Error("起点/入点/出点/倍速/音量必须是数字（秒）");
  }
  // ACT(task-55)：即便带了安全余量，个别容器仍可能被判越界；捕获后自动重试一次（outPoint -0.1s）。
  const isOutOfRange = (error: unknown) => /ends past the file's length|past the file|out.?of.?range|越界/i.test(error instanceof Error ? error.message : String(error));
  let usedOutPoint = outPoint;
  let clipId: string;
  try {
    ({ clipId } = await callStudioAction<{ clipId: string }>("insertClip", {
      source: relativeSource, at, inPoint, outPoint: usedOutPoint, speed, volume,
    }, 120_000, signal));
  } catch (error) {
    if (!isOutOfRange(error)) throw error;
    usedOutPoint = Math.round(Math.max(inPoint + 0.05, usedOutPoint - 0.1) * 1000) / 1000;
    console.debug(`[timeline] 导入被判越界，自动重试：outPoint ${outPoint} → ${usedOutPoint}`);
    ({ clipId } = await callStudioAction<{ clipId: string }>("insertClip", {
      source: relativeSource, at, inPoint, outPoint: usedOutPoint, speed, volume,
    }, 120_000, signal));
  }
  return { status: "applied", clipId, at, inPoint, outPoint: usedOutPoint, source: relativeSource, absolutePath: `${root}/${relativeSource}`, ...(copiedFrom ? { copiedFrom } : {}) };
}

/** VTT 时码：00:00:01.234 */
function vttTime(seconds: number) {
  const value = Math.max(0, seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const secs = Math.floor(value % 60);
  const millis = Math.round((value - Math.floor(value)) * 1000);
  const pad = (input: number, width = 2) => String(input).padStart(width, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}.${pad(millis, 3)}`;
}

function buildVtt(cues: { start: number; duration: number; text: string }[]) {
  const blocks = cues.filter(cue => cue.text.trim())
    .map(cue => `${vttTime(cue.start)} --> ${vttTime(cue.start + Math.max(0.2, cue.duration))}\n${cue.text.trim()}`);
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
}

/** 把整段文本按标点切成多条 cue，均匀铺在片段的可见区间上（与旧时间线的字幕粒度一致）。 */
function splitCuesIntoTimeline(clip: StudioClipInfoLite, text: string) {
  const span = Math.max(0.3, (clip.outPoint - clip.inPoint) / Math.max(0.1, clip.speed));
  const pieces = text.split(/(?<=[。！？!?；;\n])/).map(item => item.trim()).filter(Boolean);
  const segments = pieces.length ? pieces : [text.trim()];
  const per = span / segments.length;
  return segments.map((segment, index) => ({
    start: Math.round((clip.at + index * per) * 1000) / 1000,
    duration: Math.round(Math.max(0.2, per) * 1000) / 1000,
    text: segment.length > 120 ? `${segment.slice(0, 119)}…` : segment,
  }));
}

/** 以 OpenFilm 为执行者的 Agent 时间线工具（取代自研时间线）。 */
async function callStudioTimeline(request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) {
  const args = request.args as Record<string, unknown>;
  const projectId = studioProjectId();
  if (!projectId) throw new Error("OpenFilm 工程还没打开");
  if (request.name === "readTimeline") {
    const offset = typeof args.offset === "number" && Number.isSafeInteger(args.offset) && args.offset >= 0 ? args.offset : 0;
    const { clips } = await callStudioAction<{ revision: string; clips: StudioClipInfoLite[] }>("readClips", {}, 30_000, signal);
    const ordered = [...clips].sort((a, b) => a.at - b.at).map(clip => ({
      id: clip.id, kind: "video" as const, source: clip.src, trackId: `studio-${clip.track ?? 0}`, trackName: `Studio`,
      trackHidden: false, trackMuted: false, timelineStart: clip.at,
      timelineEnd: clip.at + (clip.outPoint - clip.inPoint) / Math.max(0.1, clip.speed),
      inPoint: clip.inPoint, outPoint: clip.outPoint, speed: clip.speed, volume: clip.volume,
    }));
    const pageSize = 40;
    const selectedId = studioSelectedIds.value.length === 1 ? studioSelectedIds.value[0] : "";
    // N4: 时间线为空 ≠ 没有素材。媒体库单独读，读失败不影响时间线结果（保持旧结构兼容）。
    const mediaBin = await callStudioAction<{ items?: StudioMediaItem[]; count?: number }>("readMediaBin", {}, 30_000, signal)
      .then(result => ({ items: Array.isArray(result?.items) ? result.items : [], count: typeof result?.count === "number" ? result.count : (result?.items?.length ?? 0) }))
      .catch(() => ({ items: [] as StudioMediaItem[], count: 0 }));
    return {
      duration: ordered.reduce((end, clip) => Math.max(end, clip.timelineEnd), 0),
      playhead: 0,
      selectedClip: ordered.find(clip => clip.id === selectedId) ?? null,
      clips: ordered.slice(offset, offset + pageSize),
      nextOffset: offset + pageSize < ordered.length ? offset + pageSize : null,
      mediaBin: mediaBin.items,
      mediaBinCount: mediaBin.count,
    };
  }
  if (request.name === "trimTimelineClip") {
    const { clipId, start, end } = args as { clipId?: string; start?: number; end?: number };
    if (typeof clipId !== "string" || typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end)
      || start < 0 || end <= start) throw new Error("保留范围必须位于片段的当前源入点与出点之间");
    const { clips } = await callStudioAction<{ clips: StudioClipInfoLite[] }>("readClips", {}, 30_000, signal);
    const clip = clips.find(item => item.id === clipId);
    if (!clip) throw new Error("Studio 片段已不可用");
    if (start < clip.inPoint - 1e-6 || end > clip.outPoint + 1e-6) throw new Error("保留范围必须位于片段的当前源入点与出点之间");
    const confirmed = await ElMessageBox.confirm(`${clipId} · 源 ${start}–${end} s`, translate("确认裁切剪辑视频片段（源素材时间）")).then(() => true, () => false);
    if (!confirmed) return { status: "cancelled", clipId };
    await callStudioAction("setClipProperty", { clipId, field: "time", value: [start, end], expectedValue: [clip.inPoint, clip.outPoint] }, 60_000, signal);
    return { status: "applied", clipId, inPoint: start, outPoint: end };
  }
  if (request.name === "setTimelineClipVolume") {
    const { clipId, volume } = args as { clipId?: string; volume?: number };
    if (typeof clipId !== "string" || typeof volume !== "number" || !Number.isFinite(volume) || volume < 0 || volume > 2) throw new Error("剪辑片段音量无效");
    const { clips } = await callStudioAction<{ clips: StudioClipInfoLite[] }>("readClips", {}, 30_000, signal);
    const clip = clips.find(item => item.id === clipId);
    if (!clip) throw new Error("Studio 片段已不可用");
    const confirmed = await ElMessageBox.confirm(`${clipId} · ${Math.round(volume * 100)}%`, translate("确认修改剪辑片段音量")).then(() => true, () => false);
    if (!confirmed) return { status: "cancelled", clipId };
    await callStudioAction("setClipProperty", { clipId, field: "volume", value: volume, expectedValue: clip.volume }, 60_000, signal);
    return { status: "applied", clipId, volume };
  }
  if (request.name === "importTimelineClip") {
    const { source, at, inPoint, outPoint, speed, volume } = args as { source?: string; at?: number; inPoint?: number; outPoint?: number; speed?: number; volume?: number };
    if (typeof source !== "string" || !source.trim()) throw new Error("缺少要导入的素材路径");
    return await importTimelineSource(source, { at, inPoint, outPoint, speed, volume }, signal);
  }
  // N8: 剪辑台的字幕与口播工具。三者都不再抛「内置时间线操作不存在」。
  if (request.name === "subtitleTimelineFromScript" || request.name === "subtitleTimelineSpeech") {
    const { clipId, script } = args as { clipId?: string; script?: string };
    if (typeof clipId !== "string" || !clipId) throw new Error("请先用 readTimeline 读取片段，再指定 clipId");
    const { clips } = await callStudioAction<{ clips: StudioClipInfoLite[] }>("readClips", {}, 30_000, signal);
    const clip = clips.find(item => item.id === clipId);
    if (!clip) throw new Error("Studio 片段已不可用");
    const name = clip.src.split("/").at(-1) || clip.src;
    let text = typeof script === "string" ? script.trim() : "";
    if (request.name === "subtitleTimelineFromScript") {
      if (!text || text.length > 5000) throw new Error("文稿长度需为 1–5000 字");
    } else {
      // 浏览器 ASR 与旧时间线同一条通道：先按文件名找回工作区素材，再识别。
      if (!isBrowserAudioAsrSupported()) throw new Error("当前环境不支持浏览器语音识别，请改用 subtitleTimelineFromScript 提供文稿");
      const files = useWorkspaceFiles(props.directory);
      const workspacePath = `assets/openFilmStudio/${name}`;
      let preview: { url: Promise<string>; release: () => void } | undefined;
      try {
        preview = files.acquireUrl(workspacePath, "audio/wav");
        const { url } = preview;
        text = (await transcribeBrowserAudio(await url, { lang: "zh-CN", signal })).trim();
      } catch (error) {
        throw new Error(`识别失败：${error instanceof Error ? error.message : String(error)}（素材需在工作区 ${workspacePath}）`);
      } finally {
        preview?.release();
      }
      if (!text) throw new Error("没有识别到清晰的人声");
    }
    const confirmed = await ElMessageBox.confirm(`${name} · ${text.slice(0, 80)}${text.length > 80 ? "…" : ""}`, translate("确认生成字幕")).then(() => true, () => false);
    if (!confirmed) return { status: "cancelled", clipId };
    const cues = splitCuesIntoTimeline(clip, text);
    const { cueCount } = await callStudioAction<{ cueCount: number }>("setCaptions", { vtt: buildVtt(cues), label: "Lumo" }, 60_000, signal);
    return { status: "applied", clipId, cueCount, mode: request.name === "subtitleTimelineSpeech" ? "speech" : "script" };
  }
  if (request.name === "tightenTimelineSpeech") {
    const { clipId, mode } = args as { clipId?: string; mode?: "tighten" | "speedUp" };
    if (typeof clipId !== "string" || !clipId) throw new Error("请先用 readTimeline 读取片段，再指定 clipId");
    const { clips } = await callStudioAction<{ clips: StudioClipInfoLite[] }>("readClips", {}, 30_000, signal);
    const clip = clips.find(item => item.id === clipId);
    if (!clip) throw new Error("Studio 片段已不可用");
    if (mode === "speedUp") {
      const target = Math.min(4, Math.max(1.05, Math.round(((clip.speed ?? 1) * 1.25) * 100) / 100));
      const confirmed = await ElMessageBox.confirm(`${clip.src.split("/").at(-1) || clip.src} · ${clip.speed ?? 1}× → ${target}×`, translate("确认整段加速")).then(() => true, () => false);
      if (!confirmed) return { status: "cancelled", clipId };
      await callStudioAction("setClipProperty", { clipId, field: "speed", value: target, expectedValue: clip.speed ?? 1 }, 60_000, signal);
      return { status: "applied", clipId, mode, speed: target, capability: "整段加速（speedUp）" };
    }
    // ACT: 剪沉默需要 ffmpeg silencedetect + 重编码 + split/remove 串起来，剪辑台侧暂未接入。
    // 这里返回明确的能力边界，不再抛「内置时间线操作不存在」，让 Agent 直接告知用户可选路径。
    return { status: "unsupported", clipId, mode: mode ?? "tighten",
      reason: "剪辑台的剪沉默（silencedetect + 重编码）尚未接入；可用 mode:'speedUp' 整段加速，或在时间线上手动裁切静音段",
      alternatives: ["tightenTimelineSpeech { mode: 'speedUp' }", "trimTimelineClip 手动裁切静默区间"] };
  }
  if (request.name === "exportTimelineMp4") {
    const { clips } = await callStudioAction<{ clips: StudioClipInfoLite[] }>("readClips", {}, 30_000, signal);
    const duration = clips.reduce((end, clip) => Math.max(end, clip.at + (clip.outPoint - clip.inPoint) / Math.max(0.1, clip.speed)), 0);
    if (!(duration > 0)) throw new Error("时间线是空的，无法导出");
    const confirmed = await ElMessageBox.confirm(translate("确认导出当前时间线"), translate("导出 MP4")).then(() => true, () => false);
    if (!confirmed) return { status: "cancelled" };
    const rendered = await callStudioAction<{ video?: { path: string; name: string; mimeType: string } }>("renderRange", { range: { start: 0, end: duration } }, 600_000, signal);
    const path = rendered.video?.path;
    if (!path) throw new Error("Studio 没有返回导出文件");
    const files = useWorkspaceFiles(props.directory);
    await files.mkdir("exports").catch(() => {});
    const output = `exports/OpenFilm-${crypto.randomUUID()}.mp4`;
    await files.copy(path, output).catch(async () => {
      // copy 不可用时退化为读写成字节（导出文件可能不大）。
      await files.write(output, await files.read(path), true);
    });
    return { status: "exported", output, absolutePath: `${directoryRoot()}/${output}` };
  }
  throw new Error("内置时间线操作不存在");
}

async function callEmbeddedTimeline(request: { name: string; args: Record<string, unknown> }, signal?: AbortSignal) {
  const directory = props.directory;
  const operationSignal = signal ? AbortSignal.any([signal, timelineOperations.signal]) : timelineOperations.signal;
  const checkContext = () => {
    operationSignal.throwIfAborted();
    if (!embeddedTimelineAvailable() || directory !== props.directory || directory !== workspaceStore.project?.directory) {
      throw new Error("请在当前项目打开内置时间线");
    }
  };
  checkContext();
  if (openFilmUrl.value) return await callStudioTimeline(request, signal);
  if (request.name === "readTimeline") {
    const { offset = 0 } = request.args;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new Error("时间线分页位置无效");
    const clips = tracks.value.flatMap(track => track.clips.map(clip => ({
      id: clip.id, kind: clip.kind, source: clip.source, trackId: track.id, trackName: track.name,
      trackHidden: track.hidden, trackMuted: track.muted, timelineStart: clip.timelineStart,
      timelineEnd: clip.timelineStart + clip.timelineDuration, inPoint: clip.inPoint, outPoint: clip.outPoint,
      speed: clip.speed, volume: clip.volume,
    }))).sort((a, b) => a.timelineStart - b.timelineStart);
    const pageSize = 40;
    return { duration: duration.value, playhead: playhead.value,
      selectedClip: clips.find(clip => clip.id === selection.value?.clipId) ?? null,
      clips: clips.slice(offset, offset + pageSize), nextOffset: offset + pageSize < clips.length ? offset + pageSize : null };
  }

  if (busy.value || savingAgentEdit.value) throw new Error("剪辑工程正在处理，请稍后重试");
  if (request.name === "exportTimelineMp4") {
    const snapshot = JSON.stringify(project.value);
    const confirmed = await ElMessageBox.confirm(translate("导出 MP4"), translate("确认导出当前时间线")).then(() => true, () => false);
    if (!confirmed) return { status: "cancelled" };
    checkContext();
    if (busy.value || savingAgentEdit.value || snapshot !== JSON.stringify(project.value)) throw new Error("剪辑状态已变化，请重新读取时间线");
    savingAgentEdit.value = true;
    try {
      await timeline.flushSave();
      checkContext();
      const saved = JSON.parse(snapshot) as typeof project.value;
      const files = useWorkspaceFiles(directory);
      await files.mkdir("exports").catch(() => {});
      const base = `exports/口播快剪-${crypto.randomUUID()}`;
      const outputPath = `${base}.mp4`;
      const credits = await exportTimeline(saved, { directory, outputPath, width: saved.width, height: saved.height,
        videoBitrate: "8M", embedSubtitles: true, signal: operationSignal });
      if (saved.style) await files.writeJson(`${base}.style.json`, saved.style, true);
      if (credits.length) await files.writeJson(`${base}.credits.json`, credits, true);
      workspaceStore.updateProjectMetadata(directory, { status: "exported" });
      return { status: "exported", outputPath };
    } finally { savingAgentEdit.value = false; }
  }
  const { clipId, start, end, volume, mode } = request.args;
  const expected = tracks.value.flatMap(track => track.clips).find(clip => clip.id === clipId);
  if (!expected || (expected.kind !== "video" && expected.kind !== "audio")) throw new Error("请先读取并指定视频或音频片段");
  const selected = selection.value;
  const name = assets.value.find(asset => asset.path === expected.source)?.name || expected.source.split(/[\\/]/).at(-1) || expected.id;
  if (request.name === "tightenTimelineSpeech" || request.name === "subtitleTimelineSpeech" || request.name === "subtitleTimelineFromScript") {
    const tightening = request.name === "tightenTimelineSpeech";
    const script = request.name === "subtitleTimelineFromScript" ? request.args.script : undefined;
    const validateClip = () => {
      checkContext();
      if (selection.value !== selected || !tracks.value.some(track => track.clips.includes(expected))) {
        throw new Error("剪辑状态已变化，请重新读取时间线");
      }
      const end = expected.timelineStart + expected.timelineDuration;
      if (tracks.value.some(track => track.type === "subtitle" && track.clips.some(clip =>
        clip.timelineStart < end && clip.timelineStart + clip.timelineDuration > expected.timelineStart))) {
        throw new Error("片段区间已有字幕，请先手动处理字幕");
      }
      if (tightening && (expected.inPoint !== 0 || expected.speed !== 1 || Math.abs(expected.outPoint - expected.sourceDuration) > 0.001)) {
        throw new Error("请先选择未裁切且未变速的口播片段");
      }
    };
    if (tightening && mode !== "tighten" && mode !== "speedUp") throw new Error("口播处理模式无效");
    validateClip();
    const title = tightening ? translate(mode === "speedUp" ? "加速停顿" : "剪沉默") : translate(request.name === "subtitleTimelineFromScript" ? "按文稿生成字幕" : "识别字幕");
    if (request.name === "subtitleTimelineFromScript" && (typeof script !== "string" || !script.trim() || script.length > 5000)) throw new Error("文稿长度需为 1–5000 字");
    const confirmed = await ElMessageBox.confirm(request.name === "subtitleTimelineFromScript" ? `${
      `${name}\n\n${String(script).trim().slice(0, 120)}${String(script).trim().length > 120 ? "…" : ""}`}` : name, title).then(() => true, () => false);
    if (!confirmed) return { status: "cancelled", clipId: expected.id };
    validateClip();
    if (busy.value || savingAgentEdit.value) throw new Error("剪辑工程正在处理，请稍后重试");
    savingAgentEdit.value = true;
    try {
      const result = tightening && (mode === "tighten" || mode === "speedUp")
        ? await timeline.silenceEdit(mode, expected.id, operationSignal, validateClip)
        : request.name === "subtitleTimelineFromScript"
          ? await timeline.subtitleFromScript(expected.id, String(script), operationSignal, validateClip)
          : await timeline.generateSubtitles(expected.id, operationSignal, validateClip);
      return { status: "silenceCount" in result && !result.silenceCount ? "unchanged" : "saved", clipId: expected.id, ...result };
    } finally { savingAgentEdit.value = false; }
  }
  let edit: { start: number; end: number } | { volume: number };
  let title: string;
  let label: string;
  if (request.name === "trimTimelineClip") {
    if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end)
      || start < expected.inPoint || end > expected.outPoint || end <= start) throw new Error("保留范围必须位于片段的当前源入点与出点之间");
    edit = { start, end };
    title = translate("确认裁切剪辑视频片段（源素材时间）");
    label = `${start}–${end} s`;
  } else if (request.name === "setTimelineClipVolume") {
    if (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0 || volume > 2) throw new Error("剪辑片段音量无效");
    edit = { volume };
    title = translate("确认修改剪辑片段音量");
    label = `${Math.round(volume * 100)}%`;
  } else throw new Error("内置时间线操作不存在");
  const trackName = tracks.value.find(track => track.clips.includes(expected))?.name;
  const confirmed = await ElMessageBox.confirm(`${trackName ?? ""} · ${name} · ${expected.timelineStart} s → ${label}`, title).then(() => true, () => false);
  if (!confirmed) return { status: "cancelled", clipId: expected.id };
  checkContext();
  if (busy.value || savingAgentEdit.value) throw new Error("剪辑工程正在处理，请稍后重试");
  savingAgentEdit.value = true;
  try {
    const clip = await timeline.saveAgentClipEdit(expected.id, expected, edit, () => {
      checkContext();
      if (busy.value || selection.value !== selected) throw new Error("剪辑状态已变化，请重新读取时间线");
    });
    return { status: "saved", clipId: clip.id, inPoint: clip.inPoint, outPoint: clip.outPoint,
      timelineStart: clip.timelineStart, timelineEnd: clip.timelineStart + clip.timelineDuration, volume: clip.volume };
  } finally { savingAgentEdit.value = false; }
}

// 剪辑→画布：把选中的视频片段交给画布建节点，不切换面板。
function getSelectedVideo() {
  const clip = selectedClip.value;
  if (!clip || clip.kind !== "video" || !clip.source) return null;
  const name = clip.source.split("/").pop() || clip.source;
  const mimeType = /\.webm$/i.test(name) ? "video/webm" : "video/mp4";
  return { path: clip.source, name, mimeType };
}
function sendSelectedToCanvas() {
  emit("sendToCanvas");
}
type AnnotationKind = "region" | "range" | "sentence";
function canAnnotate(kind: AnnotationKind) {
  if (!timelineActive.value || !timeline.ready.value || busy.value) return false;
  if (openFilmUrl.value) return !capturingRegion.value && !studioSnapshot.value && (kind === "region" ? !!studioRegion.value : kind === "range" && !!studioRange.value);
  if (kind === "region") return !!previewRef.value?.canCapture && desk.value.panels.preview && !libraryPreview.value;
  if (kind === "sentence") return !!transcriptRef.value?.selectedSentence?.text?.trim();
  return !!selectedClip.value?.timelineDuration;
}
function annotateSelection(kind: AnnotationKind) {
  if (!canAnnotate(kind)) return;
  if (openFilmUrl.value) {
    if (kind === "region") void referStudioSelection();
    else if (studioRange.value) appendDraft(`${translate("选中时间范围")} ${JSON.stringify(studioRange.value)}`);
    return;
  }
  if (kind === "region") { previewRef.value?.startAnnotation(); return; }
  const clip = kind === "sentence" ? transcriptRef.value?.selectedSentence : selectedClip.value;
  if (!clip) return;
  const fps = project.value.fps, start = clip.timelineStart, end = start + clip.timelineDuration;
  appendDraft(`${translate(kind === "sentence" ? "文字稿句子" : "片段区间")} · ${formatTime(start, fps)}–${formatTime(end, fps)}\n${JSON.stringify({ clipId: clip.id, start, end, fps, ...(kind === "sentence" ? { text: clip.text } : {}) })}`);
}

defineExpose({ flushSave: timeline.flushSave, ready: timeline.ready, appendCanvasVideo: timeline.appendCanvasVideo, getTemplateTimeline: () => timeline, getSelectedVideo, openStudio, sendProjectVideo, setStudioClipProperty, studioEditAvailable, embeddedTimelineAvailable, callEmbeddedTimeline, canAnnotate, annotateSelection, importTimelineSource });
</script>

<style scoped lang="scss">
.effectForm { display: grid; align-content: start; gap: 8px; padding: 10px; }
.effectSummary { margin: 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption); line-height: 1.6; }
.timelinePanel {
  /* 剪辑台固定深色（跟随 OpenFilm Studio 调色板），不跟随 Lumo 浅/深主题。 */
  --studioBg: #14121a;
  --studioSurface: #1b1b1b;
  --studioSurfaceHover: #232330;
  --studioBorder: #2a2a34;
  --studioText: #e8e8ea;
  --studioTextDim: #a6a6b0;
  --studioAccent: #2b5bff;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  container: timelineWorkspace / inline-size;
  margin: 0;
  /* task-75：标题行在红绿灯行之后（offset 30 + 高 32）；剪辑台内容从标题行下沿开始，深色底仍从 y=0 铺满。 */
  padding: calc(var(--workspaceHeaderOffset, 0px) + var(--workspaceHeaderHeight, 32px)) 0 0;
  background: #14121a;
  color: #e8e8ea;

  .timelineError {
    margin: 0;
    padding: 8px 14px;
    color: var(--el-color-danger);
    border-bottom: 1px solid var(--el-border-color-lighter);
  }

  .embeddedEditor {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    /* 局部深色作用域：只作用于剪辑台面板内部 */
    --el-bg-color: #14121a;
    --el-bg-color-overlay: #16161a;
    --el-text-color-primary: #e8e8ea;
    --el-text-color-regular: #c9c9d1;
    --el-text-color-secondary: #a6a6b0;
    --el-border-color: #2a2a34;
    --el-border-color-lighter: #24242c;
    --el-fill-color-light: #232330;
    background: #14121a;
    color: #e8e8ea;

    .editorFrame {
      display: block;
      flex: 1;
      width: 100%;
      min-height: 0;
      margin: 0;
      padding: 0;
      border: 0;
    }

    // 拖拽投放盾（仅拖动媒体卡片时出现；盖住跨源 iframe 以接住落点）
    .studioDropShield {
      position: absolute;
      inset: 0;
      z-index: 9;
      display: grid;
      place-items: center;
      background: rgba(20, 18, 26, 0.28);
      border: 2px dashed #2b5bff;
      border-radius: 6px;
      pointer-events: auto;
    }
    .studioDropShield.over { background: rgba(43, 91, 255, 0.12); border-color: #6f8dff; }
    .studioDropHint {
      padding: 8px 14px;
      font-size: 13px;
      color: #e8e8ea;
      background: rgba(20, 18, 26, 0.86);
      border: 1px solid #2a2a34;
      border-radius: 999px;
    }

    // 浮动操作组：贴在 Studio 工具图标同一水平线的右侧，不占布局高度
    .studioFloatActions {
      position: absolute;
      top: 4px;
      right: 6px;
      z-index: 8;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .studioFloatButton {
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      padding: 0;
      color: #e8e8ea;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 6px;
      opacity: 0.72;
      cursor: pointer;
      transition: opacity 0.15s ease, background 0.15s ease, border-color 0.15s ease;

      &:hover { opacity: 1; background: #232330; border-color: #2a2a34; }
      &:focus-visible { outline: 2px solid #2b5bff; outline-offset: 1px; }
    }
    // 加载状态：居中浮层（不拦截鼠标），加载完消失，不占一条高度
    .studioLoading {
      position: absolute;
      inset: 0;
      z-index: 7;
      display: grid;
      place-items: center;
      pointer-events: none;
    }
    .studioLoadingText {
      padding: 6px 12px;
      font-size: 12px;
      color: #a6a6b0;
      background: rgba(20, 18, 26, 0.72);
      border: 1px solid #24242c;
      border-radius: 999px;
    }

    // 选区浮动条：贴在剪辑台底部中央，像 Studio 自己的控件
    .studioSelectionBar {
      position: absolute;
      left: 50%;
      bottom: 12px;
      transform: translateX(-50%);
      z-index: 6;
      pointer-events: auto;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      max-width: min(640px, calc(100% - 200px));
      padding: 6px 8px;
      color: #e8e8ea;
      background: rgba(27, 27, 27, 0.94);
      border: 1px solid #2a2a34;
      border-radius: 10px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
      backdrop-filter: blur(8px);

      .studioSelectionInfo { font-size: 12px; color: #a6a6b0; padding-inline: 4px; }
      button {
        font-size: 12px;
        color: #e8e8ea;
        background: #232330;
        border: 1px solid #30303c;
        border-radius: 7px;
        padding: 5px 10px;
        cursor: pointer;
        &:hover:not(:disabled) { border-color: #2b5bff; color: #fff; }
        &:disabled { opacity: 0.5; cursor: not-allowed; }
      }
    }
  }

  // 与 ChatCut 一致：项目名居中，操作按钮全部贴右。
  .topBar {
    position: relative;
    z-index: 7;
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 0 0 44px;
    padding: 0 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    .topActions { margin-inline-start: auto; }

    .projectName {
      position: absolute;
      left: 50%;
      width: min(340px, 40%);
      transform: translateX(-50%);

      .nameInput :deep(.el-input__wrapper) {
        padding: 0 6px;
        background: transparent;
        box-shadow: none;
        transition: background-color .15s ease, box-shadow .15s ease;
      }

      .nameInput :deep(.el-input__inner) {
        height: 26px;
        font-size: var(--fs-body-sm);
        font-weight: 600;
      }

      .nameInput :deep(.el-input__wrapper:hover) { background: var(--el-fill-color-light); }
      .nameInput :deep(.el-input__wrapper.is-focus) {
        background: var(--el-bg-color);
        box-shadow: 0 0 0 1px var(--color-border-2) inset;
      }
    }

    .topActions {
      display: flex;
      align-items: center;
      gap: 10px;


      .actionGroup {
        display: flex;
        gap: 2px;
        align-items: center;
      }

      .actionDivider {
        width: 1px;
        height: 16px;
        background: var(--el-border-color);
      }

      // 图标按钮统一 28×28 / 8px 圆角，hover 才出色块
      .barButton {
        width: 28px;
        height: 28px;
        margin: 0;
        padding: 0;
        border-radius: var(--ui-radius);
      }

      .exportButton { margin: 0; }
    }
  }

  .timelineBody {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;

    .deskRow {
      display: flex;
      flex: 1;
      min-height: 0;
      min-width: 0;
    }

    .paneTabs {
      display: flex;
      flex: 0 0 34px;
      gap: 2px;
      align-items: center;
      min-width: 0;
      padding: 0 6px;
      background: var(--el-bg-color);
      border-bottom: 1px solid var(--el-border-color-lighter);

      .paneTab {
        flex: 0 1 auto;
        min-width: 0;
        height: 24px;
        padding: 0 8px;
        overflow: hidden;
        color: var(--el-text-color-secondary);
        font: inherit;
        font-size: var(--fs-caption);
        white-space: nowrap;
        text-overflow: ellipsis;
        background: transparent;
        border: 0;
        border-radius: var(--ui-radius-small);
        cursor: pointer;
        transition: color .15s ease, background-color .15s ease;

        &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
        &.active { color: var(--el-text-color-primary); font-weight: 600; background: var(--el-fill-color); }
        &:disabled { cursor: not-allowed; opacity: .45; }
        em { margin-left: 4px; padding: 0 4px; color: var(--el-text-color-placeholder); font-size: var(--fs-caption-2); font-style: normal; background: var(--el-fill-color-dark); border-radius: var(--ui-radius-small); }
      }

      .paneTitle { padding: 0 4px 0 8px; color: var(--el-text-color-secondary); font-size: var(--fs-caption); }
      .paneSource { flex: 1; min-width: 0; padding-right: 8px; overflow: hidden; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); font-style: normal; text-align: end; white-space: nowrap; text-overflow: ellipsis; }
    }

    .leftPane, .rightPane {
      display: flex;
      flex-direction: column;
      flex: 0 0 auto;
      min-width: 0;
      overflow: hidden;
    }

    .leftPane { max-width: 46%; }
    .rightPane { max-width: 46%; }

    .assetPane { flex: 1; min-width: 0; min-height: 0; }
    .mediaPane { border-inline-end: 0; }

    .libraryPane {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;
      overflow: auto;
    }

    .paneEmpty { margin: 0; padding: 14px; color: var(--el-text-color-secondary); font-size: var(--fs-caption); line-height: 1.6; }

    .paneSplitter {
      position: relative;
      flex: 0 0 6px;
      cursor: col-resize;
      background: transparent;
      border-inline-start: 1px solid var(--el-border-color-lighter);
      touch-action: none;

      &:after {
        content: "";
        position: absolute;
        inset-block: 0;
        inset-inline-start: -2px;
        width: 4px;
        border-radius: var(--radius-xs);
        transition: background-color .15s ease;
      }

      &:hover:after, &:focus-visible:after { background: var(--el-color-primary-light-5); }
      &:focus-visible { outline: none; }
    }

    .previewAction { flex: 0 0 auto; height: 22px; margin: 0 2px 0 0; padding: 0 8px; }
    .previewClose { display: grid; place-items: center; width: 20px; height: 20px; padding: 0; color: var(--el-text-color-secondary); background: transparent; border: 0; border-radius: var(--ui-radius-small); cursor: pointer; &:hover { background: var(--el-fill-color-light); } }

    .libraryPreview {
      display: flex;
      flex: 1;
      flex-direction: column;
      gap: 8px;
      justify-content: center;
      min-height: 0;
      padding: 24px;
      background: linear-gradient(160deg, var(--el-fill-color-light), var(--el-bg-color));

      .libraryPreviewName { margin: 0; color: var(--el-text-color-primary); font-size: var(--fs-title-sm); font-weight: 700; }
      .libraryPreviewSummary { margin: 0; color: var(--el-text-color-regular); font-size: var(--fs-label); line-height: 1.65; }
      .libraryPreviewHint { margin: 0; color: var(--el-text-color-placeholder); font-size: var(--fs-caption); line-height: 1.6; }
    }

    .previewColumn {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-width: 0;
      min-height: 0;

      .previewFrame { display: flex; flex: 1; min-height: 0; min-width: 0; overflow: hidden; }
      .previewPane { flex: 1; min-height: 0; }
    }

    &.portraitPreview .previewFrame {
      align-items: center;
      justify-content: center;

      .previewPane {
        flex: 0 1 auto;
        height: 100%;
        aspect-ratio: 9 / 16;
        max-width: 100%;
        border: 1px solid var(--el-border-color-lighter);
        border-radius: var(--ui-radius);
        overflow: hidden;
      }
    }

    .propertyPane { flex: 1; min-width: 0; min-height: 0; }

    .timelineArea {
      display: flex;
      flex: 0 0 auto;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      border-top: 1px solid var(--el-border-color-lighter);

      // 剪辑区跟随界面浅色主题，只有播放头/选中用品牌色。
      background: var(--el-bg-color);

      .toolbar {
        display: flex;
        align-items: center;
        gap: 2px;
        flex: 0 0 34px;
        padding: 0 8px;
        overflow-x: auto;
        background: var(--el-bg-color);
        border-bottom: 1px solid var(--el-border-color-lighter);

        .toolButton {
          flex-shrink: 0;
          width: 26px;
          height: 26px;
          margin-left: 0;
          padding: 0;
          color: var(--el-text-color-regular);
        }

        .ccButton {
          width: auto;
          padding: 0 5px;
          font-size: var(--fs-caption-2);
          font-weight: 700;
          letter-spacing: .02em;

          &.ccOff { color: var(--el-text-color-disabled); text-decoration: line-through; }
        }

        .recordButton.recording { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }

        .ratioButton {
          width: auto;
          min-width: 26px;
          padding: 0 6px;
          font-size: var(--fs-caption);
          font-variant-numeric: tabular-nums;
        }

        .toolbarDivider { flex: 0 0 1px; height: 16px; margin: 0 6px; background: var(--el-border-color-lighter); }
        .toolbarTime { flex: 0 0 auto; color: var(--el-text-color-regular); font-size: var(--fs-caption); font-variant-numeric: tabular-nums; }
        .toolbarSpacer { flex: 1; }
      }

      // 高度跟随轨道内容：轨道少时不撑满，避免下方留出整块空白。
      .timelineScroll {
        flex: 0 1 auto;
        min-height: 0;
        max-height: 46vh;
        overflow: auto;
        background: var(--el-bg-color);

        .timelineInner {
          position: relative;
          min-height: 0;

          .playheadLine {
            position: absolute;
            top: 0;
            bottom: 0;
            z-index: 4;
            width: 0;
            border-left: 2px solid var(--color-accent);
            pointer-events: none;

            .playheadHandle {
              position: absolute;
              top: 0;
              left: -6px;
              width: 0;
              height: 0;
              border-left: 6px solid transparent;
              border-right: 6px solid transparent;
              border-top: 7px solid var(--color-accent);
            }
          }
        }
      }
    }

    &.timelineTall .timelineArea .timelineScroll { max-height: 62vh; }
  }

  @container timelineWorkspace (max-width: 760px) {
    .topBar .projectName { min-width: 96px; }
    .topBar .topActions { min-width: 0; overflow-x: auto; }
    .topBar .topActions .actionGroup { flex-shrink: 0; }

    .timelineBody {
      .deskRow {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        grid-template-rows: minmax(0, 1fr) auto;
        overflow-y: auto;
      }

      .previewColumn { grid-column: 1 / -1; grid-row: 1; min-height: min(32dvh, 280px); }
      .paneSplitter { display: none; }
      .leftPane, .rightPane { width: auto !important; max-width: none; height: min(26dvh, 220px); }
      .timelineArea .timelineScroll { flex-basis: min(30dvh, 240px); }
      &.timelineTall .timelineArea .timelineScroll { flex-basis: min(46dvh, 360px); }
    }
  }
}

// 面板与布局预设合并成一个弹层：列表带图标，显示中的面板右侧标品牌色圆点。
.el-popover.deskPanelPopper {
  padding: 8px !important;
  border-radius: var(--ui-radius-large) !important;

  .menuTitle { margin: 2px 4px 6px; color: var(--el-text-color-secondary); font-size: var(--fs-caption); }
  .menuDivider { margin: 8px 0; border-top: 1px solid var(--el-border-color-lighter); }

  .panelList { display: flex; flex-direction: column; }

  .panelRow {
    display: flex;
    gap: 9px;
    align-items: center;
    width: 100%;
    padding: 7px 8px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: var(--fs-body-sm);
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius-small);
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-fill-color-light); }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }
    span { flex: 1; min-width: 0; }
  }

  .panelDot { flex: 0 0 auto; width: 6px; height: 6px; background: var(--color-icon); border-radius: 50%; }

  .presetChips { display: flex; flex-wrap: wrap; gap: 6px; }
  .presetChip {
    padding: 5px 10px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: var(--fs-caption);
    background: var(--el-fill-color-lighter);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius-small);
    cursor: pointer;

    &:hover { border-color: var(--el-border-color); }
    &.on { color: var(--el-color-primary); background: var(--el-color-primary-light-9); border-color: var(--el-color-primary-light-7); }
  }
}
</style>

<style lang="scss">
// 剪辑台 ⋯ 菜单（popover 内容会被 teleport 到 body，必须用非 scoped 样式）
.studioMenuPopper {
  background: #1b1b1b;
  border: 1px solid #2a2a34;
  border-radius: 10px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);

  .studioMenu {
    display: flex;
    flex-direction: column;
    gap: 2px;

    button {
      text-align: left;
      font-size: 12px;
      color: #e8e8ea;
      background: transparent;
      border: 0;
      border-radius: 7px;
      padding: 7px 9px;
      cursor: pointer;
      &:hover:not(:disabled) { background: #232330; }
      &:disabled { opacity: 0.5; cursor: not-allowed; }
    }
    .studioMenuEmpty { margin: 0; padding: 8px 9px; font-size: 12px; color: #a6a6b0; }
  }
}
</style>
