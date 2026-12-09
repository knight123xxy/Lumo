<template>
  <section class="timelinePanel" aria-label="时间线剪辑" :inert="savingAgentEdit" tabindex="0" @keydown="handleKeydown">
    <header v-show="!openFilmUrl" class="topBar">
      <div class="projectName">
        <el-input v-model="project.name" class="nameInput" size="small" :aria-label="translate('项目名')" @change="timeline.flushSave()" />
      </div>
      <div class="topActions">
        <div class="actionGroup">
        <el-tooltip :content="translate('撤销')" placement="bottom" :showArrow="false">
          <el-button class="barButton" text size="small" :disabled="!canUndo" :aria-label="translate('撤销')" @click="restoreTimelineHistory('undo')">
            <icon-arrow-back-up :size="17" />
          </el-button>
        </el-tooltip>
        <el-tooltip :content="translate('重做')" placement="bottom" :showArrow="false">
          <el-button class="barButton" text size="small" :disabled="!canRedo" :aria-label="translate('重做')" @click="restoreTimelineHistory('redo')">
            <icon-arrow-forward-up :size="17" />
          </el-button>
        </el-tooltip>
        <el-tooltip :content="snapEnabled ? translate('吸附：开（Shift+S）') : translate('吸附：关（Shift+S）')" placement="bottom" :showArrow="false">
          <el-button class="barButton" text size="small" :type="snapEnabled ? 'primary' : 'default'" :aria-label="translate('吸附开关')" @click="timeline.toggleSnap()">
            <icon-magnet :size="17" />
          </el-button>
        </el-tooltip>
        <el-tooltip :content="translate('按风格重新生成')" placement="bottom" :showArrow="false">
          <el-button class="barButton" text size="small" :disabled="!project.style" :aria-label="translate('按风格重新生成')" @click="regenerateWithStyle">
            <icon-refresh :size="17" />
          </el-button>
        </el-tooltip>
        </div>
        <span class="actionDivider" aria-hidden="true" />
        <div class="actionGroup">
        <el-dropdown v-if="openFilmAvailable" trigger="click" placement="bottom-end" @command="onStudioCommand">
          <button class="barButton" type="button" :aria-label="translate('剪辑编辑器')" :title="translate('剪辑编辑器')" :disabled="openFilmLoading">
            <icon-movie :size="17" aria-hidden="true" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="open" :disabled="busy">{{ translate('打开剪辑编辑器') }}</el-dropdown-item>
              <el-dropdown-item v-if="studioDraft" command="draft" :disabled="busy">{{ translate('发送成片草稿') }}</el-dropdown-item>
              <el-dropdown-item v-if="studioSilenceOutput" command="silence" :disabled="busy">{{ translate('发送口播剪辑') }}</el-dropdown-item>
              <el-dropdown-item v-if="selectedClip?.kind === 'effect'" command="effect" :disabled="busy">{{ translate('发送动效') }}</el-dropdown-item>
              <el-dropdown-item command="undo" :disabled="!studioClipUndo">{{ translate('撤销片段修改') }}</el-dropdown-item>
              <el-dropdown-item v-if="duration" command="legacy" :disabled="busy || !timeline.ready.value">{{ translate('复制旧时间线') }}</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-popover v-model:visible="panelMenuOpen" trigger="click" placement="bottom-end" :width="252" popper-class="deskPanelPopper">
          <template #reference>
            <button class="barButton" type="button" :aria-label="translate('面板')" :title="translate('面板')">
              <icon-layout-sidebar-right :size="16" aria-hidden="true" />
            </button>
          </template>
          <div class="deskPanelMenu">
            <p class="menuTitle">{{ translate('面板') }}</p>
            <button v-for="panel in deskPanels" :key="panel.id" class="panelRow" type="button" :disabled="!!panel.phase"
              :aria-pressed="desk.panels[panel.id]" @click="toggleDeskPanel(panel.id)">
              <component :is="panelIcons[panel.id]" :size="16" aria-hidden="true" />
              <span>{{ translate(panel.label) }}</span>
              <em v-if="desk.panels[panel.id]" class="panelDot" aria-hidden="true" />
            </button>
            <div class="menuDivider" aria-hidden="true" />
            <p class="menuTitle">{{ translate('布局预设') }}</p>
            <div class="presetChips">
              <button v-for="(item, key) in deskPresets" :key="key" type="button" class="presetChip"
                :class="{ on: desk.preset === key }" :aria-pressed="desk.preset === key" @click="applyDeskPreset(key)">{{ translate(item.label) }}</button>
            </div>
          </div>
        </el-popover>
        <el-button class="exportButton" type="primary" size="small" :disabled="!duration || busy" @click="exportVisible = true">
          <icon-download :size="15" />
          {{ translate("导出") }}
        </el-button>
        </div>
      </div>
    </header>

    <p v-if="timeline.error.value && !openFilmUrl" class="timelineError" role="alert">{{ timeline.error.value }}</p>
    <div v-show="!openFilmUrl" class="timelineBody" :class="{ timelineTall: tallTimeline, portraitPreview: desk.preset === 'portrait' }">
      <div class="deskRow">
        <section v-show="desk.panels.media" class="leftPane" :style="{ width: `${desk.leftWidth}px` }" :aria-label="translate('媒体与素材')">
          <div class="paneTabs" role="tablist" :aria-label="translate('媒体与素材面板')">
            <button class="paneTab" :class="{ active: desk.leftTab === 'media' }" type="button" role="tab" :aria-selected="desk.leftTab === 'media'" @click="desk.leftTab = 'media'">{{ translate('媒体池') }}</button>
            <button class="paneTab" :class="{ active: desk.leftTab === 'library' }" type="button" role="tab" :aria-selected="desk.leftTab === 'library'" @click="desk.leftTab = 'library'">{{ translate('素材库') }}</button>
            <button class="paneTab" :class="{ active: desk.leftTab === 'transcript' }" type="button" role="tab" :aria-selected="desk.leftTab === 'transcript'" @click="desk.leftTab = 'transcript'">{{ translate('文字稿') }}</button>
          </div>
          <assetLibrary v-show="desk.leftTab === 'media'" class="assetPane mediaPane" :directory="directory" :assets="assets" :busy="busy" @import-files="onImportFiles" @add-clip="onAddAsset" />

          <materialLibrary v-show="desk.leftTab === 'library'" class="assetPane" :directory="directory" :effects="effects"
            :currentStyle="project.style" :busy="busy" :timelineReady="timeline.ready.value" @preview="previewLibraryItem" />
          <transcriptPanel ref="transcriptRef" v-show="desk.leftTab === 'transcript'" class="assetPane" :project="project" :playhead="playhead" :busy="busy"
            @seek="setPlayhead" @update-text="onTranscriptText" @apply-pause="onApplyPause" />
        </section>
        <div v-show="desk.panels.media && (desk.panels.preview || desk.panels.inspector)" class="paneSplitter" role="separator" aria-orientation="vertical" :aria-label="translate('调整媒体栏宽度')" @pointerdown="startDeskResize('left', $event)" />
        <section v-show="desk.panels.preview" class="previewColumn" :aria-label="translate('预览')">
          <div class="paneTabs">
            <span class="paneTitle">{{ translate('预览') }}</span>
            <em class="paneSource">{{ previewSourceLabel }}</em>
            <template v-if="libraryPreview">
              <el-button class="previewAction" size="small" type="primary" :loading="busy" :disabled="libraryPreview.renderable === false" @click="applyPreviewedItem">{{ translate('套用') }}</el-button>
              <button class="previewClose" type="button" :aria-label="translate('关闭素材预览')" @click="libraryPreview = undefined"><icon-x :size="13" /></button>
            </template>
          </div>
          <div v-if="libraryPreview" class="libraryPreview">
            <p class="libraryPreviewName">{{ libraryPreview.name }}</p>
            <p class="libraryPreviewSummary">{{ libraryPreview.summary }}</p>
            <p class="libraryPreviewHint">{{ translate(libraryPreview.renderable === false ? '该条目来自归档块，尚未接入渲染，暂不可套用。' : libraryPreview.kind === 'style' ? '套用后写入项目风格，导出时按该风格生成。' : '套用后在播放头位置生成动效片段，可再调整文案。') }}</p>
          </div>
          <div v-show="!libraryPreview" class="previewFrame">
            <previewPlayer ref="previewRef" :fps="project.fps"
              :duration="duration" @annotation="(text, file) => appendDraft(text, [file])"
              class="previewPane"
              :directory="directory"
              :clip="previewClip"
              :underlays="previewUnderlays"
              :audioClips="previewAudioClips"
              :subtitles="previewSubtitles"
              :effects="previewEffects"
              :aspect="project.width / project.height"
              :playhead="playhead"
              :playing="playing"
              @update-playhead="setPlayhead"
              @update-playing="setPlaying" />
          </div>
        </section>
        <div v-show="desk.panels.preview && desk.panels.inspector" class="paneSplitter" role="separator" aria-orientation="vertical" :aria-label="translate('调整检查器宽度')" @pointerdown="startDeskResize('right', $event)" />
        <section v-show="desk.panels.inspector" class="rightPane" :style="{ width: `${desk.rightWidth}px` }" :aria-label="translate('检查器')">
          <div class="paneTabs" role="tablist" :aria-label="translate('检查器面板')">
            <button class="paneTab" :class="{ active: desk.rightTab === 'inspector' }" type="button" role="tab" :aria-selected="desk.rightTab === 'inspector'" @click="desk.rightTab = 'inspector'">{{ translate('检查器') }}</button>
            <button class="paneTab" :class="{ active: desk.rightTab === 'history' }" type="button" role="tab" :aria-selected="desk.rightTab === 'history'" @click="desk.rightTab = 'history'">{{ translate('撤销历史') }}</button>
          </div>
        <historyPanel v-if="desk.rightTab === 'history'" :steps="timelineHistory" @jump="jumpHistory" @clear="clearHistory" />
        <propertyPanel
          v-if="desk.rightTab === 'inspector'"
          class="propertyPane"
          :clip="selectedClip ?? null"
          :hasPrevious="hasPrecedingClip"
          :busy="busy"
          @update-speed="timeline.setSpeed(selectedClip!.id, $event)"
          @update-volume="timeline.setVolume(selectedClip!.id, $event)"
          @update-fade="onUpdateFade"
          @update-transition="onUpdateTransition"
          @update-transform="onUpdateTransform"
          @update-filter="timeline.setFilter(selectedClip!.id, $event)"
          @update-crop="timeline.setCrop(selectedClip!.id, $event)"
          @send-to-canvas="sendSelectedToCanvas()"
          @update-text="onUpdateText"
          @update-range="onUpdateRange"
          @remove-clip="timeline.removeClip($event)"
          @split="timeline.splitSelected()"
          @openOriginalScene="openOriginalScene"
          @generate-subtitles="onGenerateSubtitles" />
        </section>
      </div>

      <div v-show="desk.panels.timeline" class="timelineArea">
        <div class="toolbar" role="toolbar" aria-label="剪辑工具">
          <el-tooltip :content="translate('选择')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" @click="timeline.clearSelection()"><icon-pointer :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('切割（Cmd/Ctrl+K）')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="!selectedClip" @click="onSplit"><icon-scissors :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('变速')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" @click="openInspector"><icon-gauge :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('剪沉默')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="!canSilenceEdit" @click="onSilenceEdit('tighten')"><icon-eraser :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('加速停顿')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="!canSilenceEdit" @click="onSilenceEdit('speedUp')"><icon-player-skip-forward :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('字幕')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="!selectedClip || (selectedClip.kind !== 'video' && selectedClip.kind !== 'audio')" @click="onGenerateSubtitles"><icon-subtitles :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('调色')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" @click="openInspector"><icon-palette :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('配音')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" @click="openInspector"><icon-microphone :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('删除（Delete）')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="!selectedClip" @click="timeline.removeSelected()"><icon-trash :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('分离音频（音画联动）')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="!canDetachAudio" :aria-label="translate('分离音频')" @click="onDetachAudio"><icon-music :size="16" /></el-button>
          </el-tooltip>
          <span class="toolbarDivider" aria-hidden="true" />
          <el-tooltip :content="recording ? translate('停止录制') : translate('录制旁白')" placement="top" :showArrow="false">
            <el-button class="toolButton recordButton" :class="{ recording }" text size="small" :aria-label="recording ? translate('停止录制') : translate('录制旁白')" :aria-pressed="recording" :disabled="!timeline.ready.value" @click="toggleVoiceRecord">
              <icon-microphone :size="16" />
            </el-button>
          </el-tooltip>
          <el-tooltip :content="playing ? translate('暂停') : translate('播放')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :aria-label="playing ? translate('暂停') : translate('播放')" @click="setPlaying(!playing)">
              <component :is="playing ? IconPlayerPause : IconPlayerPlay" :size="16" />
            </el-button>
          </el-tooltip>
          <span class="toolbarTime">{{ formatTime(playhead) }}</span>
          <span class="toolbarSpacer" />
          <el-tooltip :content="translate('缩小时间线')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="pps <= minPps" :aria-label="translate('缩小时间线')" @click="zoomTimeline(-1)"><icon-zoom-out :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('放大时间线')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :disabled="pps >= maxPps" :aria-label="translate('放大时间线')" @click="zoomTimeline(1)"><icon-zoom-in :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="translate('适配视图')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :aria-label="translate('适配视图')" @click="fitTimeline"><icon-arrows-horizontal :size="16" /></el-button>
          </el-tooltip>
          <el-tooltip :content="subtitleVisible ? translate('隐藏字幕') : translate('显示字幕')" placement="top" :showArrow="false">
            <el-button class="toolButton ccButton" :class="{ ccOff: !subtitleVisible }" text size="small" :aria-label="translate('字幕开关')" :aria-pressed="subtitleVisible" :disabled="!subtitleTrack" @click="toggleSubtitles">CC</el-button>
          </el-tooltip>
          <el-tooltip :content="translate('全屏预览')" placement="top" :showArrow="false">
            <el-button class="toolButton" text size="small" :aria-label="translate('全屏预览')" @click="previewRef?.toggleFullscreen()"><icon-maximize :size="16" /></el-button>
          </el-tooltip>
          <el-popover trigger="click" placement="top-end" :width="176" popper-class="deskPanelPopper">
            <template #reference>
              <button class="toolButton ratioButton" type="button" :aria-label="translate('画幅比例')" :title="translate('画幅比例')">{{ ratioLabel }}</button>
            </template>
            <div class="panelList">
              <button v-for="item in ratioOptions" :key="item.label" class="panelRow" type="button" :aria-pressed="item.label === ratioLabel" @click="onRatio(item.width, item.height)">
                <span>{{ item.label }}</span><em v-if="item.label === ratioLabel" class="panelDot" aria-hidden="true" />
              </button>
            </div>
          </el-popover>
          <el-popover trigger="click" placement="top-end" :width="128" popper-class="deskPanelPopper">
            <template #reference>
              <button class="toolButton ratioButton" type="button" :aria-label="translate('帧率')" :title="translate('帧率')">{{ project.fps }}p</button>
            </template>
            <div class="panelList">
              <button v-for="fps in fpsOptions" :key="fps" class="panelRow" type="button" :aria-pressed="fps === project.fps" @click="onFps(fps)">
                <span>{{ fps }}</span><em v-if="fps === project.fps" class="panelDot" aria-hidden="true" />
              </button>
            </div>
          </el-popover>
        </div>

        <div class="timelineScroll" ref="timelineScrollRef" @dragover.prevent @drop.prevent="onDrop">
          <div ref="timelineInnerRef" class="timelineInner" :style="{ width: `${trackGutter + contentWidth}px` }">
            <timelineRuler :duration="duration" :pixels-per-second="pps" :gutter="trackGutter" @seek="seek" />
            <trackRow
              v-for="track in tracks"
              :key="track.id"
              :track="track"
              :directory="directory"
              :selected-clip-id="selection?.clipId ?? null"
              :pixels-per-second="pps"
              :content-width="contentWidth"
              @select-clip="timeline.select(track.id, $event)"
              @move-clip="onMoveClip"
              @edit-text="editText"
              @toggle-hidden="timeline.toggleTrackHidden($event)"
              @toggle-muted="timeline.toggleTrackMuted($event)"
              @remove-track="timeline.removeTrack($event)"
              @add-text-clip="timeline.addTextClip(track.type)"
              @seek="seek" />
            <div class="playheadLine" :style="{ left: `${playheadLeft}px` }">
              <div class="playheadHandle" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <section v-if="openFilmUrl" class="embeddedEditor" :aria-label="translate('剪辑工作区')">
      <div class="studioTransfer">
        <el-button v-if="studioDraft" size="small" :disabled="openFilmLoading" @click="requestStudio('importDraft', { draft: studioDraft })">{{ translate('加入成片草稿') }}</el-button>
        <el-button v-if="canvasDraftReady" size="small" :loading="canvasDraftSending" @click="sendCanvasDraft">{{ translate('把画布成片发送到 OpenFilm') }}</el-button>
        <el-button text size="small" @click="showLegacyTimeline">{{ translate('旧版时间线') }}</el-button>
        <el-button v-if="studioClipUndo" size="small" @click="undoStudioClipEdit">{{ translate('撤销片段修改') }}</el-button>
        <span v-if="!studioEditorReady" role="status">{{ translate(studioEditorSlow ? '剪辑编辑器加载时间较长' : '正在加载剪辑时间线…') }}</span>
        <el-button v-if="studioEditorSlow" text size="small" :disabled="openFilmLoading" @click="openStudio()">{{ translate('重新加载剪辑编辑器') }}</el-button>
        <el-button :loading="openFilmLoading && !studioClipId" :disabled="openFilmLoading" @click="requestStudio('listVideos')">{{ translate('读取剪辑视频片段') }}</el-button>
        <el-select v-if="studioClips.length" v-model="studioClipId" :disabled="openFilmLoading" :placeholder="translate('选择视频片段')" style="width: 260px">
          <el-option v-for="clip in studioClips" :key="clip.id" :value="clip.id" :label="`${clip.name} · ${clip.at} s`" />
        </el-select>
        <el-button v-if="studioSelectedId || studioClips.length" :disabled="!(studioClipId || studioSelectedId) || openFilmLoading" @click="requestStudio('copyVideo', { clipId: studioClipId || studioSelectedId })">{{ translate('发送原素材到画布') }}</el-button>
        <el-button v-if="studioSelectedId || studioClips.length" :disabled="!(studioClipId || studioSelectedId) || openFilmLoading" @click="requestStudio('renderVideo', { clipId: studioClipId || studioSelectedId })">{{ translate('渲染片段并发送到画布') }}</el-button>
        <el-button v-if="studioSelectedIds.length || studioRange || studioRegion" :loading="capturingRegion" @click="referStudioSelection()">{{ translate('将选区加入 Agent 草稿') }}</el-button>
        <el-button v-if="studioRegion" @click="cancelStudioRegion">{{ translate('取消框选') }}</el-button>
        <el-button v-if="studioRegion" @click="referStudioSelection(false)">{{ translate('仅将选区信息加入 Agent 草稿') }}</el-button>
        <span v-if="studioRegion">{{ translate('已框选画面') }} · {{ studioRegion.time.toFixed(2) }} s</span>
        <el-button v-if="studioRange" :disabled="openFilmLoading" @click="renderStudioRange">{{ translate('渲染选区并发送到画布') }}</el-button>
        <span v-if="studioRange">{{ translate('选中时间范围') }} {{ studioRange.start.toFixed(2) }}–{{ studioRange.end.toFixed(2) }} s</span>
      </div>
      <frameAnnotation v-if="studioSnapshot" :frame="studioSnapshot.frame" preselected initialTool="brush" @cancel="cancelStudioRegion" @save="saveStudioAnnotation" />
      <iframe :key="`${openFilmUrl}:${studioFrameRevision}`" ref="studioFrame" :src="openFilmUrl" :title="translate('时间线编辑器')" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" referrerpolicy="no-referrer" class="editorFrame" />
    </section>
    <templateDialog v-if="marketTemplate" v-model="marketTemplateVisible" :directory="directory" :assets="assets" :busy="busy"
      :initialTemplate="marketTemplate" :initialTheme="marketTheme" :importFiles="timeline.importFiles" :saveVideo="timeline.appendCanvasVideo" @closed="marketTemplate = undefined" />
    <lyricSceneDialog v-if="originalScene" :scene="originalScene.scene" :filmScene="originalScene.filmScene"
      :readOnly="originalScene.expected.workflow === 'filmWorkflow'" :phase="originalScene.phase" :error="originalScene.error"
      :busy="busy" :canReferFilmScene="!!explainShotDraft" @close="closeOriginalScene" @save="saveLyricScene"
      @referFilmScene="referFilmScene" @applyFilmScene="applyFilmScene" />
    <exportDialog v-model="exportVisible" :directory="directory" :project="project" :duration="duration" />
  </section>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onActivated, onDeactivated, onMounted, onScopeDispose, reactive, ref, shallowRef, watch } from "vue";
import type { VideoCodingPlan } from "./videoCodingImport";
import lyricSceneDialog, { type FilmScene, type LyricScene, type LyricScenePhase } from "./components/lyricSceneDialog.vue";
import { ElButton, ElInput, ElMessage, ElMessageBox, ElOption, ElPopover, ElSelect, ElTooltip } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import http from "@/lib/http";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { exportTimeline } from "./timelineExport";
import templateDialog from "./components/templateDialog.vue";
import { caseThemes, templateCatalog, type CaseThemeId, type TemplateStructure } from "@lumo/server/templateCatalog";
import {
  IconArrowBackUp,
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

type StudioClipTransfer = { inPoint: number; outPoint: number; speed: number; volume: number; fadeIn?: number; fadeOut?: number };
type StudioVideo = { path: string; name: string; mimeType: string };
type StudioClip = { id: string; name: string; at: number };
type StudioClipField = "volume" | "speed" | "time" | "disabled";
type StudioClipValue = boolean | number | [number, number] | null;
type StudioClipEdit = { clipId: string; field: StudioClipField; value: StudioClipValue; previousValue: StudioClipValue };
type OpenFilmMessage = { requestId: string; regionPng?: string; clipEdit?: StudioClipEdit; url?: string; error?: string; clips?: StudioClip[]; video?: StudioVideo };
type StudioAction = "open" | "listVideos" | "copyVideo" | "renderVideo" | "renderRange" | "importDraft" | "importLegacy" | "setClipProperty" | "captureRegion";

const props = defineProps<{ directory: string; openFilmAvailable?: boolean; canvasKey?: string }>();
const emit = defineEmits<{ sendToCanvas: [video?: StudioVideo, directory?: string, canvasKey?: string] }>();

const workspaceStore = useWorkspaceStore();
const explainShotDraft = inject<(text: string) => void>("explainShotDraft");
const router = useRouter();
const studioHost = window as Window & {
  lumoRequestOpenFilm?: (message: { directory: string; requestId: string; action: StudioAction; videoPath?: string; clipTiming?: StudioClipTransfer; clipId?: string; draft?: FilmImportDraft; overlayAt?: number; projectId?: string; field?: StudioClipField; value?: StudioClipValue; expectedValue?: StudioClipValue; region?: StudioRegion; range?: StudioTimeRange }) => void;
};
const openFilmAvailable = computed(() => props.openFilmAvailable === true && Boolean(studioHost.lumoRequestOpenFilm));
const openFilmLoading = ref(false);
const preparingLegacyImport = ref(false);
let legacyImportAttempt: symbol | undefined;
const openFilmUrl = ref("");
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
type StudioTimeRange = { start: number; end: number };
const studioRange = ref<StudioTimeRange>();
type StudioRegion = { time: number; box: { x: number; y: number; w: number; h: number }; stage: { w: number; h: number }; clipIds: string[] };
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
type StudioHostRequest = Parameters<NonNullable<typeof studioHost.lumoRequestOpenFilm>>[0];
const pendingStudioResponses = new Set<() => void>();
function awaitStudioResponse(request: Omit<StudioHostRequest, "directory" | "requestId">, timeout: number) {
  const send = studioHost.lumoRequestOpenFilm;
  if (!openFilmAvailable.value || !send || workspaceStore.project?.directory !== props.directory) throw new Error("剪辑项目已切换");
  const directory = props.directory;
  const requestId = crypto.randomUUID();
  return new Promise<OpenFilmMessage>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("lumo:open-film-studio", receive);
      pendingStudioResponses.delete(cancel);
    };
    const cancel = () => { cleanup(); reject(new Error("剪辑项目已切换")); };
    function receive(event: Event) {
      const result = (event as CustomEvent<OpenFilmMessage>).detail;
      if (result?.requestId !== requestId) return;
      if (workspaceStore.project?.directory !== directory || props.directory !== directory) return cancel();
      cleanup();
      resolve(result);
    }
    const timer = setTimeout(() => { cleanup(); reject(new Error("剪辑编辑器请求超时")); }, timeout);
    pendingStudioResponses.add(cancel);
    window.addEventListener("lumo:open-film-studio", receive);
    try { send({ ...request, directory, requestId }); }
    catch (error) { cleanup(); reject(error); }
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
  for (const cancel of pendingStudioResponses) cancel();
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
    openFilmUrl.value = result.url;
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
    openFilmUrl.value = result.url;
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
// 适配层在服务端（/api/filmWorkflow/openFilmDraft），这里只负责探测有没有画布工程、把草稿交给 Studio 通道。
const canvasDraftAvailable = ref(false);
const canvasDraftSending = ref(false);

async function probeCanvasDraft() {
  const directory = props.directory;
  if (!directory || workspaceStore.project?.directory !== directory) { canvasDraftAvailable.value = false; return; }
  try {
    await http<unknown>({ method: "POST", url: "/api/filmWorkflow/get", data: { directory } });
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
      draft = await http({ method: "POST", url: "/api/filmWorkflow/openFilmDraft", data: { directory } });
    } catch (error) {
      if (!timelineHasClips.value) throw error;
      draft = await http({ method: "POST", url: "/api/filmWorkflow/openFilmDraft", data: { directory, source: "timeline" } });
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
    studioHost.lumoRequestOpenFilm?.({ directory, requestId, action, ...options });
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

type LyricVersion = { versionId: string; parentVersionId?: string; scenes: LyricScene[]; renderPlan?: VideoCodingPlan };
type FilmVersion = {
  versionId: string;
  renderPlan: VideoCodingPlan;
  shots: (Omit<FilmScene, "script"> & { lineIds: string[] })[];
  script: FilmScene["script"];
};
type OriginalScene = {
  directory: string;
  clipId: string;
  assetPath: string;
  expected: NonNullable<TimelineClip["videoCodingSource"]>;
  controller: AbortController;
  phase: LyricScenePhase;
  scene?: LyricScene;
  filmScene?: FilmScene;
  error: string;
};
const originalScene = shallowRef<OriginalScene>();

function closeOriginalScene() {
  originalScene.value?.controller.abort();
  originalScene.value = undefined;
}

function isCurrentOriginalScene(edit: OriginalScene) {
  const clip = selectedClip.value;
  const source = clip?.videoCodingSource;
  const { expected, directory } = edit;
  return originalScene.value === edit && !edit.controller.signal.aborted && !openFilmUrl.value
    && props.directory === directory && workspaceStore.project?.directory === directory
    && clip?.id === edit.clipId && clip.kind === "video" && clip.source === edit.assetPath && source?.workflow === expected.workflow
    && source.versionId === expected.versionId && source.sceneId === expected.sceneId && source.sceneRevision === expected.sceneRevision;
}

watch([() => props.directory, () => workspaceStore.project?.directory, openFilmUrl], closeOriginalScene, { flush: "sync" });
watch(() => originalScene.value && isCurrentOriginalScene(originalScene.value), current => {
  if (!current && originalScene.value?.phase !== "applying") closeOriginalScene();
}, { flush: "sync" });
onDeactivated(closeOriginalScene);
onScopeDispose(closeOriginalScene);

async function openOriginalScene() {
  const clip = selectedClip.value;
  const directory = props.directory;
  const source = clip?.videoCodingSource;
  if (originalScene.value || busy.value || !timeline.ready.value || openFilmUrl.value
    || !directory || workspaceStore.project?.directory !== directory || clip?.kind !== "video" || !source) return;
  const edit = reactive<OriginalScene>({
    directory, clipId: clip.id, assetPath: clip.source, expected: { ...source },
    controller: new AbortController(), phase: "loading", error: "",
  });
  originalScene.value = edit;
  const { workflow, versionId, sceneId, sceneRevision } = edit.expected;
  const url = workflow === "lyricMv" ? "/api/lyricMv/getVersion" : "/api/filmWorkflow/getVersion";
  try {
    const version = await http<LyricVersion | FilmVersion>({
      method: "POST", url, data: { directory, versionId }, signal: edit.controller.signal,
    });
    if (!isCurrentOriginalScene(edit)) return;
    const plan = version.renderPlan;
    const rendered = plan?.video.find(item => item.sceneId === sceneId && item.sceneRevision === sceneRevision);
    if (!plan || version.versionId !== versionId || plan.versionId !== versionId || plan.source !== workflow || rendered?.asset?.path !== edit.assetPath) {
      throw new Error(translate("无法匹配原场景"));
    }
    if (workflow === "lyricMv" && "scenes" in version) {
      edit.scene = version.scenes.find(item => item.id === sceneId);
      if (edit.scene) return;
    }
    if (workflow === "filmWorkflow" && "shots" in version) {
      const shot = version.shots.find(item => item.id === sceneId);
      if (shot) {
        edit.filmScene = { ...shot, script: version.script.filter(line => shot.lineIds.includes(line.id)) };
        return;
      }
    }
    throw new Error(translate("无法匹配原场景"));
  } catch (error) {
    if (isCurrentOriginalScene(edit)) edit.error = error instanceof Error ? error.message : translate("读取原场景失败");
  } finally {
    if (isCurrentOriginalScene(edit)) edit.phase = "editing";
  }
}

function referFilmScene() {
  const scene = originalScene.value;
  if (!explainShotDraft || !timelineActive.value || !scene?.filmScene || scene.phase !== "editing"
    || scene.expected.workflow !== "filmWorkflow" || !isCurrentOriginalScene(scene)) return;
  const { versionId, sceneId, sceneRevision } = scene.expected;
  explainShotDraft(`${translate("请帮我细改以下科普镜头")}\n${JSON.stringify({ versionId, sceneId, sceneRevision })}`);
  closeOriginalScene();
}

async function applyFilmScene() {
  const edit = originalScene.value;
  if (edit?.expected.workflow !== "filmWorkflow" || !edit.filmScene || edit.phase !== "editing" || busy.value || !isCurrentOriginalScene(edit)) return;
  const { directory, expected, clipId, controller } = edit;
  edit.phase = "loading";
  edit.error = "";
  try {
    const current = await http<{ export?: { renderPlan?: VideoCodingPlan } }>({
      method: "POST", url: "/api/filmWorkflow/get", data: { directory }, signal: controller.signal,
    });
    if (!isCurrentOriginalScene(edit)) return;
    const versionId = current.export?.renderPlan?.versionId;
    if (!versionId) throw new Error(translate("请先导出包含该镜头的新版科普成片"));
    const version = await http<FilmVersion>({
      method: "POST", url: "/api/filmWorkflow/getVersion", data: { directory, versionId }, signal: controller.signal,
    });
    if (!isCurrentOriginalScene(edit)) return;
    const plan = version.renderPlan;
    const replacement = plan?.video.find(item => item.sceneId === expected.sceneId);
    if (!plan || plan.versionId !== versionId || version.versionId !== versionId || replacement?.status !== "ready" || !replacement.asset) {
      throw new Error(translate("当前成片没有此镜头的可用版本"));
    }
    if (replacement.sceneRevision === expected.sceneRevision && replacement.asset.path === edit.assetPath) {
      throw new Error(translate("当前成片中的镜头没有变化"));
    }
    edit.phase = "applying";
    await timeline.replaceVideoCodingScene(clipId, expected, plan);
    if (originalScene.value === edit) {
      closeOriginalScene();
      ElMessage.success(translate("已应用新版科普镜头"));
    }
  } catch (error) {
    if (originalScene.value !== edit) return;
    if (!isCurrentOriginalScene(edit)) { closeOriginalScene(); return; }
    edit.error = error instanceof Error ? error.message : translate("更新科普场景失败");
    edit.phase = "editing";
  }
}

async function saveLyricScene(text: string) {
  const edit = originalScene.value;
  if (edit?.expected.workflow !== "lyricMv" || !edit.scene || edit.phase !== "editing"
    || text === edit.scene.text || text.length > 2000 || busy.value || !isCurrentOriginalScene(edit)) return;
  const { clipId, directory, expected, controller } = edit;
  const { versionId, sceneId } = expected;
  edit.phase = "rendering";
  edit.error = "";
  try {
    const version = await http<LyricVersion>({
      method: "POST", url: "/api/lyricMv/editScene", data: { directory, versionId, sceneId, text }, signal: controller.signal, timeout: 610_000,
    });
    if (!isCurrentOriginalScene(edit)) return;
    const plan = version.renderPlan;
    if (!plan || version.parentVersionId !== versionId || version.versionId === versionId || plan.versionId !== version.versionId) {
      throw new Error(translate("新版歌词场景的渲染计划无效"));
    }
    edit.phase = "applying";
    await timeline.replaceVideoCodingScene(clipId, expected, plan);
    if (originalScene.value === edit) {
      closeOriginalScene();
      ElMessage.success(translate("已应用新版歌词场景"));
    }
  } catch (error) {
    if (originalScene.value !== edit) return;
    if (!isCurrentOriginalScene(edit)) { closeOriginalScene(); return; }
    edit.error = error instanceof Error ? error.message : translate("更新歌词场景失败");
    edit.phase = "editing";
  }
}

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
  if (!active || !available || !ready || openFilmUrl.value || legacyTimelineSelected.value || openFilmLoading.value) return;
  // 旧工程先显示已有素材和轨道，用户可使用原有入口打开内嵌编辑器或迁移。
  if (marketTemplateVisible.value || route.query.template || timeline.error.value || studioDraft.value || assets.value.length || tracks.value.some(track => track.clips.length)) return;
  openStudio();
}, { flush: "post" });
onMounted(() => { void loadDeskLayout(); void timeline.load(); void loadEffects(); });
onScopeDispose(() => timeline.dispose());

const savingAgentEdit = ref(false);
function embeddedTimelineAvailable() {
  return timelineActive.value && timeline.ready.value && !timeline.error.value && !openFilmUrl.value && !openFilmLoading.value;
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

defineExpose({ flushSave: timeline.flushSave, ready: timeline.ready, appendCanvasVideo: timeline.appendCanvasVideo, getTemplateTimeline: () => timeline, getSelectedVideo, openStudio, sendProjectVideo, setStudioClipProperty, studioEditAvailable, embeddedTimelineAvailable, callEmbeddedTimeline, canAnnotate, annotateSelection });
</script>

<style scoped lang="scss">
.effectForm { display: grid; align-content: start; gap: 8px; padding: 10px; }
.effectSummary { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
.timelinePanel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  overflow: hidden;
  container: timelineWorkspace / inline-size;
  background: var(--el-bg-color);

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
    background: var(--el-bg-color);

    .studioTransfer {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 6px 10px;
      border-bottom: 1px solid var(--el-border-color-lighter);
    }

    .editorFrame {
      display: block;
      flex: 1;
      width: 100%;
      min-height: 0;
      border: 0;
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
        font-size: 13px;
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
        font-size: 12px;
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
        em { margin-left: 4px; padding: 0 4px; color: var(--el-text-color-placeholder); font-size: 10px; font-style: normal; background: var(--el-fill-color-dark); border-radius: var(--ui-radius-small); }
      }

      .paneTitle { padding: 0 4px 0 8px; color: var(--el-text-color-secondary); font-size: 12px; }
      .paneSource { flex: 1; min-width: 0; padding-right: 8px; overflow: hidden; color: var(--el-text-color-placeholder); font-size: 11.5px; font-style: normal; text-align: end; white-space: nowrap; text-overflow: ellipsis; }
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

    .paneEmpty { margin: 0; padding: 14px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }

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
        border-radius: 2px;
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

      .libraryPreviewName { margin: 0; color: var(--el-text-color-primary); font-size: 17px; font-weight: 700; }
      .libraryPreviewSummary { margin: 0; color: var(--el-text-color-regular); font-size: 12.5px; line-height: 1.65; }
      .libraryPreviewHint { margin: 0; color: var(--el-text-color-placeholder); font-size: 11.5px; line-height: 1.6; }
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
          font-size: 11px;
          font-weight: 700;
          letter-spacing: .02em;

          &.ccOff { color: var(--el-text-color-disabled); text-decoration: line-through; }
        }

        .recordButton.recording { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }

        .ratioButton {
          width: auto;
          min-width: 26px;
          padding: 0 6px;
          font-size: 12px;
          font-variant-numeric: tabular-nums;
        }

        .toolbarDivider { flex: 0 0 1px; height: 16px; margin: 0 6px; background: var(--el-border-color-lighter); }
        .toolbarTime { flex: 0 0 auto; color: var(--el-text-color-regular); font-size: 12px; font-variant-numeric: tabular-nums; }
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

  .menuTitle { margin: 2px 4px 6px; color: var(--el-text-color-secondary); font-size: 12px; }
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
    font-size: 13px;
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius-small);
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-fill-color-light); }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }
    span { flex: 1; min-width: 0; }
  }

  .panelDot { flex: 0 0 auto; width: 6px; height: 6px; background: var(--el-color-primary); border-radius: 50%; }

  .presetChips { display: flex; flex-wrap: wrap; gap: 6px; }
  .presetChip {
    padding: 5px 10px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 12px;
    background: var(--el-fill-color-lighter);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius-small);
    cursor: pointer;

    &:hover { border-color: var(--el-border-color); }
    &.on { color: var(--el-color-primary); background: var(--el-color-primary-light-9); border-color: var(--el-color-primary-light-7); }
  }
}
</style>
