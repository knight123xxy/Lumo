<template>
  <div class="messageViewport t-chat t-chat--normal">
    <div ref="messageList" class="messageList t-chat__list" role="region" aria-label="对话消息" tabindex="0">
      <chat-item v-if="!messages.length && !disabled" role="assistant" variant="text">
        <template #content>
          <section class="welcomeMessage" aria-label="开始新对话">
            <div class="welcomeHeader">
              <span class="welcomeIcon" aria-hidden="true"><lumoLogo class="welcomeLogo" /></span>
              <div>
                <p class="welcomeLabel">你好，我是 Lumo 助手</p>
                <h3>{{ isEditingMode ? translate('从一次剪辑开始') : '从一个想法开始' }}</h3>
              </div>
            </div>
            <p class="welcomeDescription">{{ isEditingMode ? translate('先导入素材，或告诉我你想剪出怎样的视频。') : '聊聊你的故事、画面或镜头，让我们一起把想法落到画布上。' }}</p>
            <div class="welcomeSuggestions">
              <button v-for="item in welcomeSuggestions" :key="item.label" class="welcomeSuggestion" type="button" :disabled="locked" :aria-label="`填入提示：${item.label}`" @click="emit('fillPrompt', item.prompt)">
                <img v-if="item.cover" class="suggestionCover" :src="item.cover" alt="" loading="lazy" />
                <span v-else class="suggestionCover suggestionCoverIcon"><component :is="item.icon" :size="18" aria-hidden="true" /></span>
                <span class="suggestionContent"><strong>{{ item.label }}</strong></span>
              </button>
            </div>
            <p class="welcomeHint">点击填入提示，也可以直接输入，或添加图片、视频和文档。</p>
          </section>
        </template>
      </chat-item>
      <div class="messageSpace" :style="{ height: `${messageVirtualizer.getTotalSize()}px` }">
        <div
          v-for="{ item, row } in visibleMessages"
          :key="item.id"
          :ref="measureMessage"
          :data-index="row.index"
          :data-message-id="item.id"
          :data-live-message="item.streaming || item.id === browserMessages.liveMessageId || undefined"
          class="messageRow"
          :style="{ transform: `translateY(${row.start}px)` }"
          :class="{ userMessage: item.role === 'user', editingMessage: editingId === item.id }">
          <chat-item :role="item.role" :variant="item.role === 'user' ? 'base' : 'text'" :textLoading="!!item.streaming && !compacting && !item.parts?.some(part => part.type === 'tool' || part.content)" animation="moving" @vue:updated="measureMessage($event.el?.parentElement ?? null)">
            <template #content>
              <div class="messageContent">
                <span v-if="item.role === 'user' && item.delivery?.mode === 'steer'" class="steeringLabel" title="当前任务的补充引导，已完成的操作不会撤销"><icon-corner-down-right :size="14" aria-hidden="true" />引导</span>
                <div v-if="item.report" class="reportHeader"><icon-users-group :size="14" />{{ item.report.name }} 上报</div>
                <div v-if="item.agentMessage" class="reportHeader"><icon-users-group :size="14" />来自 {{ item.agentMessage.fromName }} 的消息</div>
                <template v-for="part in item.parts" :key="part.id">
                  <template v-if="part.type === 'thinking' && part.content">
                    <!-- ACT(task-99)：思考进行中只显示最新一行（可点开看全文），结束后默认收起为「思考 X 秒」。 -->
                    <div v-if="isThinkingLive(part, item)" class="messageReasoning thinkingLive" role="button" tabindex="0" aria-label="思考中，点击展开全部思考内容" @click="part.collapsed = false" @keydown.enter.prevent="part.collapsed = false" @keydown.space.prevent="part.collapsed = false">
                      <icon-atom class="thinkingLiveIcon" :size="14" aria-hidden="true" />
                      <span class="thinkingLiveText">{{ thinkingPreview(part) }}</span>
                      <span class="thinkingLiveLabel" aria-hidden="true">
                        <span class="thinkingLiveDots"><i /><i /><i /></span>思考中
                      </span>
                      <icon-chevron-right class="thinkingLiveChevron" :size="12" aria-hidden="true" />
                    </div>
                    <chat-reasoning v-else class="messageReasoning" :collapsed="part.collapsed ?? true" expandIconPlacement="left" @update:collapsed="part.collapsed = $event">
                      <template #expandIcon><component :is="(part.collapsed ?? true) ? IconChevronRight : IconChevronDown" :size="14" aria-hidden="true" /></template>
                      <template #header>
                        <span class="reasoningHeader">
                          <icon-atom :size="14" />
                          <span>思考</span>
                          <span v-if="part.duration !== undefined" class="thinkingDuration">{{ part.duration.toFixed(1) }} 秒</span>
                        </span>
                      </template>
                      <messageMarkdown v-if="!(part.collapsed ?? true)" :content="part.content" :streaming="!!item.streaming" :directory="directory" />
                    </chat-reasoning>
                  </template>
                  <toolMessage v-else-if="part.type === 'tool' && !isBrowserTool(part.tool)" v-model:collapsed="part.collapsed" :tool="part.tool" :directory="directory" @copy="emit('copy', $event)" />
                  <assistantMessage v-else-if="item.role === 'assistant' && part.type === 'text' && part.content" :content="part.content" :streaming="!!item.streaming" :directory="directory" />
                  <messageMarkdown v-else-if="part.type === 'text' && part.content" :content="part.content" :streaming="!!item.streaming" :directory="directory" />
                </template>
                <attachmentList v-if="item.attachments?.length" :attachments="item.attachments" :directory="directory" />
                <div v-if="item.role === 'user'" class="messageText"><mentionContent :content="item.content" :mentions="item.mentions" :directory="directory" /></div>
                <div v-if="item.role === 'user' && mediaMetaText(item)" class="mediaMetaChip" :title="mediaMetaText(item)">{{ mediaMetaText(item) }}</div>
                <div v-if="item.error" class="messageError" role="alert">{{ item.error }}</div>
              </div>
            </template>
          </chat-item>
          <div v-if="!item.streaming" class="messageActions">
            <template v-if="editingId === item.id">
              <el-button text size="small" :disabled="busy || deletingId !== undefined || voiceActive" @click="emit('cancelEdit')"><icon-x :size="14" />取消</el-button>
              <span class="editingHint">正在下方编辑</span>
            </template>
            <template v-else>
              <el-button v-if="item.content" class="messageAction" text circle aria-label="复制消息" title="复制消息" @click="emit('copy', mentionPlainText(item.content, item.mentions))"><icon-copy :size="14" /></el-button>
              <template v-if="item.role === 'user'">
                <el-button class="messageAction" text circle :disabled="locked || remoteRunning" aria-label="编辑消息" title="编辑消息" @click="emit('edit', item)"><icon-pencil :size="14" /></el-button>
              </template>
              <el-button v-if="!item.report && !item.agentMessage" class="messageAction" text circle :loading="branchingId === item.id" :disabled="locked || remoteRunning || !(item.entryId || item.replyTo)" aria-label="从此消息创建分支" title="从此消息创建分支" @click="emit('branch', item)"><icon-arrow-fork v-if="branchingId !== item.id" :size="14" style="transform: rotate(90deg)" aria-hidden="true" /></el-button>
              <el-button v-if="!item.report && !item.agentMessage" class="messageAction" text circle :loading="deletingId === item.id" :disabled="locked || remoteRunning" aria-label="删除消息" title="删除消息" @click="emit('delete', item)"><icon-trash v-if="deletingId !== item.id" :size="14" /></el-button>
            </template>
          </div>
          <browserPanel v-if="browserMessages.tools.has(item.id)" class="browserPreview" :tools="browserMessages.tools.get(item.id)!" :directory="directory" :active="active" :live="item.id === browserMessages.liveMessageId" />
        </div>
      </div>
    </div>
    <el-button v-if="messages.length && !atLatestMessage" class="scrollBottom" circle aria-label="回到最新消息" title="回到最新消息" @click="messageVirtualizer.scrollToEnd()"><icon-arrow-down :size="18" /></el-button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUpdated, ref, watch, type ComponentPublicInstance } from "vue";
import { defaultRangeExtractor, observeElementRect, useVirtualizer } from "@tanstack/vue-virtual";
import { translate } from "@lumo/i18n/vue";
import { IconArrowDown, IconArrowFork, IconArrowUpRight, IconAtom, IconChartBar, IconChevronDown, IconChevronRight, IconCopy, IconCornerDownRight, IconMovie, IconPencil, IconPhoto, IconTrash, IconUsersGroup, IconVector, IconX } from "@tabler/icons-vue";
import lumoLogo from "@/components/lumoLogo.vue";
import browserPanel from "@lumo/tool-browser/panel";
import { isBrowserTool } from "@lumo/tool-browser/client";
import type { AgentToolCall } from "@lumo/server/agent/types";
import chatItem from "@tdesign-vue-next/chat/es/chat-item";
import chatReasoning from "@tdesign-vue-next/chat/es/chat-reasoning";
import messageMarkdown from "@/components/messageMarkdown.vue";
import attachmentList from "../attachmentList.vue";
import mentionContent from "../mentionContent.vue";
import { mentionPlainText } from "../mentionText";
import toolMessage from "../toolMessage.vue";
import assistantMessage from "./assistantMessage.vue";
import type { AgentMessage } from "../types";
import "tdesign-vue-next/es/style/index.css";
import "@tdesign-vue-next/chat/es/style/index.css";

const props = defineProps<{ messages: AgentMessage[]; conversationMode?: "canvas" | "edit"; directory?: string; active: boolean; disabled: boolean; locked: boolean; busy: boolean; remoteRunning: boolean; compacting: boolean; editingId?: string; deletingId?: string; branchingId?: string; voiceActive: boolean }>();
const emit = defineEmits<{ fillPrompt: [prompt: string]; copy: [content: string]; edit: [message: AgentMessage]; branch: [message: AgentMessage]; delete: [message: AgentMessage]; cancelEdit: [] }>();
type MediaMeta = { type?: string; label?: string; ratio?: string; size?: string; resolution?: string; duration?: number; count?: number; voice?: string };
const mediaTypeLabels: Record<string, string> = { image: "图片", video: "视频", audio: "语音" };
// ACT(task-54): 生成模式的参数摘要 chip。老消息没有 mediaMeta 时返回空串，不渲染也不报错。
function mediaMetaText(message: AgentMessage) {
  const meta = (message as AgentMessage & { mediaMeta?: MediaMeta }).mediaMeta;
  if (!meta || typeof meta !== "object") return "";
  const parts: string[] = [];
  if (meta.ratio) parts.push(meta.ratio);
  if (meta.size) parts.push(String(meta.size).replace(/x/i, "×"));
  if (meta.resolution) parts.push(meta.resolution);
  if (typeof meta.duration === "number" && meta.duration > 0) parts.push(`${meta.duration}s`);
  if (typeof meta.count === "number" && meta.count > 1) parts.push(`${meta.count}张`);
  if (meta.voice) parts.push(meta.voice);
  if (meta.label) parts.push(meta.label);
  return [`[${mediaTypeLabels[meta.type ?? ""] ?? meta.type ?? ""}]`, ...parts].filter(Boolean).join(" ");
}

// ACT(task-99)：思考进行中 = 最后一段思考且用户没有手动展开；此时只渲染最新一行。
function isThinkingLive(part: { type: string; content?: string; collapsed?: boolean }, message: AgentMessage) {
  if (!message.streaming || part.collapsed === false) return false;
  const parts = message.parts ?? [];
  return parts[parts.length - 1] === part;
}

function thinkingPreview(part: { content?: string }) {
  const lines = (part.content ?? "").trimEnd().split(/\r?\n/).filter(line => line.trim());
  const latest = (lines[lines.length - 1] ?? "").replace(/^[#>*\-\s`]+/, "").trim();
  return latest || "正在思考…";
}

const browserMessages = computed(() => {
  const groups = new Map<string, { id: string; tools: AgentToolCall[] }>();
  const taskIds = new Map<string, string>();
  let turnId: string | undefined;
  let liveMessageId: string | undefined;
  for (const message of props.messages) {
    if (message.role === "user") {
      const userId = message.entryId ?? message.id;
      const taskId = message.delivery?.taskMessageId ?? userId;
      taskIds.set(userId, taskId);
      if (taskId !== turnId) {
        turnId = taskId;
        liveMessageId = undefined;
      }
      continue;
    }
    const taskId = message.delivery?.taskMessageId ?? (message.replyTo ? taskIds.get(message.replyTo) ?? message.replyTo : undefined);
    if (taskId && taskId !== turnId) {
      turnId = taskId;
      liveMessageId = undefined;
    }
    const tools = message.parts?.flatMap(part => part.type === "tool" && isBrowserTool(part.tool) ? [part.tool] : []);
    if (!tools?.length) continue;
    const replyId = turnId ?? message.id;
    let group = groups.get(replyId);
    if (!group) { group = { id: message.id, tools: [] }; groups.set(replyId, group); }
    group.tools.push(...tools);
    liveMessageId = group.id;
  }
  return { tools: new Map([...groups.values()].map(group => [group.id, group.tools])), liveMessageId };
});
// 同轮浏览器调用共用该轮首条浏览器消息底部的画面，原始工具记录仍完整保留。
const displayedMessages = computed(() => props.messages.filter(message => browserMessages.value.tools.has(message.id) || message.role === "user" || message.error || message.report || message.agentMessage || message.attachments?.length ||
  !message.parts?.length || message.parts.some(part => part.type !== "tool" || !isBrowserTool(part.tool))));
const messageList = ref<HTMLDivElement>();
const atLatestMessage = ref(true);
let messageListInitialized = false;
let messageScrollOffset = 0;
const messageKeys = computed(() => displayedMessages.value.map(item => item.id));
// ACT: 只常驻当前轮的实时画面，历史浏览器消息仍按需挂载，避免长对话累积连接和 DOM。
const retainedMessages = computed(() => displayedMessages.value.flatMap((item, index) => item.streaming || item.id === props.editingId || item.id === browserMessages.value.liveMessageId ? [index] : []));
const messageVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>(computed(() => {
  const keys = messageKeys.value;
  const retained = retainedMessages.value;
  return {
    count: keys.length,
    getScrollElement: () => messageList.value ?? null,
    getItemKey: (index: number) => keys[index]!,
    estimateSize: () => 240,
    overscan: 4,
    paddingStart: 12,
    anchorTo: "end" as const,
    followOnAppend: true,
    scrollEndThreshold: 48,
    measureElement: (element, _entry, instance) => {
      const height = props.active ? element.offsetHeight : 0;
      if (height) return height;
      // active 先于祖先 v-show 恢复；隐藏时不能把零高度写入缓存。
      const index = instance.indexFromElement(element);
      return instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? instance.options.estimateSize(index);
    },
    // ACT: v-show 隐藏时保留视口与行高，避免零尺寸清空正在输入的工具表单。
    observeElementRect: (instance, onChange) => observeElementRect(instance, rect => { if (rect.height) onChange(rect); }),
    rangeExtractor: range => [...new Set([...defaultRangeExtractor(range), ...retained])].sort((left, right) => left - right),
    onChange(instance) {
      if (!messageListInitialized || !props.active || !messageList.value?.clientHeight) return;
      atLatestMessage.value = instance.isAtEnd();
      messageScrollOffset = instance.scrollOffset ?? 0;
    },
  };
}));
const visibleMessages = computed(() => messageVirtualizer.value.getVirtualItems().map(row => ({ row, item: displayedMessages.value[row.index]! })));
// Vue 适配层未在尺寸更新后调用此钩子；占位高度提交后补偿被浏览器截断的滚动。
onUpdated(() => messageVirtualizer.value._willUpdate());
let messageMeasurePending = false;

function measureMessage(element: Element | ComponentPublicInstance | null) {
  const instance = messageVirtualizer.value;
  if (!(element instanceof HTMLDivElement)) {
    instance.measureElement(null);
    return;
  }
  instance.measureElement(element);
  if (!props.active || !element.offsetHeight) return;
  const index = instance.indexFromElement(element);
  if (!Number.isInteger(index) || index < 0 || index >= messageKeys.value.length) return;
  const height = element.offsetHeight;
  const changed = instance.itemSizeCache.get(instance.options.getItemKey(index)) !== height;
  // ACT(task-101)：滚动中挂载的行，库会跳过同步测量并保留 estimateSize(240)；长思考行会让总高度忽大忽小，
  // 浏览器随后钳制 scrollTop，出现「滑到一半内容消失/上方空白」。这里无条件写入实测高度。
  instance.resizeItem(index, height);
  if (!changed || !atLatestMessage.value || !element.dataset.liveMessage || messageMeasurePending) return;
  messageMeasurePending = true;
  void nextTick(() => {
    messageMeasurePending = false;
    if (props.active && atLatestMessage.value) instance.scrollToEnd();
  });
}

watch([() => props.active, messageList], async ([active, element]) => {
  if (!active || !element) return;
  await nextTick();
  if (!props.active) return;
  if (!messageListInitialized || atLatestMessage.value) messageVirtualizer.value.scrollToEnd();
  else messageVirtualizer.value.scrollToOffset(messageScrollOffset);
  messageListInitialized = true;
}, { immediate: true, flush: "post" });
const isEditingMode = computed(() => props.conversationMode === "edit");
type WelcomeSuggestion = { label: string; description?: string; cover?: string; icon: typeof IconMovie; prompt: string };
const canvasSuggestions: WelcomeSuggestion[] = [
  { label: "搭建创作画布", description: "把创意串成清晰的节点流程", icon: IconVector, prompt: "帮我搭建一个创作画布，先和我确认需要的节点与流程。" },
  { label: "梳理故事分镜", description: "拆解故事，安排画面与镜头", icon: IconMovie, prompt: "帮我把故事整理成分镜，先和我确认故事内容、时长和画面风格。" },
  { label: "生成图片素材", description: "为角色和场景寻找视觉方向", icon: IconPhoto, prompt: "帮我生成图片素材，先和我确认画面内容、风格和使用的模型。" },
];
// 剪辑模式入口卡：缩略图取应用市场案例封面，点击只把提示词写进输入框，不直接提交。
const editingSuggestions: WelcomeSuggestion[] = [
  { label: "口播剪辑", cover: "/covers/talking-head.png", icon: IconMovie,
    prompt: "把这条口播剪成一条节奏紧凑的成片。先确认目标时长和用途，再决定去掉哪些停顿和口癖。" },
  { label: "数据播报", cover: "/cases/dataBrief.jpg", icon: IconChartBar,
    prompt: "把这份数据做成一分钟的数据播报。先确认关键数字和结论，再决定图表形式。" },
  { label: "竖屏卡点", cover: "/cases/verticalBeat.jpg", icon: IconMovie,
    prompt: "做一条竖屏卡点视频。先确认音乐节奏点与素材数量，再安排每个卡点的画面。" },
  { label: "爆款复刻", cover: "/cases/productThree.jpg", icon: IconVector,
    prompt: "复刻这条爆款的节奏与结构。先确认参考视频、要保留的镜头语言和可替换的素材。" },
  { label: "AI 短片", cover: "/cases/amber-noir.jpg", icon: IconMovie,
    prompt: "做一条 AI 剧情短片。先写清角色、场景和剧情转折，再逐镜生成。" },
  { label: "MG 动画", cover: "/cases/blueprint-stone.jpg", icon: IconVector,
    prompt: "用 MG 动画讲清一个概念。先确认要动的信息层级和配色风格。" },
];
const welcomeSuggestions = computed(() => isEditingMode.value ? editingSuggestions : canvasSuggestions);
</script>

<style lang="scss">
.agentConversation {
  .messageViewport {
    flex: 1;
    min-height: 0;

    .messageList {
      overflow-anchor: none;
      scrollbar-gutter: stable;
    }

    .messageSpace {
      position: relative;
      width: 100%;
    }

    .scrollBottom {
      position: absolute;
      right: 16px;
      bottom: 12px;
      z-index: 1;
    }

    .welcomeMessage {
      display: flex;
      flex-direction: column;
      gap: 18px;
      padding: 28px 16px 16px;
      color: var(--el-text-color-primary);

      .welcomeHeader {
        display: flex;
        align-items: center;
        gap: 12px;

        .welcomeIcon {
          display: grid;
          place-items: center;
          flex-shrink: 0;
          width: 42px;
          height: 42px;
          border-radius: var(--ui-radius-large);
          background: var(--el-color-primary-light-9);
          color: var(--color-accent);

          .welcomeLogo {
            width: 28px;
            height: 28px;
          }
        }

        .welcomeLabel { margin: 0 0 4px; font-size: var(--fs-caption); color: var(--el-text-color-secondary); }
        h3 { margin: 0; font-size: var(--fs-title-sm); font-weight: 600; line-height: 1.4; }
      }

      .welcomeDescription { margin: 0; font-size: var(--fs-body-sm); line-height: 1.7; color: var(--el-text-color-regular); }

      .welcomeSuggestions {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        margin-top: 14px;

        .welcomeSuggestion {
          display: flex;
          gap: 9px;
          align-items: center;
          min-width: 0;
          padding: 7px 9px 7px 7px;
          color: var(--el-text-color-regular);
          font: inherit;
          font-size: var(--fs-label);
          text-align: start;
          background: var(--el-bg-color);
          border: 1px solid var(--el-border-color-lighter);
          border-radius: var(--radius-lg);
          cursor: pointer;
          transition: border-color .15s ease, background-color .15s ease;

          &:hover:not(:disabled) { border-color: var(--el-color-primary-light-5); background: var(--el-fill-color-light); }
          &:disabled { opacity: .5; cursor: not-allowed; }
        }

        .suggestionCover {
          flex: 0 0 auto;
          width: 34px;
          height: 30px;
          object-fit: cover;
          background: var(--el-fill-color);
          border-radius: var(--radius-md);
        }

        .suggestionCoverIcon { display: grid; place-items: center; color: var(--el-text-color-placeholder); }

        .suggestionContent {
          min-width: 0;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;

          strong { font-weight: 600; }
        }
      }

      .welcomeHint { margin: 0; font-size: var(--fs-caption); line-height: 1.6; color: var(--el-text-color-secondary); }
    }

    .messageRow {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      box-sizing: border-box;
      padding: 0 12px 12px;

      @media (hover: hover) {
        &:not(:hover):not(:has(:focus-visible)) {
          .messageActions {
            opacity: 0;
            pointer-events: none;
          }
        }
      }

      .messageActions {
        display: flex;
        align-items: center;
        gap: 4px;
        margin-top: 4px;

        .el-button {
          margin: 0;

          .tabler-icon {
            flex-shrink: 0;
          }
        }

        .messageAction {
          width: 24px;
          height: 24px;
          padding: 0;
          color: var(--el-text-color-secondary);
        }
      }

      .browserPreview { margin-top: 6px; }

      &.userMessage .messageActions {
        justify-content: flex-end;
      }

      &.editingMessage .t-chat__inner.user .t-chat__content .t-chat__detail {
        width: 100%;
        max-width: 100%;
        padding: 0;
        background: transparent;
      }
    }

    .t-chat__inner {
      margin-bottom: 0;

      .t-chat__content {
        min-width: 0;
        padding-top: 0;

        .t-chat__detail {
          width: 100%;
          max-width: 100%;
          padding: 0;
        }
      }

      &.user .t-chat__content .t-chat__detail {
        width: auto;
        max-width: 80%;
        padding: 6px 10px;
        border-radius: calc(var(--ui-radius) * 1.25);
        background: color-mix(in srgb, var(--el-text-color-secondary) 12%, var(--el-bg-color));
      }
    }

    .messageContent {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      overflow-wrap: anywhere;
      color: var(--el-text-color-primary);

      .steeringLabel {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        align-self: flex-start;
        color: var(--el-text-color-secondary);
        font-size: var(--fs-caption);
        line-height: 18px;
      }

      .messageReasoning {
        padding-top: 0;

        .t-collapse-panel__wrapper {
          background: transparent;

          .t-collapse-panel__header {
            padding: 2px 0;
            font-size: var(--fs-body-sm);
            line-height: 20px;
          }

          .t-collapse-panel__icon {
            width: 16px;
            height: 20px;
            margin-right: 6px;
            color: var(--el-text-color-secondary);
          }

          .t-collapse-panel__body {
            background: transparent;

            .t-collapse-panel__content {
              padding: 4px 0 4px 22px;
              background: transparent;
              color: var(--el-text-color-secondary);
            }
          }
        }
      }

      .thinkingLive {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 2px 0;
        color: var(--el-text-color-secondary);
        font-size: var(--fs-body-sm);
        line-height: 20px;
        cursor: pointer;
        user-select: none;

        &:hover .thinkingLiveText { color: var(--el-text-color-regular); }
        &:focus-visible { outline: 2px solid var(--el-color-primary-light-5); outline-offset: 2px; border-radius: 4px; }

        .thinkingLiveIcon { flex-shrink: 0; color: var(--el-text-color-secondary); }

        .thinkingLiveText {
          min-width: 0;
          flex: 1;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          transition: color 0.15s;
        }

        .thinkingLiveLabel {
          flex-shrink: 0;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          color: var(--el-text-color-placeholder);
          font-size: var(--fs-caption);
        }

        .thinkingLiveChevron { flex-shrink: 0; color: var(--el-text-color-placeholder); }

        .thinkingLiveDots {
          display: inline-flex;
          align-items: flex-end;
          gap: 2px;

          i {
            width: 3px;
            height: 3px;
            border-radius: 50%;
            background: currentColor;
            animation: thinkingLiveBlink 1.2s infinite ease-in-out;

            &:nth-child(2) { animation-delay: 0.2s; }
            &:nth-child(3) { animation-delay: 0.4s; }
          }
        }
      }

      .reasoningHeader {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        color: var(--el-text-color-secondary);

        .thinkingDuration {
          font-variant-numeric: tabular-nums;
        }
      }

      .mediaMetaChip {
  margin-top: 4px;
  color: var(--el-text-color-secondary);
  font-size: var(--fs-caption-2);
  line-height: 1.6;
  user-select: none;
}

.messageText {
        white-space: pre-wrap;
        font-size: var(--fs-body-sm);
        line-height: 1.6;
      }

      .messageError {
        color: var(--el-color-danger);
        font-size: var(--fs-caption);
      }

      .reportHeader {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--el-text-color-secondary);
        font-size: var(--fs-caption);
      }

      .messageMarkdown {
        display: block;
        min-width: 0;
        max-width: 100%;
        font-size: var(--fs-body-sm);
        line-height: 1.6;
      }
    }
  }
}
@keyframes thinkingLiveBlink {
  0%, 80%, 100% { opacity: 0.25; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-1px); }
}
</style>
