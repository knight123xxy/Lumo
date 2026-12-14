<template>
  <div class="messageInput" :class="{ draggingAttachments, voiceActive }" @dragenter.capture="dragEnterAttachments" @dragover.capture="dragOverAttachments" @dragleave.capture="dragLeaveAttachments" @drop.capture="dropAttachments">
    <div v-if="draggingAttachments" class="attachmentDropHint" role="status">
      <icon-paperclip :size="20" aria-hidden="true" />
      <span>松开添加附件</span>
      <small>{{ translate('图片、视频、音频、文档或代码文件') }}</small>
    </div>
    <div v-if="editingId" class="editingBanner"><span>编辑消息</span><el-button text size="small" :disabled="running || submitting || voiceActive" @click="cancelEdit">取消</el-button></div>
    <div
      class="senderResizeHandle"
      role="separator"
      aria-orientation="horizontal"
      aria-label="调整输入框高度"
      aria-valuemin="44"
      :aria-valuemax="senderMaxHeight"
      :aria-valuenow="senderHeight"
      tabindex="0"
      title="拖动调整输入框高度"
      @focus="senderHeight = sender?.chatElement.rollBox.clientHeight ?? 44"
      @pointerdown="startSenderResize"
      @pointermove="moveSenderResize"
      @pointerup="stopSenderResize"
      @pointercancel="stopSenderResize"
      @lostpointercapture="stopSenderResize"
      @keydown.up.prevent="setSenderHeight((sender?.chatElement.rollBox.clientHeight ?? 44) + 16)"
      @keydown.down.prevent="setSenderHeight((sender?.chatElement.rollBox.clientHeight ?? 44) - 16)" />
    <div v-if="generationReferences.length" class="referenceList" role="list" :aria-label="translate('图片参考')">
      <span v-for="(item, index) in generationReferences" :key="item.name + index" class="referenceChip" role="listitem">
        {{ item.name }}
        <button type="button" :aria-label="translate('移除参考图')" @click="generationReferences.splice(index, 1)">×</button>
      </span>
    </div>
    <attachmentList v-if="draftAttachments.length" class="draftAttachments" :attachments="draftAttachments" :directory="directory" removable restorable :disabled="locked" @remove="draftAttachments.splice($event, 1)" @restore="restoreTextAttachment" />
    <!-- 生成模式工具条：上传 / 预设提示词（都在输入框上方一行，不侵占输入框主体） -->
    <div v-if="composerMode !== 'agent' && !editingId" class="genToolbar" role="toolbar" :aria-label="translate('生成工具')">
      <el-popover v-model:visible="uploadMenuOpen" trigger="click" placement="top-start" :width="212" :showArrow="false" :disabled="locked">
        <template #reference>
          <button class="genToolButton" type="button" :disabled="locked" :aria-expanded="uploadMenuOpen" :aria-label="translate('上传')">
            <icon-plus :size="15" aria-hidden="true" /><span>{{ translate('上传') }}</span><icon-chevron-down :size="12" aria-hidden="true" />
          </button>
        </template>
        <div class="genMenu" role="menu" :aria-label="translate('上传')">
          <button class="genMenuItem" type="button" role="menuitem" @click="chooseGenerationUpload">
            <icon-paperclip :size="15" aria-hidden="true" /><span>{{ translate('本地上传') }}</span>
          </button>
          <button class="genMenuItem" type="button" role="menuitem" @click="chooseAssetLibraryUpload">
            <icon-photo :size="15" aria-hidden="true" /><span>{{ translate('资产库上传') }}</span><em>{{ translate('下版支持') }}</em>
          </button>
        </div>
      </el-popover>
      <button class="genToolButton" type="button" :aria-label="translate('预设提示词')" @click="openPresetDialog">
        <icon-sparkles :size="15" aria-hidden="true" /><span>{{ translate('预设提示词') }}</span>
      </button>
      <!-- 常驻计费模式：一眼看出这次扣谁的钱；点击去设置切换 -->
      <button class="billingModeChip" :class="{ official: officialBilling }" type="button"
        :title="billingSourceDetail" :aria-label="`${translate('计费来源')}：${billingSourceLabel}`" @click="settingsPanelOpener?.('model')">
        <span class="billingModeDot" aria-hidden="true" />{{ billingSourceLabel }}
      </button>
    </div>
    <!-- 预设提示词弹窗：官方 / 我的 / 最近 + 搜索 + 卡片网格（点卡片填入并关闭） -->
    <el-dialog v-model="presetDialogOpen" :title="translate('预设提示词')" width="760px" align-center append-to-body class="presetDialog" @closed="presetQuery = ''">
      <div class="presetDialogBody">
        <div class="presetTabs" role="tablist" :aria-label="translate('提示词分类')">
          <button v-for="tab in presetTabs" :key="tab.id" class="presetTab" :class="{ on: presetTab === tab.id }" type="button" role="tab"
            :aria-selected="presetTab === tab.id" @click="presetTab = tab.id">{{ translate(tab.label) }}</button>
        </div>
        <label class="presetSearch">
          <icon-search :size="14" aria-hidden="true" />
          <input v-model="presetQuery" type="search" :placeholder="translate('搜索提示词')" :aria-label="translate('搜索提示词')" />
        </label>
        <template v-if="presetTab === 'official'">
          <div v-if="filteredPresets.length" class="presetGrid">
            <button v-for="preset in filteredPresets" :key="preset.label" class="presetCard" type="button" @click="applyPreset(preset.prompt)">
              <b>{{ translate(preset.label) }}</b>
              <em>{{ preset.prompt }}</em>
            </button>
          </div>
          <p v-else class="presetEmpty">{{ translate('没有匹配的提示词') }}</p>
        </template>
        <p v-else class="presetEmpty">{{ translate('「我的提示词」与「最近使用」后续支持') }}</p>
      </div>
      <template #footer>
        <el-button @click="presetDialogOpen = false">{{ translate('关闭') }}</el-button>
      </template>
    </el-dialog>
    <!-- task-80：选中风格只在输入区留一个名称标签；完整约束走隐藏 hint（并入 mediaHint），不再拼进 prompt。 -->
    <div v-if="composerStyle && !editingId" class="styleChipRow">
      <span class="styleChip" :title="translate('已应用设计风格：约束会作为隐藏提示传给模型')">
        <icon-palette :size="13" aria-hidden="true" />
        <span class="styleChipName">{{ composerStyleName || composerStyle }}</span>
        <button type="button" :aria-label="translate('移除设计风格')" :title="translate('移除设计风格')" @click="clearComposerStyle">×</button>
      </span>
    </div>
    <div class="senderInput" @pointerdown.capture="armVoiceInput" @contextmenu="voiceActive && $event.preventDefault()" @dragstart="voiceActive && $event.preventDefault()">
      <div ref="senderElement" class="senderEditor" @keydown.capture="handleSenderKeydown" @keyup="refreshDraftState" @input="refreshDraftState" @paste="refreshDraftState"></div>
      <div v-if="voiceActive" class="voiceOverlay" role="status" aria-live="polite">
        <div class="voiceFeedback">
          <span class="voiceWave" aria-hidden="true"><span v-for="(level, index) in voiceBars" :key="index" :style="{ height: `${3 + level * 21}px` }" /></span>
          <span>{{ voiceState === 'starting' ? '正在启动语音识别…' : voiceState === 'listening' ? '开始说话，松开结束' : '正在识别…' }}</span>
        </div>
        <div v-if="voiceText" class="voiceTranscript">{{ voiceText }}</div>
      </div>
    </div>
    <teleport v-for="target in draftMentionTargets" :key="target.key" :to="target.element"><mentionThumbnail v-bind="mentionThumbnailProps(target.mention)" :directory="directory"><icon-photo :size="14" /></mentionThumbnail></teleport>
    <mentionContent ref="draftMentionPreview" :mentions="draftMentions" :directory="directory" removable @remove="removeDraftMention" />
    <div class="senderActions">
      <div class="senderLeft">
      <recipeRail v-if="active && !editingId" part="start" class="railStart" :mode="composerMode" :styleId="composerStyle" :directory="directory"
        :canRegion="!!annotate?.region" :canRange="!!annotate?.range" :canSentence="!!annotate?.sentence"
        @update:mode="composerMode = $event" @update:styleId="applyComposerStyle"
        @skill="selectSkill" @annotate="startAnnotate" />
      <!-- 生成模式下不该出现文本模型选择器（产品反馈「还是文本模型」） -->
      <modelPopover v-if="composerMode === 'agent'" v-model="selectedModel" v-model:reasoningEffort="reasoningEffort" :active="active" :showReasoning="false" :disabled="disabled || running || submitting || voiceActive" />
      <el-popover v-else ref="mediaModelPopover" trigger="click" placement="top-start" :width="308" popperClass="mediaModelPopper" :disabled="locked">
        <template #reference>
          <button class="mediaModelButton" type="button" :disabled="locked" :aria-label="translate('生成模型')" :title="translate('选择生成模型')">
            <icon-photo v-if="generationType === 'image'" :size="15" aria-hidden="true" />
            <icon-movie v-else-if="generationType === 'video'" :size="15" aria-hidden="true" />
            <icon-microphone v-else :size="15" aria-hidden="true" />
            <span class="mediaModelName" :title="generationModel?.label">{{ modelShortName(generationModel) }}</span>
            <icon-chevron-down :size="12" aria-hidden="true" />
          </button>
        </template>
        <div class="mediaModelMenu" role="listbox" :aria-label="translate('生成模型')">
          <div class="menuHead"><span>{{ modelListTitle }}</span><em>{{ generationModels.length }}</em></div>
          <button v-for="item in generationModels" :key="`${item.providerId}/${item.modelId}`" class="mediaModelRow"
            :class="{ on: generationModel?.modelId === item.modelId && generationModel?.providerId === item.providerId }" type="button" role="option"
            :aria-selected="generationModel?.modelId === item.modelId" @click="pickGenerationModel(item)">
            <icon-photo v-if="item.type === 'image'" :size="16" aria-hidden="true" />
            <icon-movie v-else-if="item.type === 'video'" :size="16" aria-hidden="true" />
            <icon-microphone v-else :size="16" aria-hidden="true" />
            <span class="mediaModelText"><b>{{ item.label }}</b><em>{{ modelSpec(item) }}</em></span>
            <span v-if="item.providerId !== 'multiTenant'" class="mediaModelLocal" :title="translate('本地模型使用你自己的 Key，不扣 Lumo 积分')">{{ translate('本地 Key') }}</span>
            <span v-if="expensiveModel(item)" class="mediaModelExpensive" :title="translate('高价模型，按次/秒计费较高')">{{ translate('高价') }}</span>
            <span v-if="item.providerId === 'multiTenant'" class="mediaModelTag">{{ translate('Lumo 余额') }}</span>
          </button>
          <p v-if="!generationModels.length" class="mediaModelEmpty">{{ translate('没有可用的生成模型：请到设置 → 媒体模型配置') }}</p>
        </div>
      </el-popover>
      <el-popover v-if="composerMode !== 'agent'" v-model:visible="paramsOpen" trigger="click" placement="top-start" :width="336" popperClass="paramsPopper">
        <template #reference>
          <button class="paramsSummaryButton" type="button" :disabled="locked || !generationModel" :aria-expanded="paramsOpen" :aria-label="translate('生成参数')">
            <span>{{ paramsSummary }}</span><icon-chevron-down :size="12" aria-hidden="true" />
          </button>
        </template>
        <div class="paramsPanel" role="group" :aria-label="translate('生成参数')" @click.stop>
          <div v-if="modeParams.includes('size')" class="paramGroup"><span class="paramTitle">{{ translate('分辨率') }}<em class="paramCount">{{ supportedSizes.length }}/{{ genSizeOptions.length }}</em></span>
            <div class="paramChips"><button v-for="size in genSizeOptions" :key="size" class="paramChip" :class="{ on: genForm.size === size, off: chipDisabled(size, supportedSizes) }"
              :disabled="chipDisabled(size, supportedSizes)" :title="chipDisabled(size, supportedSizes) ? translate('当前模型不支持该选项') : undefined" type="button" @click="genForm.size = size">{{ size }}</button></div>
          </div>
          <div v-if="modeParams.includes('resolution')" class="paramGroup"><span class="paramTitle">{{ translate('分辨率') }}<em class="paramCount">{{ supportedResolutions.length }}/{{ genResolutionOptions.length }}</em></span>
            <div class="paramChips"><button v-for="resolution in genResolutionOptions" :key="resolution" class="paramChip" :class="{ on: genForm.resolution === resolution, off: chipDisabled(resolution, supportedResolutions) }"
              :disabled="chipDisabled(resolution, supportedResolutions)" :title="chipDisabled(resolution, supportedResolutions) ? translate('当前模型不支持该选项') : undefined" type="button" @click="genForm.resolution = resolution">{{ resolution }}</button></div>
          </div>
          <div v-if="modeParams.includes('ratio')" class="paramGroup"><span class="paramTitle">{{ translate('比例') }}<em class="paramCount">{{ supportedRatios.length }}/{{ genRatioOptions.length }}</em></span>
            <div class="paramChips"><button v-for="ratio in genRatioOptions" :key="ratio" class="paramChip ratio" :class="{ on: genForm.ratio === ratio, off: chipDisabled(ratio, supportedRatios) }"
              :disabled="chipDisabled(ratio, supportedRatios)" :title="chipDisabled(ratio, supportedRatios) ? translate('当前模型不支持该选项') : undefined" type="button" @click="genForm.ratio = ratio">
              <span class="ratioShape" :style="ratioShapeStyle(ratio)" aria-hidden="true" />{{ ratio }}
            </button></div>
          </div>
          <div v-if="modeParams.includes('duration')" class="paramGroup"><span class="paramTitle">{{ translate('时长') }}<em class="paramCount">{{ supportedDurations.length }}/{{ genDurationOptions.length }}</em></span>
            <div class="paramChips"><button v-for="duration in genDurationOptions" :key="duration" class="paramChip" :class="{ on: genForm.duration === duration, off: chipDisabled(duration, supportedDurations) }"
              :disabled="chipDisabled(duration, supportedDurations)" :title="chipDisabled(duration, supportedDurations) ? translate('当前模型不支持该选项') : undefined" type="button" @click="genForm.duration = duration">{{ duration }}s</button></div>
          </div>
          <div v-if="modeParams.includes('background')" class="paramGroup"><span class="paramTitle">{{ translate('背景') }}<em class="paramCount">{{ supportedBackgrounds.length }}/{{ backgroundOptions.length }}</em></span>
            <div class="paramChips"><button v-for="option in backgroundOptions" :key="option.value" class="paramChip" :class="{ on: genForm.background === option.value, off: !supportedBackgrounds.includes(option.value) }"
              :disabled="!supportedBackgrounds.includes(option.value)" :title="supportedBackgrounds.includes(option.value) ? undefined : translate('当前模型不支持该选项')" type="button" @click="genForm.background = option.value">{{ option.label }}</button></div>
          </div>
          <div v-if="modeParams.includes('voice') && (generationModel?.voices?.length ?? 0) > 0" class="paramGroup"><span class="paramTitle">{{ translate('音色') }}<em class="paramCount">{{ generationModel?.voices?.length ?? 0 }}</em></span>
            <div class="paramChips"><button v-for="voice in generationModel?.voices ?? []" :key="voice.voice" class="paramChip" :class="{ on: audioVoice === voice.voice }" type="button" @click="audioVoice = voice.voice">{{ voice.title }}</button></div>
          </div>
          <div v-if="modeParams.includes('speed')" class="paramGroup"><span class="paramTitle">{{ translate('语速') }}<em class="paramCount">{{ speechSpeeds.length }}/{{ speechSpeeds.length }}</em></span>
            <div class="paramChips"><button v-for="speed in speechSpeeds" :key="speed" class="paramChip" :class="{ on: genForm.speed === speed }" type="button" @click="genForm.speed = speed">{{ speed.toFixed(1) }}x</button></div>
          </div>
          <div v-if="modeParams.includes('format')" class="paramGroup"><span class="paramTitle">{{ translate('格式') }}<em class="paramCount">{{ supportedAudioFormats.length }}/{{ audioFormatOptions.length }}</em></span>
            <div class="paramChips"><button v-for="item in audioFormatOptions" :key="item" class="paramChip" :class="{ on: genForm.format === item, off: chipDisabled(item, supportedAudioFormats) }"
              :disabled="chipDisabled(item, supportedAudioFormats)" :title="chipDisabled(item, supportedAudioFormats) ? translate('当前模型不支持该选项') : undefined" type="button" @click="genForm.format = item">{{ audioFormatLabel(item) }}</button></div>
          </div>
          <div v-if="modeParams.includes('sampleRate')" class="paramGroup"><span class="paramTitle">{{ translate('采样率') }}<em class="paramCount">{{ supportedSampleRates.length }}/{{ audioSampleRateOptions.length }}</em></span>
            <div class="paramChips"><button v-for="item in audioSampleRateOptions" :key="item" class="paramChip" :class="{ on: genForm.sampleRate === item, off: chipDisabled(item, supportedSampleRates) }"
              :disabled="chipDisabled(item, supportedSampleRates)" :title="chipDisabled(item, supportedSampleRates) ? translate('当前模型不支持该选项') : undefined" type="button" @click="genForm.sampleRate = item">{{ item }}</button></div>
          </div>
          <div v-if="modeParams.includes('count')" class="paramGroup"><span class="paramTitle">{{ translate('生成数量') }}<em class="paramCount">{{ COUNT_OPTIONS.length }}/{{ COUNT_OPTIONS.length }}</em></span>
            <div class="paramChips"><button v-for="count in COUNT_OPTIONS" :key="count" class="paramChip" :class="{ on: genForm.count === count }" type="button" @click="genForm.count = count">{{ count }}{{ countUnit }}</button></div>
          </div>
        </div>
      </el-popover>
      </div>
      <div class="senderRight">
      <div class="senderRightIcons">
      <el-popover v-if="composerMode === 'agent'" v-model:visible="plusOpen" trigger="click" placement="top-start" :width="244" :showArrow="false" :disabled="locked">
        <template #reference>
          <el-button class="addMenuTrigger" text circle :disabled="locked" :aria-label="translate('添加内容')" :title="translate('添加内容')" :aria-expanded="plusOpen" aria-haspopup="menu" @mousedown.prevent><icon-plus :size="18" /></el-button>
        </template>
        <div class="addMenu" role="menu" :aria-label="translate('添加内容')">
          <button class="addMenuItem" type="button" role="menuitem" @click="chooseAttachment">
            <icon-paperclip :size="16" aria-hidden="true" />
            <span>{{ translate('上传附件') }}</span>
            <em>{{ translate('图片、视频、音频、文档') }}</em>
          </button>
          <button class="addMenuItem" type="button" role="menuitem" @mousedown.prevent @click="openResourceMenu('mention')">
            <icon-at :size="16" aria-hidden="true" />
            <span>{{ translate('引用素材或画布') }}</span>
            <em>@</em>
          </button>
          <button v-if="skillsAvailable !== false" class="addMenuItem" type="button" role="menuitem" @mousedown.prevent @click="openResourceMenu('skill')">
            <icon-sparkles :size="16" aria-hidden="true" />
            <span>{{ translate('使用技能') }}</span>
            <em>/</em>
          </button>
          <template v-if="workflows?.length">
            <div class="addMenuDivider" role="separator" />
            <button v-for="workflow in workflows" :key="workflow.id" class="addMenuItem" type="button" role="menuitem" @mousedown.prevent @click="runWorkflow(workflow)">
              <icon-sparkles :size="16" aria-hidden="true" />
              <span>{{ translate(workflow.label) }}</span>
            </button>
          </template>
        </div>
      </el-popover>
      <input ref="attachmentInput" type="file" :accept="attachmentAccept" multiple hidden :disabled="locked" @change="selectAttachments" />
      <!-- 图片模式的参考图入口：复用附件上传通道，但只收图片 -->
      <input ref="referenceInput" type="file" accept="image/*" multiple hidden :disabled="locked" @change="selectReferences" />
      <mentionMenu ref="mentionMenuRef" :directory="directory" :active="active" :disabled="locked || running || !directory" :query="mentionQuery" :editor="senderElement" :currentCanvasId="createCanvasContext?.()?.id" @open="captureMentionPosition" @select="insertMentions" @dismiss="mentionQuery = undefined" />
      <skillMenu ref="skillMenuRef" :directory="directory" :active="active" :disabled="locked || running || !directory" :query="skillQuery" :editor="senderElement" @select="selectSkill" @dismiss="skillQuery = undefined" />
      <contextUsagePopover v-if="contextUsage?.tokens != null" v-model:visible="contextMenuVisible" :usage="contextUsage" :stats="stats" :contextWindow="contextWindow" :disabled="voiceActive" />
      <recipeRail v-if="active && !editingId && composerMode === 'agent'" part="end" class="railEnd" :mode="composerMode" :styleId="composerStyle" :directory="directory"
        :canRegion="!!annotate?.region" :canRange="!!annotate?.range" :canSentence="!!annotate?.sentence"
        @update:mode="composerMode = $event" @update:styleId="applyComposerStyle"
        @skill="selectSkill" @annotate="startAnnotate" />
      <el-button v-if="composerMode === 'agent'" class="voiceButton" :class="{ voiceActive }" text circle :disabled="!voiceSupported || (!voiceActive && locked)" :aria-label="voiceButtonLabel" :aria-pressed="voiceActive" :title="voiceButtonLabel" @click="voiceActive ? cancelVoiceInput() : startVoiceInput()"><icon-microphone :size="18" /></el-button>
      </div>
      <!-- 一个按钮两种形态：Agent 运行中且没输入时是停止，一旦有输入立刻变回发送。 -->
      <el-button class="sendButton" :class="{ stopMode }" :type="stopMode ? 'default' : 'primary'" circle :disabled="locked && !stopMode" :aria-label="stopMode ? '停止生成' : sendLabel" :title="stopMode ? '停止生成' : sendTitle" @click="onPrimaryAction">
        <icon-player-stop-filled v-if="stopMode" :size="15" />
        <icon-arrow-up v-else :size="16" />
      </el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { locale, t, translate } from "@lumo/i18n/vue";
import { computed, inject, nextTick, onScopeDispose, reactive, ref, shallowRef, watch } from "vue";
import { IconArrowUp, IconAt, IconChevronDown, IconMicrophone, IconMovie, IconPaperclip, IconPhoto, IconPlayerStopFilled, IconPlus, IconSearch, IconSparkles } from "@tabler/icons-vue";
import { ElButton, ElDialog, ElMessage, ElMessageBox, ElPopover } from "element-plus";
import { getReadableFileMimeType, readableFileAccept } from "@lumo/server/documentFormats";
import { getMediaMimeType } from "@lumo/node-shared/mediaTypes";
import type { AgentContext, AgentMention, AgentStats } from "@lumo/server/agent/types";
import type { CanvasContext } from "@lumo/tool-canvas/runtime";
import modelPopover from "@/components/modelPopover.vue";
import skillMenu from "../skillMenu.vue";
import mentionMenu from "../mentionMenu.vue";
import mentionContent from "../mentionContent.vue";
import mentionThumbnail from "../mentionThumbnail.vue";
import { mentionName, mentionParts, mentionThumbnailProps } from "../mentionText";
import attachmentList from "../attachmentList.vue";
import { createPastedTextFile, readTextAttachment } from "../textAttachments";
import type { AgentAttachment, AgentMessage } from "../types";
import contextUsagePopover from "./contextUsage.vue";
import { buildStyleConstraint } from "@/pages/workspace/panels/timeline/stylePrompt";
import type { ProjectStyle } from "@/pages/workspace/panels/timeline/timelineTypes";
import recipeRail, { type ComposerMode } from "./recipeRail.vue";
import { getNodeModelIdentity, invalidateNodeModels, subscribeNodeModels, useNodeAi, type NodeMediaModel } from "@lumo/nodes-scaffold/nodeAi";
import { generalSettings } from "@/stores/settings";
import { publicWeb } from "@/stores/multiTenant";
import { desktopAccountUser } from "@/lib/lumoAccountService";
import { getDefaultModelKey } from "@/components/settings/panels/model/defaultModels";
import useVoiceInput from "./useVoiceInput";
import xSender, { type AnyTagProps } from "x-sender";
import "x-sender/lib/XSender.css";

const props = defineProps<{ active: boolean; disabled: boolean; busy: boolean; remoteRunning: boolean; stopping: boolean; submitting: boolean; deletingId?: string; directory?: string; contextUsage?: AgentContext; stats?: AgentStats; contextWindow: number }>();
const emit = defineEmits<{ submit: [mode?: "steer" | "followUp"]; stop: []; generated: [items: { path: string; mimeType: string; mediaType: string }[]] }>();
const composerMode = ref<ComposerMode>("agent");
const composerStyle = ref<string>("");
// 标注能力由宿主页面注入：能选区域、时间线区间或文字稿句子时才启用。
const annotate = inject<{ region?: () => void; range?: () => void; sentence?: () => void } | undefined>("agentAnnotate", undefined);
// 生成失败引导：宿主提供设置面板入口（appShell provide("openSettingsPanel")）。
const settingsPanelOpener = inject<((id?: string) => unknown) | undefined>("openSettingsPanel", undefined);
const selectedModel = defineModel<string>("selectedModel", { required: true });
const reasoningEffort = defineModel<string>("reasoningEffort", { required: true });
const editingId = defineModel<string>("editingId");
const generationVisible = computed(() => composerMode.value !== "agent" && !!props.directory && !editingId.value);
const recording = defineModel<boolean>("voiceActive", { default: false });
const restoringAttachment = defineModel<boolean>("restoringAttachment", { default: false });
const createCanvasContext = inject<(() => CanvasContext | undefined) | undefined>("canvas", undefined);
const draftAttachments = ref<AgentAttachment[]>([]);
const attachmentInput = ref<HTMLInputElement>();
const referenceInput = ref<HTMLInputElement>();
// 参考图只做「可见的入口 + 明确的能力边界」：当前 generateImage 通道没有接参考图上传，
// 因此提交时会明确告知不可用并取消，而不是静默忽略（产品明确要求不许假接受）。
const generationReferences = ref<{ name: string; mimeType: string }[]>([]);
function selectReferences(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  for (const file of files) {
    if (!file.type.startsWith("image/")) { ElMessage.warning(translate("参考图只支持图片文件")); continue; }
    if (generationReferences.value.length >= 4) { ElMessage.warning(translate("最多 4 张参考图")); break; }
    generationReferences.value.push({ name: file.name, mimeType: file.type });
  }
  console.debug("[generate] 参考图已选择", generationReferences.value.map(item => item.name));
}
const draggingAttachments = ref(false);
let attachmentDragDepth = 0;
const attachmentAccept = `image/*,video/*,audio/*,.flac,${readableFileAccept}`;
const draftMentions = ref<AgentMention[]>([]);
const draftMentionTargets = shallowRef<{ key: symbol; element: HTMLElement; mention: AgentMention }[]>([]);
const draftMentionPreview = ref<InstanceType<typeof mentionContent>>();
let editDraft: { model: AnyTagProps[][]; mentions: AgentMention[]; attachments: AgentAttachment[] } | undefined;
let sender: xSender | undefined;
const senderElement = ref<HTMLElement>();
const skillMenuRef = ref<InstanceType<typeof skillMenu>>();
const skillQuery = ref<string>();
const mentionMenuRef = ref<InstanceType<typeof mentionMenu>>();
const mentionQuery = ref<string>();
let mentionPosition: { node: ReturnType<xSender["getCurrentNode"]>; remove: number } | undefined;
let insertingMentions = false;
const senderHeight = ref(44);
const senderMaxHeight = ref(Math.max(44, window.innerHeight / 2));
let senderResize: { pointerId: number; y: number; height: number } | undefined;
const contextMenuVisible = ref(false);
const plusOpen = ref(false);
// task-73：技能全部移除后，「+」菜单不再显示「使用技能」；打开菜单时懒查一次技能列表。
const skillsAvailable = ref<boolean | null>(null);
watch(plusOpen, async open => {
  if (!open || skillsAvailable.value !== null) return;
  try {
    // 用 fetch（该组件不引 axios），失败时保持显示，避免误藏入口。
    const response = await fetch("/api/agent/skills?scope=user");
    const payload = await response.json() as { data?: unknown[] };
    skillsAvailable.value = Array.isArray(payload?.data) ? payload.data.length > 0 : true;
  } catch { skillsAvailable.value = true; }
});
const workflows = inject<{ id: string; label: string; run: () => void }[] | undefined>("agentWorkflows", undefined);
function runWorkflow(workflow: { run: () => void }) {
  plusOpen.value = false;
  workflow.run();
}
const running = computed(() => props.busy || props.remoteRunning);
// 输入框是否有内容：运行中为空才显示停止，有内容就是排队发送。
const hasDraft = ref(false);
const stopMode = computed(() => running.value && !hasDraft.value && !editingId.value);
function refreshDraftState() { hasDraft.value = (sender?.isEmpty(true) ?? true) === false || draftAttachments.value.length > 0; }
function onPrimaryAction() {
  if (stopMode.value) return emit("stop");
  submitDraft();
}
const locked = computed(() => props.disabled || props.submitting || props.stopping || props.deletingId !== undefined || restoringAttachment.value || voiceActive.value);
const sendLabel = computed(() => running.value ? "排队发送" : editingId.value ? "重发消息" : "发送消息");
const sendTitle = computed(() => running.value ? "排队发送，本轮完成后处理（Enter）；Ctrl/Cmd + Enter 引导当前任务" : `${sendLabel.value}（Enter）`);
const placeholder = computed(() => {
  if (composerMode.value === "image") return translate("描述你想生成的画面，@ 引用素材");
  if (composerMode.value === "video") return translate("描述你想生成的视频，@ 引用素材");
  if (composerMode.value === "audio") return translate("描述你想生成的对白或旁白，@ 引用素材");
  if (running.value) return translate("输入文字，Enter 排队，Ctrl/Cmd + Enter 引导…");
  return translate("随心输入，@ 引用素材，/ 使用技能…");
});
const { voiceSupported, voiceState, voiceText, voiceActive, voiceButtonLabel, voiceLevel, armVoiceInput, startVoiceInput, clearVoicePress, cancelVoiceInput } = useVoiceInput({
  getSender: () => sender,
  active: () => props.active,
  disabled: () => props.disabled,
  locked: () => locked.value,
  onStart() {
    mentionQuery.value = undefined;
    skillQuery.value = undefined;
    contextMenuVisible.value = false;
  },
});
const voiceBars = computed(() => [0.35, 0.65, 0.85, 1, 0.85, 0.65, 0.35].map(weight => voiceLevel.value * weight));
watch(voiceActive, value => { recording.value = value; }, { flush: "sync" });
watch([locale, placeholder], () => {
  if (!sender) return;
  sender.updateConfig({ placeholder: placeholder.value });
  sender.chatElement.richText.setAttribute("aria-label", translate("消息"));
  for (const line of sender.chatEditor.NODES) for (const tag of line.children) {
    if (tag.type === "Mention") tag.$el.setAttribute("aria-label", t`预览 ${tag.name}`);
  }
});
watch([locked, () => props.active], ([locked, active]) => {
  if (!active || locked) {
    resetAttachmentDrag();
    plusOpen.value = false;
  }
  if (!active || locked) sender?.disable();
  else sender?.enable();
});
watch(() => props.active, active => {
  if (!active) {
    contextMenuVisible.value = false;
    plusOpen.value = false;
  }
}, { flush: "sync" });
watch([running, () => draftAttachments.value.length], () => nextTick(refreshDraftState), { immediate: true });
watch(running, value => {
  if (!value) return;
  resetAttachmentDrag();
  mentionQuery.value = undefined;
  skillQuery.value = undefined;
  mentionPosition = undefined;
  plusOpen.value = false;
  mentionMenuRef.value?.closeMenu();
  skillMenuRef.value?.closeMenu();
});

// 生成模式：复用 mediaComposer 同一条通道（useNodeAi 的模型目录 / 报价 / generateImage|generateVideo），
// 但发生在同一个输入框里，不再并列第二套控件。
const ai = useNodeAi({});
const mediaModels = ref<NodeMediaModel[]>([]);
const generating = ref(false);
void (async () => {
  try {
    // 证据埋点：直接打一次原始响应，确认登录态下接口到底返回了几个模型。
    const raw = await fetch("/api/ai/media/models", { headers: { "x-lumo-workspace": "1" }, cache: "no-store" })
      .then(response => response.json()).catch(error => ({ code: -1, message: String(error) }));
    console.debug("[models] raw /api/ai/media/models", {
      code: raw?.code,
      count: Array.isArray(raw?.data) ? raw.data.length : null,
      byProvider: Array.isArray(raw?.data)
        ? raw.data.reduce((acc: Record<string, number>, item: { providerId?: string }) => {
            const key = item.providerId ?? "unknown";
            acc[key] = (acc[key] ?? 0) + 1;
            return acc;
          }, {})
        : null,
    });
    mediaModels.value = await ai.getMediaModels();
  } catch { mediaModels.value = []; }
  // 证据埋点：前端实际拿到的模型数与来源拆分。
  console.debug("[models] media", {
    total: mediaModels.value.length,
    platform: mediaModels.value.filter(model => model.providerId === "multiTenant").length,
    local: mediaModels.value.filter(model => model.providerId !== "multiTenant").length,
    byProvider: mediaModels.value.reduce((acc: Record<string, number>, model) => {
      acc[model.providerId] = (acc[model.providerId] ?? 0) + 1;
      return acc;
    }, {}),
  });
})();
// 生成模式对应的媒体模型类型（第四个模式 audio 复用同一条链路）。
// ACT: 只用渲染需要的结构子集，避免 providers 与 toolScaffold 两份 form-create Rule 声明的类型冲突。
type GenerationModel = {
  providerId: string; modelId: string; label: string; type: "image" | "video" | "audio";
  supportsPrice?: boolean; imageSizes?: string[]; imageRatios?: string[];
  durationResolutionMap?: { duration: number[]; resolution: string[] }[];
  voices?: { title: string; voice: string; sample?: string }[];
  audioFormats?: string[];
  audioSampleRates?: number[];
  rules?: unknown;
};
const generationType = computed<"image" | "video" | "audio">(() =>
  composerMode.value === "image" ? "image" : composerMode.value === "video" ? "video" : "audio");
// 订阅模型目录变化：设置里切换「显示我自己的渠道模型」或改 provider 后，列表立即刷新。
// 登录状态 / 平台模式切换后，服务端目录策略会变（本地 ↔ 平台+本地），立即让缓存失效重读。
watch([publicWeb, desktopAccountUser], () => { invalidateNodeModels("media"); });

const stopModelSubscription = subscribeNodeModels(type => {
  if (type !== "media") return;
  void (async () => { try { mediaModels.value = await ai.getMediaModels(undefined, true); } catch { /* 保留旧列表 */ } })();
});
onScopeDispose(stopModelSubscription);

// 高价模型阈值（产品拍板）：图片 >¥0.5/张、视频 >¥2/次 默认隐藏。
const expensiveThresholds = { image: 0.5, video: 2 } as const;
// 从平台模型 label（形如「Seedream 4.5 · 2.2 CNY/张」）解析单价与单位。
function modelPrice(model: GenerationModel): { amount: number; unit: string } | undefined {
  const match = /([\d.]+)\s*(?:CNY|¥|RMB)?\s*\/\s*([^\s，,·）)]+)/i.exec(model.label);
  if (!match) return undefined;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? { amount, unit: match[2] } : undefined;
}
// 归一成「每次请求」的价格：按秒计费的视频按默认 5 秒估算。
function requestPrice(model: GenerationModel): number | undefined {
  const price = modelPrice(model);
  if (!price) return undefined;
  if (/秒|s/i.test(price.unit)) return price.amount * 5;
  return price.amount;
}
function isExpensiveModel(model: GenerationModel): boolean {
  if (model.providerId !== "multiTenant") return false;
  const type = model.type === "image" ? "image" : "video";
  const threshold = expensiveThresholds[type];
  const price = requestPrice(model);
  return price !== undefined && price > threshold;
}
const expensiveModel = (model: GenerationModel) => isExpensiveModel(model);

const generationModels = computed<GenerationModel[]>(() => {
  // ACT(task-92)：产品否掉「显示高价模型」开关——模型一律全部显示（价格高的仍标「高价」，不再默认隐藏）。
  return (mediaModels.value.filter(model => model.type === generationType.value) as unknown as GenerationModel[]);
});
// 产品反馈「看不到也改不了图片模型」：这里改成可选状态，默认取同类型第一个。
const generationModel = ref<GenerationModel>();
watch([generationModels, generationType], () => {
  const list = generationModels.value;
  const current = generationModel.value;
  if (current && current.type === generationType.value && list.some(item => item.providerId === current.providerId && item.modelId === current.modelId)) return;
  // 默认按产品清单（本地/官方各一套，前缀/包含软匹配），命中不了才回退列表首个。
  const preferredKey = getDefaultModelKey(generationType.value, list as never);
  const preferred = preferredKey ? list.find(item => `${item.providerId}/${item.modelId}` === JSON.parse(preferredKey).join("/")) : undefined;
  generationModel.value = preferred ?? list[0];
}, { immediate: true });
const mediaModelPopover = ref<InstanceType<typeof ElPopover>>();
// 列表标题带类型与总数（产品反馈「只有两个 seedance」多半是没意识到还有更多）。
// 标题默认只显示总数（产品：不要「平台 X · 本地 Y」这种让人困惑的拆分）；
// 只有开了「显示我自己的渠道模型」且两类同时存在时，才附来源提示。
// ── 计费来源（task-64）─────────────────────────────────────────────���────────
// 平台模型（providerId=multiTenant）走 Lumo 官方积分；其余走用户自己的算力汇 Key（不扣积分、不进账单）。
// 产品真实困惑：「本地模式生成视频，账单里找不到」——因为本来就不扣 Lumo 积分，界面必须提前说清。
const officialBilling = computed(() => generationModel.value?.providerId === "multiTenant");
const billingSourceLabel = computed(() => officialBilling.value ? translate("官方积分") : translate("本地 Key"));
const billingSourceDetail = computed(() => officialBilling.value
  ? translate("使用 Lumo 官方积分结算，消费会出现在账单记录里")
  : translate("使用你自己的 Key，不扣 Lumo 积分；本地模式生成不会出现在 Lumo 账单记录里"));
function billingQuoteLine(model: GenerationModel, count: number, unitPrice?: string) {
  if (officialBilling.value) {
    const estimated = requestPrice(model);
    const amount = unitPrice ? `${unitPrice} × ${count}` : (estimated !== undefined ? `≈ ¥${(estimated * count).toFixed(2)}` : "");
    return `\n${translate("计费来源")}：${translate("Lumo 官方积分")}${amount ? `（${translate("本次约扣")} ${amount}）` : ""}`;
  }
  const channel = requestPrice(model);
  const channelText = channel !== undefined ? `；${translate("渠道价约")} ¥${(channel * count).toFixed(2)}` : "";
  return `\n${translate("计费来源")}：${translate("你自己的 Key（不扣 Lumo 积分，本条不会出现在 Lumo 账单记录里）")}${channelText}`;
}

const modelListTitle = computed(() => {
  const label = generationType.value === "image" ? translate("图片模型") : generationType.value === "video" ? translate("视频模型") : translate("音频模型");
  return `${label} ${generationModels.value.length}`;
});
// 生成参数：全部来自模型能力（imageRatios/imageSizes/durationResolutionMap），不支持的不显示。
const genForm = reactive({ ratio: "", size: "", count: 1, background: "auto", resolution: "", duration: 0, speed: 1, format: "mp3", sampleRate: 24000 });
// 参数固定全集（产品口径）：每类参数永远渲染这些选项，模型不支持的置灰而不是消失，
// 这样换模型时面板项数不变，用户能分清「模型不支持」与「软件没这功能」。
const RATIO_OPTIONS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"] as const;
const IMAGE_SIZE_OPTIONS = ["1K", "1.5K", "2K", "4K"] as const;
const VIDEO_RESOLUTION_OPTIONS = ["480p", "720p", "1080p"] as const;
const VIDEO_DURATION_OPTIONS = [5, 10] as const;
const COUNT_OPTIONS = [1, 2, 4] as const;
const AUDIO_FORMAT_OPTIONS = ["mp3", "wav", "pcm", "ogg_opus"] as const;
const AUDIO_SAMPLE_RATE_OPTIONS = [8000, 16000, 24000, 48000] as const;

const genRatioOptions = computed(() => [...RATIO_OPTIONS]);
const genSizeOptions = computed(() => [...IMAGE_SIZE_OPTIONS]);
const genResolutionOptions = computed(() => [...VIDEO_RESOLUTION_OPTIONS]);
const genDurationOptions = computed(() => [...VIDEO_DURATION_OPTIONS]);
const audioFormatOptions = computed(() => [...AUDIO_FORMAT_OPTIONS]);
// task-89：pcm 落盘就是标准 WAV（我们补了 RIFF 头），只改显示名让用户知道「无损」选哪个；值仍是 pcm。
const audioFormatLabel = (format: string) => format === "pcm" ? translate("pcm（WAV 无损）") : format;
const audioSampleRateOptions = computed(() => [...AUDIO_SAMPLE_RATE_OPTIONS]);

// 当前模型支持的集合（只用于置灰判断与回退，不改变渲染项数）。
const supportedRatios = computed<string[]>(() => {
  const model = generationModel.value;
  if (!model) return [];
  if (model.type === "image") return model.imageRatios?.length ? model.imageRatios : ["1:1"];
  // 视频模型的目录通常不声明比例：按常见 16:9/9:16 视为支持，其余置灰。
  return model.imageRatios?.length ? model.imageRatios : ["16:9", "9:16"];
});
// 图片目录里的尺寸是像素串（1024x1024 / 1536x864），面板固定 4 档 K 标签；
// 这里按最长边把像素尺寸归档（<=1024→1K、<=1536→1.5K、<=2048→2K、其余 4K）。
function sizeBucket(size: string): string {
  const match = /^(\d+)x(\d+)$/i.exec(size.trim());
  if (!match) return /^[\d.]+K$/i.test(size.trim()) ? size.trim().toUpperCase() : "";
  const longest = Math.max(Number(match[1]), Number(match[2]));
  if (!Number.isFinite(longest) || longest <= 0) return "";
  if (longest <= 1024) return "1K";
  if (longest <= 1536) return "1.5K";
  if (longest <= 2048) return "2K";
  return "4K";
}
const supportedSizes = computed<string[]>(() => {
  const model = generationModel.value;
  if (!model) return [];
  if (model.type !== "image") return [];
  const declared = model.imageSizes ?? [];
  const buckets = [...new Set(declared.map(sizeBucket).filter(Boolean))] as string[];
  return buckets.length ? buckets : ["1K"];
});
// 选中某档 K 后，实际传给供应商的像素尺寸（取该档里目录声明的第一个）。
function resolveImageSize(): string | undefined {
  const model = generationModel.value;
  const declared = model?.imageSizes ?? [];
  const picked = declared.find(size => sizeBucket(size) === genForm.size);
  if (picked) return picked;
  return declared[0];
}
const supportedResolutions = computed<string[]>(() => {
  const model = generationModel.value;
  if (!model || model.type !== "video") return [];
  const resolutions = [...new Set((model.durationResolutionMap ?? []).flatMap(item => item.resolution))];
  return resolutions.length ? resolutions : ["720p"];
});
const supportedDurations = computed<number[]>(() => {
  const model = generationModel.value;
  if (!model || model.type !== "video") return [];
  const map = model.durationResolutionMap ?? [];
  const durations = [...new Set(map.filter(item => item.resolution.includes(genForm.resolution)).flatMap(item => item.duration))];
  if (durations.length) return durations;
  const all = [...new Set(map.flatMap(item => item.duration))];
  return all.length ? all : [5];
});
const supportedBackgrounds = computed<string[]>(() => genBackgroundSupported.value ? ["auto", "transparent"] : ["auto"]);
const supportedAudioFormats = computed<string[]>(() => generationModel.value?.audioFormats ?? []);
const supportedSampleRates = computed<number[]>(() => generationModel.value?.audioSampleRates ?? []);

function isSupported<T>(value: T, supported: readonly T[]) { return supported.includes(value); }
function chipDisabled(value: string | number, supported: readonly (string | number)[]) {
  return !supported.includes(value);
}
// 音频格式/采样率按模型声明的能力字段显示（适配器支持才给选项，避免死选项）。
// 模式 → 参数分组的硬编码映射（模型能力只决定组内选项多少，不决定出现哪些组）。
const PARAMS_BY_MODE: Record<"image" | "video" | "audio", readonly string[]> = {
  image: ["size", "ratio", "background", "count"],
  video: ["resolution", "ratio", "duration", "count"],
  audio: ["voice", "speed", "format", "sampleRate", "count"],
};
const modeParams = computed(() => PARAMS_BY_MODE[generationType.value]);
// 音频格式/采样率：固定全集 + 模型不支持则置灰（不再把整组藏起来）。
const audioRuleSupport = computed(() => ({
  format: (supportedAudioFormats.value.length ?? 0) > 0,
  sampleRate: (supportedSampleRates.value.length ?? 0) > 0,
}));
// 工具条与参数浮层的展开状态（参数不常驻，点摘要才展开）
const uploadMenuOpen = ref(false);
const paramsOpen = ref(false);
const speechSpeeds = [0.8, 1, 1.2, 1.5];
const backgroundOptions = computed(() => [
  { value: "auto", label: translate("自动") },
  { value: "transparent", label: translate("透明") },
]);
const countUnit = computed(() => generationType.value === "audio" ? translate(" 条") : generationType.value === "video" ? translate(" 个") : translate(" 张"));
// 模型只显示关键名（价格/规格放在展开列表里，避免长串截断）
function modelShortName(model?: GenerationModel) {
  if (!model) return translate("选择生成模型");
  return model.label.replace(/[（(][^）)]*[）)]/g, "").split("·")[0].trim() || model.label;
}
// 参数摘要：一行文本，点开才是浮层（TapNow 结构）
const paramsSummary = computed(() => {
  if (!generationModel.value) return translate("参数");
  if (generationType.value === "image") return [genForm.ratio, genForm.size.replace("x", "×"), `${genForm.count}${countUnit.value}`].filter(Boolean).join(" · ");
  if (generationType.value === "video") return [genForm.ratio, genForm.resolution, genForm.duration ? `${genForm.duration}s` : "", `${genForm.count}${countUnit.value}`].filter(Boolean).join(" · ");
  const voice = generationModel.value.voices?.find(item => item.voice === audioVoice.value)?.title ?? translate("音色");
  return [voice, `${genForm.speed.toFixed(1)}x`].filter(Boolean).join(" · ");
});
// 比例示意图形：按比例给出小方块
function ratioShapeStyle(ratio: string) {
  const [width, height] = ratio.split(":").map(Number);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return {};
  const base = 14;
  return width >= height
    ? { width: `${base}px`, height: `${Math.max(5, Math.round(base * height / width))}px` }
    : { width: `${Math.max(5, Math.round(base * width / height))}px`, height: `${base}px` };
}
function chooseGenerationUpload() {
  uploadMenuOpen.value = false;
  // 图片模式上传的是参考图（只收图片），其它模式走普通附件。
  if (composerMode.value === "image") referenceInput.value?.click();
  else attachmentInput.value?.click();
}
function chooseAssetLibraryUpload() {
  uploadMenuOpen.value = false;
  // 资产库上传还没接：明确告知，不做假接受。
  ElMessage.info(translate("资产库上传下版支持"));
}
function applyPreset(prompt: string) {
  presetDialogOpen.value = false;
  void setDraftText(prompt);
}
// ACT: 供应商能力表暂未声明透明背景，按模型族判断；provider 增加字段后替换这里。
const genBackgroundSupported = computed(() => /gpt-image|seedream|kling/i.test(`${generationModel.value?.modelId ?? ""} ${generationModel.value?.label ?? ""}`));
watch([generationModel, generationType, supportedDurations, supportedResolutions], () => {
  const model = generationModel.value;
  if (!model) return;
  // 切模型后：当前选中的值若不被支持 → 自动回落到该组第一个支持项（用户合法的选择不动）。
  const fallback = (current: string | number, supported: readonly (string | number)[], field: string) => {
    if (!supported.length || supported.includes(current)) return current;
    const next = supported[0];
    console.debug(`[generate] 参数回退：${field} ${String(current)} → ${String(next)}（模型 ${model.providerId}/${model.modelId} 不支持原值）`);
    return next;
  };
  genForm.ratio = String(fallback(genForm.ratio, supportedRatios.value, "ratio"));
  if (model.type === "image") genForm.size = String(fallback(genForm.size, supportedSizes.value, "size"));
  if (model.type === "video") {
    genForm.resolution = String(fallback(genForm.resolution, supportedResolutions.value, "resolution"));
    genForm.duration = Number(fallback(genForm.duration, supportedDurations.value, "duration"));
  }
  if (model.type === "image") genForm.background = String(fallback(genForm.background, supportedBackgrounds.value, "background"));
  if (model.type === "audio") {
    genForm.format = String(fallback(genForm.format, supportedAudioFormats.value.length ? supportedAudioFormats.value : AUDIO_FORMAT_OPTIONS, "format"));
    genForm.sampleRate = Number(fallback(genForm.sampleRate, supportedSampleRates.value.length ? supportedSampleRates.value : AUDIO_SAMPLE_RATE_OPTIONS, "sampleRate"));
  }
  if (!COUNT_OPTIONS.includes(genForm.count as never)) genForm.count = 1;
}, { immediate: true });

function pickGenerationModel(model: GenerationModel) {
  generationModel.value = model;
  mediaModelPopover.value?.hide();
}
// 模型简介：把能力摊开给用户看（分辨率/比例/时长），避免只有名字。
function modelSpec(model: GenerationModel) {
  if (model.type === "audio") return `${model.voices?.length ?? 0} 音色`;
  if (model.type === "image") return [model.imageSizes?.join("/"), model.imageRatios ? `${model.imageRatios.length} 比例` : ""].filter(Boolean).join(" · ") || "图片生成";
  const durations = [...new Set((model.durationResolutionMap ?? []).flatMap(item => item.duration))];
  const resolutions = [...new Set((model.durationResolutionMap ?? []).flatMap(item => item.resolution))];
  return [resolutions.join("/"), durations.length ? `${durations.join("/")}s` : ""].filter(Boolean).join(" · ") || "视频生成";
}
// 音频模式的音色：默认取模型目录里的第一个音色，用户可在输入区内切换。
const audioVoice = ref("");
watch(generationModel, model => {
  if (composerMode.value !== "audio") return;
  const voices = model?.voices ?? [];
  if (!voices.some(voice => voice.voice === audioVoice.value)) audioVoice.value = voices[0]?.voice ?? "";
}, { immediate: true });

// TODO(N1-followup): 输入框内加模型/比例/参考图 popover，替换现在的「首次可用模型 + 默认参数」简化。
// 预设提示词：产品要求「输入区看起来还能加点东西」，点击直接填入输入框。
const imagePresets = [
  { label: "产品展示", prompt: "产品摆拍：干净纯色背景，柔和棚拍光，突出材质与细节，商业摄影质感" },
  { label: "人物肖像", prompt: "人物肖像：自然光侧逆光，浅景深，真实皮肤质感，眼神看向镜头" },
  { label: "场景氛围", prompt: "场景氛围：黄昏暖光，电影感构图，空气中有细微颗粒与光斑" },
  { label: "插画风格", prompt: "插画风格：扁平配色，简洁线条，大量留白，杂志插画质感" },
  { label: "电商主图", prompt: "电商主图：白色背景，45 度俯拍，产品居中，投影自然，促销氛围" },
  { label: "海报视觉", prompt: "海报视觉：强对比构图，大标题留白区，戏剧性打光，高级质感" },
  { label: "头像特写", prompt: "头像特写：正脸居中，柔和环形光，背景纯净虚化，眼神明亮" },
  { label: "建筑空间", prompt: "建筑空间：广角透视，清晨斜射光，材质纹理清晰，极简几何" },
  { label: "国风写意", prompt: "国风写意：水墨晕染，留白构图，淡雅青绿，宣纸质感" },
  { label: "赛博霓虹", prompt: "赛博霓虹：夜晚街道，粉蓝霓虹反光，潮湿地面，未来都市感" },
  { label: "胶片质感", prompt: "胶片质感：35mm 颗粒，柔和褪色，自然光，复古色调" },
  { label: "极简静物", prompt: "极简静物：单一主体，大面积留白，柔和阴影，克制的配色" },
  { label: "美食特写", prompt: "美食特写：微距视角，热气与油光，暖色调，浅景深" },
  { label: "自然风景", prompt: "自然风景：开阔远景，层次分明的云层，柔和晨雾，通透空气感" },
];
const videoPresets = [
  { label: "产品旋转", prompt: "产品在柔光棚里缓慢旋转，镜头环绕，浅景深，商业广告质感" },
  { label: "氛围空镜", prompt: "黄昏城市空镜：缓慢推镜，暖色光晕，轻微手持呼吸感" },
  { label: "人物动作", prompt: "人物自然走向镜头，微笑，中景跟随，背景虚化" },
  { label: "动效开场", prompt: "极简动效开场：几何元素依次浮现，节奏克制，留白充足" },
  { label: "运镜推进", prompt: "镜头缓慢向主体推进，景深逐渐变浅，结尾定格特写" },
  { label: "环绕展示", prompt: "镜头绕主体 180 度环绕，稳定运镜，高光沿着边缘滑动" },
  { label: "延时流动", prompt: "延时摄影：云层快速流动，光影在地面缓慢移动，时间流逝感" },
  { label: "生活记录", prompt: "生活化手持跟拍，自然光，轻微晃动，真实日常氛围" },
  { label: "科技感", prompt: "深色背景中发光线条汇聚成形，粒子缓慢漂浮，冷色调科技感" },
  { label: "美食制作", prompt: "俯拍美食制作过程，手部动作清晰，热气升腾，暖色调" },
  { label: "产品细节", prompt: "微距推近产品细节，材质纹理与光泽清晰，浅景深缓慢移动" },
  { label: "情绪人像", prompt: "人物侧脸特写，光线变化，缓慢呼吸感，情绪化氛围" },
];
const audioPresets = [
  { label: "产品口播", prompt: "用沉稳专业的语气介绍产品卖点，语速适中，尾音干净" },
  { label: "温柔旁白", prompt: "用温柔亲近的语气朗读这段旁白，句间留一点呼吸" },
  { label: "短视频解说", prompt: "用轻快有活力的语气做短视频解说，重音落在关键信息" },
  { label: "纪录片旁白", prompt: "纪录片式旁白：低沉平稳，克制情绪，重音清晰" },
  { label: "广告配音", prompt: "广告配音：明亮有力，节奏利落，结尾上扬" },
  { label: "讲解旁白", prompt: "知识讲解：清晰耐心，适当停顿，像在给人讲明白一件事" },
  { label: "情感电台", prompt: "情感电台：慢一点，气声多一点，夜色里的私语感" },
  { label: "新闻播报", prompt: "新闻播报：标准语速，咬字清楚，客观平稳" },
  { label: "儿童故事", prompt: "儿童故事：语气活泼，角色区分明显，句尾温柔" },
  { label: "游戏解说", prompt: "游戏解说：语速偏快，情绪起伏明显，带一点兴奋" },
  { label: "商务演示", prompt: "商务演示：稳重新闻腔，条理清楚，重点处放慢" },
  { label: "睡前哄睡", prompt: "睡前哄睡：极慢语速，轻声，句间长停留" },
];
// 预设提示词弹窗状态（tabs / 搜索 / 卡片）
const presetDialogOpen = ref(false);
const presetTab = ref<"official" | "mine" | "recent">("official");
const presetQuery = ref("");
const presetTabs = [
  { id: "official" as const, label: "官方提示词" },
  { id: "mine" as const, label: "我的提示词" },
  { id: "recent" as const, label: "最近使用" },
];
const filteredPresets = computed(() => {
  const keyword = presetQuery.value.trim().toLowerCase();
  if (!keyword) return activePresets.value;
  return activePresets.value.filter(preset => `${translate(preset.label)} ${preset.prompt}`.toLowerCase().includes(keyword));
});
function openPresetDialog() {
  presetTab.value = "official";
  presetQuery.value = "";
  presetDialogOpen.value = true;
}
const activePresets = computed(() =>
  composerMode.value === "video" ? videoPresets : composerMode.value === "audio" ? audioPresets : imagePresets);
// 只替换输入框文本、不切换模式（与 fillPrompt 的区别）。
async function setDraftText(text: string) {
  const instance = sender;
  if (!instance || locked.value) return;
  await instance.reset({ clearHistory: false, chatNode: [[{ type: "Write", text }]] });
  if (sender === instance) instance.focus("last");
}

// 生成模式的报价确认（只确认一次；真正生成走 Agent 的 generateMediaInPanel）。
async function confirmGenerationQuote() {
  const directory = props.directory;
  const model = generationModel.value;
  const prompt = (getDraftContent() || sender?.getText() || "").trim();
  if (generating.value) { ElMessage.info(translate("正在生成，请稍候")); return false; }
  if (!directory) { ElMessage.warning(translate("请先打开或新建项目，再生成图片/视频")); return false; }
  if (!prompt) { ElMessage.warning(translate("请先输入要生成的内容描述")); return false; }
  if (!model) {
    ElMessage.error(translate("没有可用的生成模型：请到「设置 → 媒体模型」配置后重试"));
    settingsPanelOpener?.("model");
    return false;
  }
  if (generationReferences.value.length) {
    ElMessage.error(translate("参考图暂时不可用（下版生效），请先移除参考图再重试"));
    return false;
  }
  // 发送时记录实际生效参数（含切模型时的自动回退结果），便于排查「报价/生成与界面不一致」。
  console.debug("[generate] 生效参数", {
    type: generationType.value,
    model: `${model.providerId}/${model.modelId}`,
    ratio: genForm.ratio,
    size: generationType.value === "image" ? genForm.size : undefined,
    resolution: generationType.value === "video" ? genForm.resolution : undefined,
    duration: generationType.value === "video" ? genForm.duration : undefined,
    background: generationType.value === "image" ? genForm.background : undefined,
    count: genForm.count,
    voice: generationType.value === "audio" ? audioVoice.value : undefined,
    speed: generationType.value === "audio" ? genForm.speed : undefined,
    format: generationType.value === "audio" ? genForm.format : undefined,
    sampleRate: generationType.value === "audio" ? genForm.sampleRate : undefined,
  });
  const count = genForm.count;
  const billingLine = billingQuoteLine(model, count);
  if (!model.supportsPrice) {
    return await ElMessageBox.confirm(`${model.label} · ${count} ${translate("次请求")}${billingLine}`, translate("确认生成用量"), {
      confirmButtonText: translate("确认生成"), cancelButtonText: translate("取消"), closeOnClickModal: false,
    }).then(() => true, () => false);
  }
  const unit = await ai.getMediaPrice(buildGenerationRequest("", model) as never).catch(() => undefined);
  const quote = unit ? `\n${translate("预计扣费")} ${unit.price} × ${count}` : "";
  return await ElMessageBox.confirm(`${model.label} · ${count} ${translate("次请求")}${quote}${billingLine}`, translate("确认生成用量与报价"), {
    confirmButtonText: translate("确认生成"), cancelButtonText: translate("取消"), closeOnClickModal: false,
  }).then(() => true, () => false);
}

/** 把当前模式的模型与参数整理成 generateMediaInPanel 需要的入参（也用于报价）。 */
function buildGenerationRequest(prompt: string, model: GenerationModel) {
  const identity = getNodeModelIdentity(model);
  const directory = props.directory;
  const type = generationType.value;
  const base = { ...identity, directory, outputDirectory: "assets/composer", prompt, mediaType: type } as Record<string, unknown>;
  if (type === "image") return { ...base, ratio: genForm.ratio || undefined, size: resolveImageSize(), ...(genForm.background === "transparent" ? { background: "transparent" } : {}) };
  if (type === "audio") return { ...base, ...(audioVoice.value ? { voice: audioVoice.value } : {}), ...(genForm.speed !== 1 ? { speed: genForm.speed } : {}), ...(audioRuleSupport.value.format ? { format: genForm.format } : {}), ...(audioRuleSupport.value.sampleRate ? { sampleRate: genForm.sampleRate } : {}) };
  return { ...base, ratio: genForm.ratio || undefined, resolution: genForm.resolution || undefined, duration: genForm.duration || undefined };
}

/** 交给对话层的媒体意图：由 Agent 用 generateMediaInPanel 按这些参数生成。 */
function getMediaIntent() {
  const model = generationModel.value;
  if (composerMode.value === "agent" || !model) return undefined;
  return {
    type: generationType.value,
    model: { providerId: model.providerId, modelId: model.modelId, label: model.label },
    ...buildGenerationRequest("", model),
    count: genForm.count,
    ...(generationType.value === "audio" ? { voice: audioVoice.value || undefined, speed: genForm.speed, format: audioRuleSupport.value.format ? genForm.format : undefined, sampleRate: audioRuleSupport.value.sampleRate ? genForm.sampleRate : undefined } : {}),
    prompt: "",
  };
}



async function submitDraft(mode: "steer" | "followUp" = "followUp") {
  // 生成模式也走对话：前端只做「参数/报价确认」，真正的生成由 Agent 调 generateMediaInPanel 完成，
  // 这样用户消息、思考链路、多轮追问都在对话里（产品要求）。
  if (composerMode.value !== "agent") {
    const ok = await confirmGenerationQuote();
    if (!ok) return;
    emit("submit", mode);
    return;
  }
  if (locked.value || !props.active || (running.value && editingId.value)) return;
  if (running.value && (draftAttachments.value.length || sender?.getTagData().mention.length)) {
    ElMessage.warning("附件和引用已保留在草稿中，本轮结束后即可发送");
    return;
  }
  if (running.value) emit("submit", mode);
  else emit("submit");
}

function getDraftContent() {
  // XSender 的文本模型延后一帧更新；发送时读取 DOM，避免漏掉刚输入的字符。
  return sender?.getModel().map((line, lineIndex) => line.map((tag, tagIndex) => {
    if (tag.type === "Mention") return `{{mention:${tag.id}}}`;
    return sender?.chatEditor.NODES[lineIndex]?.children[tagIndex]?.$el.textContent ?? "";
  }).join("")).join("\n").replace(/[\ufeff\u200b]/g, "") ?? "";
}

function captureMentionPosition() {
  const node = sender?.getCurrentNode();
  mentionPosition = node?.instance?.$el.isConnected ? { node: { ...node }, remove: mentionQuery.value === undefined ? 0 : mentionQuery.value.length + 1 } : undefined;
  skillQuery.value = undefined;
}

function updateMentionQuery() {
  if (running.value || !sender || insertingMentions || sender.chatEditor.isComposition || !sender.chatElement.richText.contains(sender.getSelection().anchorNode)) return;
  const current = sender.getCurrentNode();
  const before = current?.instance?.type === "Write" ? current.instance.text.slice(0, current.offset) : "";
  mentionQuery.value = /(?:^|[^\w@])@([^\s@]*)$/.exec(before)?.[1];
  if (mentionQuery.value !== undefined) captureMentionPosition();
}

function handleSenderKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || sender?.chatEditor.isComposition) return;
  const id = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-agent-mention]")?.dataset.agentMention : undefined;
  if (id && ["Enter", " "].includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    draftMentionPreview.value?.preview(id);
    return;
  }
  if (mentionMenuRef.value?.handleKeydown(event)) return;
  skillMenuRef.value?.handleKeydown(event);
  if (event.defaultPrevented) return;
  if (running.value && event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    event.stopPropagation();
    submitDraft("steer");
  }
}

async function insertMentions(mentions: AgentMention[]) {
  const instance = sender;
  if (!instance || locked.value || running.value || !props.active) return;
  const currentIds = new Set(instance.getTagData().mention.map(item => item.id));
  if (currentIds.size + mentions.length > 20) return ElMessage.warning("每条消息最多提及 20 个输出或素材");
  insertingMentions = true;
  try {
    if (mentionPosition?.node.instance.$el.isConnected) mentionPosition.node.instance.focus(mentionPosition.node.offset);
    else instance.focus("last");
    if (mentionPosition?.remove) await instance.backspace(-mentionPosition.remove);
    for (const mention of mentions) {
      if (sender !== instance || locked.value || running.value || !props.active) break;
      draftMentions.value.push(mention);
      await instance.setMention({ id: mention.id, name: mentionName(mention) });
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "添加提及失败");
  } finally {
    mentionQuery.value = undefined;
    mentionPosition = undefined;
    insertingMentions = false;
  }
}

// 加号菜单：把「上传附件 / 引用素材或画布 / 使用技能」收进一个入口，并复用既有的 @ 与 / 解析。
function chooseAttachment() {
  plusOpen.value = false;
  if (locked.value || !props.active) return;
  attachmentInput.value?.click();
}

function openResourceMenu(kind: "mention" | "skill") {
  plusOpen.value = false;
  if (!sender || locked.value || running.value || !props.active || !props.directory) return;
  if (kind === "mention") {
    skillMenuRef.value?.closeMenu();
    mentionMenuRef.value?.openMenu();
  } else {
    mentionMenuRef.value?.closeMenu();
    skillMenuRef.value?.openMenu();
  }
}

async function removeDraftMention(id: string) {
  if (!locked.value) await sender?.removeMention([id]);
}

async function selectSkill(name: string) {
  const instance = sender;
  if (!instance || locked.value || running.value) return;
  const model = instance.getModel();
  const first = model[0]?.[0];
  if (first?.type === "Write") first.text = `/skill:${name} ${first.text.replace(skillQuery.value !== undefined ? /^\/\S*/ : /^\s*\/skill:\S+(?:\s+|$)/, "")}`;
  if (!model.length) model.push([]);
  if (first?.type !== "Write") model[0]!.unshift({ type: "Write", text: `/skill:${name} ` });
  skillQuery.value = undefined;
  mentionMenuRef.value?.closeMenu();
  await instance.reset({ clearHistory: false, chatNode: model });
  if (sender === instance) instance.focus("last");
}

async function fillPrompt(prompt: string, attachments?: AgentAttachment[]) {
  composerMode.value = "agent";
  const instance = sender;
  if (!instance || locked.value) return false;
  if (running.value && attachments?.length) {
    ElMessage.warning("生成期间仅支持发送文字，当前草稿已保留");
    return false;
  }
  draftMentions.value = [];
  if (attachments) draftAttachments.value = [...attachments];
  await instance.reset({ clearHistory: false, chatNode: [[{ type: "Write", text: prompt }]] });
  if (sender !== instance) return false;
  instance.focus("last");
  return true;
}

// task-80：风格选中只记名称标签；完整约束（buildStyleConstraint）走隐藏 hint，由 conversation 并入 mediaHint。
const composerStyleName = ref("");
const composerStyleConstraint = ref("");
function applyComposerStyle(styleId: string, style?: ProjectStyle) {
  composerStyle.value = styleId;
  composerStyleName.value = style?.name || styleId;
  // ACT(task-91 M4-C)：lemo 渲染风格 → 走「读 STYLE.md → 写工程 → lemoRender」，不拼 AI 提示词约束。
  if (styleId.startsWith("lemo:")) {
    const slug = styleId.slice(5);
    composerStyleConstraint.value = `【lemo 渲染风格】${style?.name ?? slug}（${slug}）：先读 data/resources/lemo-styles@2.0.0/payload/styles/${slug}/STYLE.md，按渲染契约写好工程，再用 lemoRender 出片。`;
    return;
  }
  composerStyleConstraint.value = style ? buildStyleConstraint(style) : `【设计风格】${styleId}`;
}
function getStyleHint() { return composerStyleConstraint.value; }
// task-96：首页风格库「使用风格」——选中 chip + 完整约束走隐藏 hint（与 railStylePicker 选中行为一致）。
function focusInput() {
  sender?.focus("last");
}
function applyLibraryStyle(selection: { name: string; constraint: string }) {
  composerStyle.value = `library:${selection.name}`;
  composerStyleName.value = selection.name;
  composerStyleConstraint.value = selection.constraint;
}
function clearLibraryStyle() {
  composerStyle.value = "";
  composerStyleName.value = "";
  composerStyleConstraint.value = "";
}
// task-90：只选了风格、没输入文字时，发送要能组成一条可读的用户消息（否则会被「空 prompt」拦截而不推送）。
function getStyleSelection() {
  if (!composerStyle.value) return undefined;
  return { name: composerStyleName.value || composerStyle.value, constraint: composerStyleConstraint.value };
}
function clearComposerStyle() {
  composerStyle.value = "";
  composerStyleName.value = "";
  composerStyleConstraint.value = "";
}
function startAnnotate(kind: "region" | "range" | "sentence") {
  const action = annotate?.[kind];
  if (!action) { ElMessage.info(translate("当前场景不支持标注：先在画布选中区域，或在时间线选片段/句子")); return; }
  action();
}

async function appendPrompt(prompt: string, images: File[] = []) {
  composerMode.value = "agent";
  const instance = sender;
  if (!instance || locked.value || !props.active || instance.chatEditor.isComposition || (images.length && (running.value || editingId.value))) return false;
  const model = instance.getModel().map((line, lineIndex) => line.map((tag, tagIndex) => {
    if (tag.type !== "Write") return tag;
    const element = instance.chatEditor.NODES[lineIndex]?.children[tagIndex]?.$el;
    return { ...tag, text: (element?.textContent ?? tag.text).replace(/[\ufeff\u200b]/g, "") };
  }));
  const lines: AnyTagProps[][] = prompt.split("\n").map(text => [{ type: "Write", text }]);
  await instance.reset({ clearHistory: false, chatNode: getDraftContent().trim() ? [...model, ...lines] : lines });
  if (sender !== instance || !props.active) return false;
  if (images.length) addAttachments(images);
  instance.focus("last");
  return true;
}

async function fillQueuedMessage(prompt: string) {
  const instance = sender;
  if (!instance) return;
  draftMentions.value = [];
  draftAttachments.value = [];
  mentionQuery.value = undefined;
  skillQuery.value = undefined;
  mentionPosition = undefined;
  mentionMenuRef.value?.closeMenu();
  await instance.reset({ clearHistory: false, chatNode: [[{ type: "Write", text: prompt }]] });
  if (sender === instance) instance.focus("last");
}

async function editMessage(item: AgentMessage) {
  const instance = sender;
  if (!instance || locked.value || running.value || item.role !== "user") return;
  if (!editingId.value) editDraft = { model: instance.getModel(), mentions: [...draftMentions.value], attachments: [...draftAttachments.value] };
  editingId.value = item.id;
  draftMentions.value = [...item.mentions ?? []];
  draftAttachments.value = [...item.attachments ?? []];
  mentionMenuRef.value?.closeMenu();
  const model: AnyTagProps[][] = item.content.split("\n").map(line => mentionParts(line, item.mentions).map(part => part.mention
    ? { type: "Mention", id: part.mention.id, name: mentionName(part.mention) } : { type: "Write", text: part.text }));
  await instance.reset({ chatNode: model });
  if (sender === instance) instance.focus("last");
}

async function restoreEditingDraft() {
  const draft = editDraft;
  editDraft = undefined;
  editingId.value = undefined;
  draftMentions.value = draft?.mentions ?? [];
  draftAttachments.value = draft?.attachments ?? [];
  await sender?.reset({ chatNode: draft?.model });
}

async function cancelEdit() {
  if (running.value || props.submitting || props.deletingId !== undefined || voiceActive.value) return;
  clearVoicePress();
  await restoreEditingDraft();
}

function setSenderHeight(height: number) {
  if (!sender) return;
  senderMaxHeight.value = Math.max(44, window.innerHeight / 2);
  senderHeight.value = Math.max(44, Math.min(senderMaxHeight.value, Math.round(height)));
  sender.chatElement.rollBox.style.height = `${senderHeight.value}px`;
}

function startSenderResize(event: PointerEvent) {
  if (event.button !== 0 || senderResize || !sender || voiceActive.value) return;
  event.preventDefault();
  senderResize = { pointerId: event.pointerId, y: event.clientY, height: sender.chatElement.rollBox.getBoundingClientRect().height };
  senderHeight.value = senderResize.height;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function moveSenderResize(event: PointerEvent) {
  if (senderResize?.pointerId !== event.pointerId) return;
  setSenderHeight(senderResize.height + senderResize.y - event.clientY);
}

function stopSenderResize(event: PointerEvent) {
  if (senderResize?.pointerId === event.pointerId) senderResize = undefined;
}

async function restoreTextAttachment(index: number) {
  const instance = sender;
  const attachment = draftAttachments.value[index];
  if (!instance || locked.value || !props.active || attachment?.mimeType !== "text/plain") return;
  restoringAttachment.value = true;
  try {
    const text = await readTextAttachment(attachment, props.directory);
    if (sender !== instance || !props.active || props.disabled || !draftAttachments.value.includes(attachment)) return;
    instance.focus("last");
    await instance.setText(`${instance.isEmpty(false) ? "" : "\n"}${text}`);
    if (sender === instance) draftAttachments.value = draftAttachments.value.filter(item => item !== attachment);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "还原文本附件失败，请重试");
  } finally {
    restoringAttachment.value = false;
  }
}

function pasteAttachments(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length && !running.value) {
    try {
      const file = createPastedTextFile(event.clipboardData?.getData("text/plain") ?? "");
      if (file) files.push(file);
    } catch (error) {
      event.preventDefault();
      event.stopImmediatePropagation();
      ElMessage.warning(error instanceof Error ? error.message : "无法添加文本附件");
      return;
    }
  }
  if (!files.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  addAttachments(files);
}

function selectAttachments(event: Event) {
  const input = event.target as HTMLInputElement;
  addAttachments(Array.from(input.files ?? []));
  input.value = "";
}

function resetAttachmentDrag() {
  attachmentDragDepth = 0;
  draggingAttachments.value = false;
}

function dragEnterAttachments(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  attachmentDragDepth++;
  dragOverAttachments(event);
}

function dragOverAttachments(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
  draggingAttachments.value = !locked.value && props.active;
  if (draggingAttachments.value) attachmentDragDepth = Math.max(1, attachmentDragDepth);
  event.dataTransfer.dropEffect = draggingAttachments.value ? "copy" : "none";
}

function dragLeaveAttachments(event: DragEvent) {
  if (!attachmentDragDepth) return;
  event.stopPropagation();
  if (--attachmentDragDepth === 0) resetAttachmentDrag();
}

function dropAttachments(event: DragEvent) {
  resetAttachmentDrag();
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  event.stopPropagation();
  addAttachments(files);
}

function addAttachments(files: File[]) {
  if (locked.value || !props.active) return;
  for (const file of files) {
    const readableMimeType = getReadableFileMimeType(file.name, file.type);
    const mimeType = readableMimeType ?? getMediaMimeType(file);
    if (!readableMimeType && !/^(image|video|audio)\//.test(mimeType)) {
      ElMessage.warning(translate("只支持图片、视频、音频和受支持的文本或文档文件"));
      continue;
    }
    if (!file.size || file.size > 100 * 1024 * 1024) {
      ElMessage.warning("附件不能为空且不能超过 100 MB");
      continue;
    }
    if (mimeType === "text/plain" && file.size > 400000) {
      ElMessage.warning("文本附件不能超过 400 KB（400000 字节），请缩减内容后重试。");
      continue;
    }
    if (draftAttachments.value.length >= 20) {
      ElMessage.warning("每条消息最多添加 20 个附件");
      break;
    }
    draftAttachments.value.push({ name: file.name, path: "", mimeType, file });
  }
}

watch(senderElement, (element, _previous, onCleanup) => {
  if (!element) return;
  const instance = new xSender(element, {
    autoFocus: props.active,
    placeholder: placeholder.value,
    chatStyle: { minHeight: "44px", maxHeight: "50vh", fontSize: "14px", lineHeight: "24px" },
    keyboardSendFun: event => event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229 && !sender?.chatEditor.isComposition,
    keyboardWrapFun: event => event.key === "Enter" && event.shiftKey && !event.isComposing && event.keyCode !== 229 && !sender?.chatEditor.isComposition,
  });
  sender = instance;
  if (!props.active || locked.value) instance.disable();
  instance.bus.on("agentConversation", xSender.EventSet.EVENT_COMMON_SEND, () => submitDraft());
  instance.bus.on("agentConversation", xSender.EventSet.EVENT_COMMON_CHANGE, () => {
    refreshDraftState();
    skillQuery.value = /^\/([^\s/]*)$/.exec(instance.getText())?.[1];
    const targets: typeof draftMentionTargets.value = [];
    for (const line of instance.chatEditor.NODES) for (const tag of line.children) {
      if (tag.type !== "Mention") continue;
      tag.$el.dataset.agentMention = tag.id;
      tag.$el.setAttribute("role", "button");
      tag.$el.setAttribute("tabindex", "0");
      tag.$el.setAttribute("aria-label", t`预览 ${tag.name}`);
      const mention = draftMentions.value.find(item => item.id === tag.id);
      if (!mention || !mentionThumbnailProps(mention).thumbnail) continue;
      const content = tag.$el.querySelector<HTMLElement>(".chat-tag-mention");
      if (!content) continue;
      let element = content.querySelector<HTMLElement>(".agentMentionThumbnail");
      if (!element) {
        element = document.createElement("span");
        element.className = "agentMentionThumbnail";
        const label = document.createElement("span");
        label.className = "agentMentionLabel";
        label.textContent = content.textContent;
        content.replaceChildren(element, label);
      }
      targets.push({ key: draftMentionTargets.value.find(target => target.element === element)?.key ?? Symbol(), element, mention });
    }
    draftMentionTargets.value = targets;
    void instance.nextTick(() => { if (sender === instance) updateMentionQuery(); });
  });
  instance.bus.on("agentConversation", xSender.EventSet.EVENT_COMMON_TAG_CLICK, (tag: { type: string; id?: string }) => {
    if (tag.type === "Mention" && tag.id) draftMentionPreview.value?.preview(tag.id);
  });
  const editor = instance.chatElement.richText;
  const nextTick = instance.nextTick.bind(instance);
  instance.nextTick = callback => nextTick(() => { if (sender === instance && editor.isConnected) return typeof callback === "function" ? callback() : callback; });
  const chatEditor = instance.chatEditor as typeof instance.chatEditor & { insertNodes(nodes: AnyTagProps[][]): Promise<void> };
  const insertNodes = chatEditor.insertNodes.bind(chatEditor);
  chatEditor.insertNodes = async nodes => {
    // 异步粘贴和输入法回调在编辑器卸载后不再新建输入节点。
    if (sender === instance && editor.isConnected) await insertNodes(nodes);
  };
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-label", translate("消息"));
  editor.setAttribute("aria-multiline", "true");
  element.addEventListener("paste", pasteAttachments, true);
  window.addEventListener("dragend", resetAttachmentDrag, true);
  window.addEventListener("drop", resetAttachmentDrag, true);
  window.addEventListener("blur", resetAttachmentDrag);
  const updateCursor = (event: Event) => { if (!(event instanceof KeyboardEvent) || event.key !== "Escape") updateMentionQuery(); };
  editor.addEventListener("keyup", updateCursor);
  editor.addEventListener("compositionend", updateCursor);
  onCleanup(() => {
    cancelVoiceInput();
    draftMentionTargets.value = [];
    sender = undefined;
    senderResize = undefined;
    element.removeEventListener("paste", pasteAttachments, true);
    window.removeEventListener("dragend", resetAttachmentDrag, true);
    window.removeEventListener("drop", resetAttachmentDrag, true);
    window.removeEventListener("blur", resetAttachmentDrag);
    resetAttachmentDrag();
    editor.removeEventListener("keyup", updateCursor);
    editor.removeEventListener("compositionend", updateCursor);
    // ACT: XSender 1.4.6 的排队聚焦不会随 destroy 取消；保留回调所需字段，库修复后可恢复直接销毁。
    Object.assign(instance.chatEditor, { focusFirst: () => {}, focusLast: () => {}, focusMark: () => {}, cursorView: () => {} });
    for (const line of instance.chatEditor.NODES) for (const tag of line.children) {
      if (tag.type === "Write" || tag.type === "Input") tag.focus = () => {};
    }
    instance.bus.offKeyEvent("agentConversation");
    instance.bus.emit(xSender.EventSet.EVENT_COMMON_DESTROY);
  });
});


function getDraft() {
  return { prompt: getDraftContent(), attachments: draftAttachments.value, mentions: draftMentions.value, mentionedIds: sender?.getTagData().mention.map(mention => mention.id) ?? [] };
}

async function clearDraft() {
  draftAttachments.value = [];
  generationReferences.value = [];
  draftMentions.value = [];
  await sender?.reset();
}

defineExpose({ getDraft, clearDraft, fillPrompt, appendPrompt, fillQueuedMessage, editMessage, cancelEdit, restoreEditingDraft, getMediaIntent, getStyleHint, getStyleSelection, applyLibraryStyle, clearLibraryStyle, focusInput });
</script>

<style lang="scss">
// 生成模式工具条（上传 / 预设提示词）：一行，在输入框上方，不侵占输入框
.genToolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 12px 6px;
}
.billingModeChip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  margin-left: auto;
  padding: 0 9px;
  font-size: 11px;
  color: var(--el-text-color-secondary);
  background: transparent;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 999px;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease;

  &:hover { color: var(--el-text-color-primary); border-color: var(--el-border-color); }
  &.official { color: var(--el-color-primary); border-color: color-mix(in srgb, var(--el-color-primary) 45%, transparent); }
}
.billingModeDot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--el-text-color-placeholder);

  .billingModeChip.official & { background: var(--el-color-primary); }
}

.genToolButton {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  /* 产品反馈：pill 太大、文字占比小 → 小圆角 + 收紧内边距 */
  border-radius: 7px;
  padding: 3px 8px;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
  &:hover:not(:disabled) { background: var(--el-fill-color-light); }
  &:disabled { opacity: .5; cursor: not-allowed; }
}
.genMenu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 320px;
  overflow-y: auto;
}
.genMenuItem {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 7px 8px;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
  font-size: 13px;
  &:hover { background: var(--el-fill-color-light); }
  em { font-size: 11px; font-style: normal; color: var(--el-text-color-secondary); margin-left: auto; }
}
// 底部一行的参数摘要（点开才是浮层）
.paramsSummaryButton {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  /* 摘要优先展示完整三项，不被挤压 */
  flex: 0 0 auto;
  max-width: none;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  border-radius: 7px;
  padding: 3px 8px;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
  cursor: pointer;
  span { min-width: 0; white-space: nowrap; }
  &:hover:not(:disabled) { background: var(--el-fill-color-light); }
  &:disabled { opacity: .5; cursor: not-allowed; }
}
// 预设提示词弹窗
.presetDialogBody {
  display: flex;
  flex-direction: column;
  gap: 12px;
  /* 固定高度：切 tab（含空状态）时弹窗尺寸不变 */
  height: min(56vh, 460px);
}
.presetTabs {
  display: flex;
  gap: 4px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  padding-bottom: 8px;
}
.presetTab {
  border: 0;
  background: transparent;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  padding: 4px 10px;
  border-radius: 6px;
  cursor: pointer;
  &:hover { background: var(--el-fill-color-light); }
  &.on { color: var(--el-color-primary); background: var(--el-color-primary-light-9); font-weight: 500; }
}
.presetSearch {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 6px 10px;
  color: var(--el-text-color-secondary);
  input { flex: 1; border: 0; outline: none; background: transparent; font-size: 13px; color: var(--el-text-color-primary); }
}
.presetGrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding-right: 2px;
}
.presetCard {
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: transparent;
  padding: 10px 12px;
  cursor: pointer;
  &:hover { border-color: var(--el-color-primary-light-5); background: var(--el-fill-color-lighter); }
  b { font-size: 13px; font-weight: 500; color: var(--el-text-color-primary); }
  em {
    font-size: 12px;
    font-style: normal;
    color: var(--el-text-color-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
}
.presetEmpty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--el-text-color-secondary);
  padding: 24px 8px;
  text-align: center;
  margin: 0;
}
// 参数浮层：方块按钮 + 选中描边（TapNow 结构）
.paramsPanel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 320px;
  max-height: 62vh;
  overflow-y: auto;
}
.paramCount {
  margin-left: 6px;
  font-style: normal;
  font-size: 11px;
  color: var(--el-text-color-placeholder);
}
.paramGroup {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.paramTitle {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.paramChips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.paramChip.off,
.paramChip:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}
.paramChip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 56px;
  justify-content: center;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 12px;
  cursor: pointer;
  // task-53：置灰项（unsupported）不参与 hover 高亮，避免看起来还能点。
  &:not(:disabled):hover { background: var(--el-fill-color-light); }
  &.on {
    border-color: var(--el-color-primary);
    color: var(--el-color-primary);
    background: var(--el-color-primary-light-9);
  }
}
.ratioShape {
  display: inline-block;
  border: 1px solid currentColor;
  border-radius: 2px;
  opacity: .8;
}
// 图片模式的参考图已选列表
.referenceList {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 12px 6px;
}
.referenceChip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--el-fill-color-light);
  button { border: 0; background: transparent; cursor: pointer; color: var(--el-text-color-secondary); }
}
// task-80：设计风格名称标签（只显示名字，完整约束不进输入框）
.styleChipRow {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 12px 6px;
}
.styleChip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  color: var(--el-color-primary);
  font-size: 12px;
  background: var(--el-color-primary-light-9);
  border: 1px solid var(--el-color-primary-light-7);
  border-radius: 999px;

  .styleChipName { max-width: 220px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  button {
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    padding: 0;
    color: inherit;
    font-size: 13px;
    line-height: 1;
    background: transparent;
    border: 0;
    border-radius: 50%;
    cursor: pointer;

    &:hover { background: var(--el-color-primary-light-8); }
  }
}
// 生成模式的媒体模型选择器（产品：不该是文本模型）

.mediaModelButton {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 150px;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  border-radius: 7px;
  padding: 3px 8px;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
  &:hover:not(:disabled) { background: var(--el-fill-color-light); }
  &:disabled { opacity: .5; cursor: not-allowed; }
  .mediaModelName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
.mediaModelMenu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  /* 产品反馈「只看到两个」：提高可视高度并稳定滚动槽，确保能滚到最后一个 */
  max-height: 440px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding-right: 2px;
}
.mediaModelRow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 7px 8px;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
  &:hover { background: var(--el-fill-color-light); }
  &.on { background: var(--el-color-primary-light-9); }
  .mediaModelText { display: flex; flex-direction: column; min-width: 0; flex: 1; b { font-size: 13px; font-weight: 500; } em { font-size: 11px; font-style: normal; color: var(--el-text-color-secondary); } }
  .mediaModelTag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--el-fill-color); color: var(--el-text-color-secondary); }
}
.mediaModelEmpty { font-size: 12px; color: var(--el-text-color-secondary); padding: 8px; margin: 0; }
.mediaModelLocal {
  flex: 0 0 auto;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  color: var(--el-text-color-secondary);
  background: var(--el-fill-color);
}
.mediaModelExpensive {
  flex: 0 0 auto;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}
.referenceList {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 12px 6px;
}
.referenceChip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--el-fill-color-light);
  button { border: 0; background: transparent; cursor: pointer; color: var(--el-text-color-secondary); }
}
// 生成模式的媒体模型选择器（产品：不该是文本模型）

.mediaModelButton {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 190px;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
  &:hover:not(:disabled) { background: var(--el-fill-color-light); }
  &:disabled { opacity: .5; cursor: not-allowed; }
  .mediaModelName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
.mediaModelMenu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 320px;
  overflow-y: auto;
}
.mediaModelRow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 7px 8px;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
  &:hover { background: var(--el-fill-color-light); }
  &.on { background: var(--el-color-primary-light-9); }
  .mediaModelText { display: flex; flex-direction: column; min-width: 0; flex: 1; b { font-size: 13px; font-weight: 500; } em { font-size: 11px; font-style: normal; color: var(--el-text-color-secondary); } }
  .mediaModelTag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--el-fill-color); color: var(--el-text-color-secondary); }
}
.mediaModelEmpty { font-size: 12px; color: var(--el-text-color-secondary); padding: 8px; margin: 0; }
.referenceList {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 12px 6px;
}
.referenceChip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--el-fill-color-light);
  button { border: 0; background: transparent; cursor: pointer; color: var(--el-text-color-secondary); }
}
// 生成模式的媒体模型选择器（产品：不该是文本模型）

.mediaModelButton {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 190px;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
  &:hover:not(:disabled) { background: var(--el-fill-color-light); }
  &:disabled { opacity: .5; cursor: not-allowed; }
  .mediaModelName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
.mediaModelMenu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 320px;
  overflow-y: auto;
}
.mediaModelRow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 7px 8px;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
  &:hover { background: var(--el-fill-color-light); }
  &.on { background: var(--el-color-primary-light-9); }
  .mediaModelText { display: flex; flex-direction: column; min-width: 0; flex: 1; b { font-size: 13px; font-weight: 500; } em { font-size: 11px; font-style: normal; color: var(--el-text-color-secondary); } }
  .mediaModelTag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--el-fill-color); color: var(--el-text-color-secondary); }
}
.mediaModelEmpty { font-size: 12px; color: var(--el-text-color-secondary); padding: 8px; margin: 0; }
.referenceList {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 12px 6px;
}
.referenceChip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--el-fill-color-light);
  button { border: 0; background: transparent; cursor: pointer; color: var(--el-text-color-secondary); }
}
// 生成模式的媒体模型选择器（产品：不该是文本模型）

.mediaModelButton {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 190px;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
  &:hover:not(:disabled) { background: var(--el-fill-color-light); }
  &:disabled { opacity: .5; cursor: not-allowed; }
  .mediaModelName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
.mediaModelMenu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 320px;
  overflow-y: auto;
}
.mediaModelRow {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 7px 8px;
  border-radius: 8px;
  cursor: pointer;
  text-align: left;
  &:hover { background: var(--el-fill-color-light); }
  &.on { background: var(--el-color-primary-light-9); }
  .mediaModelText { display: flex; flex-direction: column; min-width: 0; flex: 1; b { font-size: 13px; font-weight: 500; } em { font-size: 11px; font-style: normal; color: var(--el-text-color-secondary); } }
  .mediaModelTag { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--el-fill-color); color: var(--el-text-color-secondary); }
}
.mediaModelEmpty { font-size: 12px; color: var(--el-text-color-secondary); padding: 8px; margin: 0; }
// 音频模式的音色选择（第四模式）
.voiceSelect {
  width: 132px;
  margin-right: 4px;
}
// 图片模式的参考图入口与已选列表（产品缺陷 2）
.referenceButton {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--el-border-color-lighter);
  background: transparent;
  color: var(--el-text-color-regular);
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  cursor: pointer;
  &:hover:not(:disabled) { background: var(--el-fill-color-light); }
  &:disabled { opacity: .5; cursor: not-allowed; }
}
.referenceList {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 12px 6px;
}
.referenceChip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--el-fill-color-light);
  button { border: 0; background: transparent; cursor: pointer; color: var(--el-text-color-secondary); }
}


.agentConversation {
  .messageInput {
    container-type: inline-size;
    --chat-text: var(--el-text-color-primary);
    --chat-text-placeholder: var(--el-text-color-placeholder);
    --chat-rect-padding: 12px;
    --chat-mention-text: var(--el-color-primary);
    position: relative;
    flex-shrink: 0;
    margin: 0 12px 10px;
    border: 1px solid var(--el-border-color);
    border-radius: var(--ui-radius-large);
    background: var(--el-bg-color);
    box-shadow: 0 2px 10px rgb(0 0 0 / 5%);

    &:focus-within {
      border-color: var(--el-color-primary-light-5);
    }

    &.draggingAttachments {
      border-color: var(--el-color-primary-light-5);
    }

    &.voiceActive {
      border-color: var(--color-accent);
      box-shadow: 0 0 0 2px var(--el-color-primary-light-9);

      .senderInput {
        min-height: 100px;
        touch-action: none;
        user-select: none;
      }
    }

    .senderInput {
      position: relative;

      .voiceOverlay {
        position: absolute;
        inset: 0;
        z-index: 12;
        overflow: auto;
        padding: 12px;
        border-radius: calc(var(--ui-radius) * 2.75);
        background: var(--el-bg-color);
        color: var(--el-text-color-placeholder);
        font-size: var(--fs-body);
        line-height: 24px;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        pointer-events: none;

        .voiceFeedback {
          display: flex;
          align-items: center;
          gap: 10px;
          min-height: 24px;
          color: var(--color-accent);

          .voiceWave {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 3px;
            height: 24px;
            flex-shrink: 0;

            > span {
              width: 3px;
              min-height: 3px;
              border-radius: var(--radius-xs);
              background: currentColor;
              transition: height 60ms linear;
            }
          }
        }

        .voiceTranscript { color: var(--el-text-color-primary); }

        @media (prefers-reduced-motion: reduce) {
          .voiceFeedback .voiceWave > span { transition: none; }
        }
      }
    }

    .attachmentDropHint {
      position: absolute;
      inset: 0;
      z-index: 13;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      border-radius: inherit;
      background: var(--el-bg-color);
      color: var(--el-text-color-primary);
      font-size: var(--fs-body);
      font-weight: 500;
      pointer-events: none;

      > svg {
        color: var(--el-text-color-secondary);
      }

      small {
        color: var(--el-text-color-secondary);
        font-size: var(--fs-caption);
        font-weight: 400;
      }
    }

    .senderResizeHandle {
      position: absolute;
      z-index: 12;
      top: -4px;
      right: 12px;
      left: 12px;
      height: 8px;
      border-radius: var(--radius-sm);
      cursor: ns-resize;
      touch-action: none;
      user-select: none;

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: 2px;
      }
    }

    .draftAttachments {
      padding: 12px 12px 0;
    }

    .senderEditor .chat-placeholder-wrap {
      font-size: var(--fs-body);
      font-style: normal;
      line-height: 24px;
    }

    .editingBanner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 3px 12px;
      border-bottom: 1px solid var(--el-border-color-lighter);
      color: var(--el-text-color-secondary);
      font-size: var(--fs-caption);
    }

    .senderEditor .chat-tag-mention {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      vertical-align: middle;
      border-radius: var(--el-border-radius-small);
      background: var(--el-color-primary-light-9);
      color: var(--color-accent);
      white-space: normal;
      overflow-wrap: anywhere;
      cursor: pointer;

      .agentMentionThumbnail {
        display: inline-flex;
        flex-shrink: 0;

        .mentionThumbnail { width: 24px; height: 24px; border-radius: var(--radius-xs); }
      }
      .agentMentionLabel { min-width: 0; }
    }

    // 底栏固定单行：左侧模式与模型可压缩，右侧按钮组不换行，保证同一基线。
    .senderActions {
      display: flex;
      flex-wrap: nowrap;
      justify-content: flex-start;
      align-items: center;
      gap: 2px;
      min-width: 0;
      overflow: hidden;
      padding: 2px 6px 6px;

      > .el-button {
        margin-left: 0;
      }

      .senderRight {
        display: flex;
        flex: 0 1 auto;
        align-items: center;
        gap: 2px;
        min-width: 0;
        margin-inline-start: auto;
      }

      // 中间图标区空间不足时裁切，发送键永远占位可见（ChatCut 同样裁切处理）。
      .senderRightIcons {
        display: flex;
        flex: 0 1 auto;
        gap: 2px;
        align-items: center;
        min-width: 0;
        overflow: hidden;
      }

      // 图标保持自身尺寸，空间不足由外层裁切，而不是把图标压扁。
      .senderRightIcons > * { flex: 0 0 auto; }
      .senderRight > .sendButton { flex: 0 0 auto; }

      // 统一控件高度，避免一排里 28/30/32/34 混用。
      .senderRight > .el-button,
      .senderRight .addMenuTrigger {
        width: 28px;
        height: 28px;
        min-height: 28px;
        margin: 0;
        padding: 0;
      }

      // 空间不足时按 ChatCut 直接裁切左侧，右侧按钮与发送键始终保留。
      .senderLeft {
        display: flex;
        flex: 1 1 auto;
        gap: 2px;
        align-items: center;
        min-width: 0;
        overflow: hidden;
      }

      .modelPopover {
        flex: 0 1 auto;
        min-width: 0;

        .modelButton {
          height: 28px;
          min-height: 28px;
          padding-block: 0;

          // 与 ChatCut 一致：模型只显示图标与箭头，名称在弹层内可见，避免窄栏挤爆整行。
          .modelName {
            display: none;
          }
        }
      }

      .contextButton {
        width: 24px;
        height: 24px;
        flex-shrink: 0;
        margin: 0;
        padding: 0;

        &.is-text {
          background-color: transparent;
        }
      }

      .voiceButton {
        width: 28px;
        height: 28px;
        flex-shrink: 0;
        padding: 0;
        color: var(--el-text-color-secondary);

        &.voiceActive {
          background-color: var(--color-accent);
          color: var(--color-brand-ink);
          box-shadow: 0 0 0 4px var(--el-color-primary-light-8);
        }
      }

      .stopButton {
        width: 28px;
        height: 28px;
        flex-shrink: 0;
        padding: 0;
        color: var(--el-text-color-regular);
      }

      // 341 §7.2：日常主按钮改中性（浅底深字 + 细边框），橙色只留首次引导与激活态。
      .sendButton {
        width: 28px;
        height: 28px;
        flex-shrink: 0;
        margin: 0;
        color: var(--el-text-color-primary);
        background: var(--el-bg-color-overlay);
        border: 1px solid var(--color-border-input);
        box-shadow: none;

        &:hover:not(.is-disabled) { background: var(--el-fill-color-light); border-color: var(--color-border-input); }
        &.is-disabled { color: var(--el-text-color-disabled); background: var(--el-fill-color); border-color: var(--el-border-color-lighter); }
      }
    }
  }
  .mentionMenu .mentionButton, .skillMenu .skillButton { display: none; }

}

.addMenu {
  display: flex;
  flex-direction: column;

  .addMenuDivider { height: 1px; margin: 4px 6px; background: var(--el-border-color-lighter); }

  .addMenuItem {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 9px 10px;
    color: var(--el-text-color-primary);
    font: inherit;
    font-size: var(--fs-body-sm);
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--radius-lg);
    cursor: pointer;

    &:hover, &:focus-visible { background: var(--el-fill-color-light); outline: none; }

    span { flex: 1; }

    em {
      color: var(--el-text-color-secondary);
      font-size: var(--fs-caption-2);
      font-style: normal;
    }
  }
}
</style>
