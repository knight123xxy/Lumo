<template>
  <div class="agentConversation">
    <messageList
      :messages="messages"
      :conversationMode="conversationMode"
      :directory="directory"
      :active="active"
      :disabled="disabled"
      :locked="locked"
      :busy="busy"
      :remoteRunning="remoteRunning"
      :compacting="compacting"
      :editingId="editingId"
      :deletingId="deletingId"
      :branchingId="branchingId"
      :voiceActive="voiceActive"
      @fillPrompt="input?.fillPrompt($event)"
      @copy="copyMessage"
      @edit="input?.editMessage($event)"
      @branch="!locked && !remoteRunning && emit('branch', $event)"
      @delete="deleteMessage"
      @cancelEdit="input?.cancelEdit()" />
    <div v-if="compacting" class="compactionStatus" role="status">
      <el-icon class="is-loading" aria-hidden="true"><icon-loader-2 :size="14" /></el-icon>
      <span>正在压缩上下文…</span>
    </div>
    <section v-if="queuedMessages.length" class="messageQueue" aria-label="排队消息">
      <div v-for="message in queuedMessages" :key="message.id" class="queueMessage">
        <icon-list-details class="queueIcon" :size="14" aria-hidden="true" />
        <p class="queueContent" :title="message.content">{{ message.content }}</p>
        <div class="queueActions">
          <el-button class="queueSteer" text size="small" :disabled="queueLocked" :loading="queueAction?.id === message.id && queueAction.type === 'steer'" title="发送引导，按这条消息继续当前任务，已完成的操作不会撤销" @click="updateQueuedMessage(message, 'steer')">
            <icon-corner-down-right v-if="!(queueAction?.id === message.id && queueAction.type === 'steer')" :size="14" aria-hidden="true" />
            <span>引导</span>
          </el-button>
          <el-button class="queueIconButton" text circle :disabled="queueLocked" :loading="queueAction?.id === message.id && queueAction.type === 'delete'" aria-label="删除排队消息" title="删除" @click="updateQueuedMessage(message, 'delete')"><icon-trash v-if="!(queueAction?.id === message.id && queueAction.type === 'delete')" :size="14" /></el-button>
          <el-button class="queueIconButton" text circle :disabled="queueLocked" :loading="queueAction?.id === message.id && queueAction.type === 'edit'" aria-label="编辑排队消息" title="编辑，暂时移出队列" @click="updateQueuedMessage(message, 'edit')"><icon-pencil v-if="!(queueAction?.id === message.id && queueAction.type === 'edit')" :size="14" /></el-button>
        </div>
      </div>
    </section>
    <messageInput
      ref="input"
      v-model:selectedModel="selectedModel"
      v-model:reasoningEffort="reasoningEffort"
      v-model:editingId="editingId"
      v-model:voiceActive="voiceActive"
      v-model:restoringAttachment="restoringAttachment"
      :active="active"
      :disabled="disabled || compacting || (busy && (!sessionFile || !remoteRunning))"
      :busy="busy"
      :submitting="submitting"
      :remoteRunning="remoteRunning"
      :stopping="stopping || projectStops > 0"
      :deletingId="deletingId"
      :directory="directory"
      :contextUsage="contextUsage"
      :stats="stats"
      :contextWindow="contextWindow"
      @submit="submitMessage"
      @stop="stopMessage" />
  </div>
</template>

<script setup lang="ts">
import { locale, translate } from "@lumo/i18n/vue";
import { computed, inject, onBeforeUnmount, reactive, ref, watch } from "vue";
import axios from "axios";
import { IconCornerDownRight, IconListDetails, IconLoader2, IconPencil, IconTrash } from "@tabler/icons-vue";
import { ElMessage } from "element-plus";
import { getReadableFileExtension, getReadableFileMimeType } from "@lumo/server/documentFormats";
import { useNodeModelSelection } from "@lumo/nodes-scaffold/nodeAi";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { onAgentStopped, stopAgent } from "@/lib/agentControl";
import { writeClipboardText } from "@/lib/clipboard";
import { showNotification } from "@/lib/notification";
import anonymousData from "@/lib/anonymousData";
import { desktopAccountUser } from "@/lib/lumoAccountService";
import { getDefaultModelKey, modelUnavailableReason } from "@/components/settings/panels/model/defaultModels";
import { modelChoices, refreshModelChoices } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import type { AgentAttachment, AgentConversation, AgentMessage } from "./types";
import type { AgentEvent, AgentQueue, AgentQueuedMessage } from "@lumo/server/agent/types";
import { createConversationStream, createReplyStream, readAgentEvents } from "./replyStream";
import { mentionPlainText } from "./mentionText";
import type { CanvasContext } from "@lumo/tool-canvas/runtime";
import messageList from "./conversation/messageList.vue";
import messageInput from "./conversation/messageInput.vue";

const props = defineProps<{ active: boolean; conversationMode?: "canvas" | "edit"; initialSession: AgentConversation | null; initialModel?: string; sessionFile?: string; disabled: boolean; branchingId?: string }>();
const emit = defineEmits<{ session: [file: string]; sent: [prompt: string]; event: [event: AgentEvent]; branch: [message: AgentMessage] }>();
const workspaceStore = useWorkspaceStore();
const directory = workspaceStore.project?.directory;
const createCanvasContext = inject<(() => CanvasContext | undefined) | undefined>("canvas", undefined);
const messages = ref<AgentMessage[]>((props.initialSession?.messages ?? []).map(message => ({ ...message })));
const stream = createConversationStream(messages);
const remoteRunning = ref(props.initialSession?.running ?? false);
const stats = ref(props.initialSession?.stats);
const contextUsage = ref(props.initialSession?.contextUsage);
const busy = ref(false);
const submitting = ref(false);
const queue = ref<AgentQueue>(props.initialSession?.queue ?? { runId: "", revision: 0, steering: [], followUp: [] });
const queueAction = ref<{ id: string; type: "steer" | "delete" | "edit" }>();
const queuedMessages = computed(() => queue.value.followUp);
const stopping = ref(false);
const projectStops = ref(0);
const compacting = ref(false);
const deletingId = ref<string>();
const restoringAttachment = ref(false);
const input = ref<InstanceType<typeof messageInput>>();
const voiceActive = ref(false);
const locked = computed(() => props.disabled || busy.value || submitting.value || stopping.value || projectStops.value > 0 || deletingId.value !== undefined || restoringAttachment.value || voiceActive.value);
const editingId = ref<string>();
const queueLocked = computed(() => !props.active || props.disabled || submitting.value || stopping.value || projectStops.value > 0
  || compacting.value || deletingId.value !== undefined || restoringAttachment.value || voiceActive.value || editingId.value !== undefined);
let controller: AbortController | undefined;
let queueController: AbortController | undefined;
let runId = props.initialSession?.runId;
// 新一轮结束后仍保留标识，避免旧 HTTP 流重新取得回复归并权。
let lastSessionRunId = runId;
const pendingRunIds = new Set<string>();
let connected = false;
let receivingForwardedStream = false;
const pendingMessage = props.initialSession?.parentFile ? undefined : workspaceStore.pendingAgentMessage;
const selectedModel = ref(pendingMessage?.model ?? (props.initialSession?.providerId && props.initialSession.modelId
  ? JSON.stringify([props.initialSession.providerId, props.initialSession.modelId]) : props.initialModel ?? ""));
const reasoningEffort = ref(pendingMessage?.reasoningEffort ?? props.initialSession?.thinkingLevel ?? "");
const selectedModelChoice = useNodeModelSelection(modelChoices, selectedModel);
const contextWindow = computed(() => contextUsage.value?.contextWindow ?? selectedModelChoice.value?.contextWindow ?? 262144);
function showSteeringMessage(message: AgentQueuedMessage) {
  if (messages.value.some(item => item.role === "user" && (item.queueId === message.id || item.id === message.id))) return;
  const user = messages.value.findLast(item => item.role === "user");
  messages.value.push({
    id: message.id, queueId: message.id, role: "user", content: message.content,
    delivery: { mode: "steer", taskMessageId: user?.delivery?.taskMessageId ?? user?.entryId ?? user?.id ?? message.id },
  });
}

for (const message of queue.value.steering) showSteeringMessage(message);

function applyQueue(next: AgentQueue) {
  if (!runId || next.runId !== runId || (next.runId === queue.value.runId && next.revision <= queue.value.revision)) return;
  queue.value = { runId: next.runId, revision: next.revision, steering: next.steering, followUp: next.followUp };
  for (const message of next.steering) showSteeringMessage(message);
}

function clearQueue() {
  queue.value = { ...queue.value, steering: [], followUp: [] };
}

function applyEvent(event: AgentEvent) {
  switch (event.type) {
    case "subAgent":
    case "subAgentEvent": emit("event", event); break;
    case "report":
      if (event.parentFile !== props.sessionFile) { emit("event", event); break; }
      if (!messages.value.some(message => message.id === event.id)) messages.value.push({
        id: event.id, role: "assistant", content: event.content,
        parts: [{ id: event.id, type: "text", content: event.content }], report: { file: event.file, name: event.name },
      });
      break;
    case "agentMessage":
      if (event.toFile !== props.sessionFile) { emit("event", event); break; }
      if (!messages.value.some(message => message.id === event.id)) messages.value.push({
        id: event.id, role: "assistant", content: event.content,
        parts: [{ id: event.id, type: "text", content: event.content }],
        agentMessage: { fromFile: event.fromFile, fromName: event.fromName, toFile: event.toFile, toName: event.toName, startsTurn: event.startsTurn },
      });
      if (event.startsTurn) stream.receive(event);
      break;
    case "compaction": compacting.value = event.active; break;
    case "queue": applyQueue(event); break;
    case "session":
      if (runId !== event.runId) {
        stream.finish();
        for (const message of messages.value) {
          if (message.role === "assistant" && message.streaming) createReplyStream(message).finish();
        }
        compacting.value = false;
        clearQueue();
      }
      runId = event.runId;
      lastSessionRunId = event.runId;
      emit("session", event.file);
      break;
    case "stats": stats.value = event.stats; contextUsage.value = event.contextUsage; break;
    default: stream.receive(event);
  }
}

function receiveEvent(event: AgentEvent) {
  if (event.type === "done" || event.type === "error") {
    receivingForwardedStream = false;
    remoteRunning.value = false;
    runId = undefined;
    compacting.value = false;
    clearQueue();
  } else if (["session", "userMessage", "text", "thinking", "tool", "queue", "compaction", "stats"].includes(event.type)) {
    receivingForwardedStream = true;
    if (["session", "userMessage", "text", "thinking", "tool"].includes(event.type)) remoteRunning.value = true;
  }
  applyEvent(event);
  if (event.type === "done" || event.type === "error") {
    // 历史快照尚未接入实时归并器时，也要结束其中保留的生成状态。
    for (const message of messages.value) {
      if (message.role === "assistant" && message.streaming) createReplyStream(message).finish();
    }
  }
}

defineExpose({ receiveEvent, beginProjectStop, getRunId: () => runId, getSelectedModel: () => selectedModel.value, appendPrompt: (text: string) => input.value?.appendPrompt(text) });

type MediaIntent = {
  type: "image" | "video" | "audio";
  model?: { providerId: string; modelId: string; label: string };
  ratio?: string; size?: string; resolution?: string; duration?: number;
  count?: number; voice?: string; speed?: number; background?: string;
  format?: string; sampleRate?: number;
};

/** 生成模式的隐藏指令：告诉文本模型用 generateMediaInPanel 按用户选的模型与参数生成。 */
// ACT: 老会话里用户消息混过隐藏指令，展示前剥掉（只影响展示，不改历史文件）。
function stripMediaHint(content: string) {
  return content.includes("【生成模式】") ? content.split(/\n\n【生成模式】/)[0] ?? content : content;
}

function buildMediaHint(intent: MediaIntent) {
  const lines = [
    "【生成模式】用户在界面里选择了生成模式，请调用 generateMediaInPanel 工具生成，不要直接回复文字。",
    `- type: ${intent.type}`,
    intent.model ? `- model: ${intent.model.providerId}/${intent.model.modelId}` : "",
    intent.ratio ? `- aspectRatio: ${intent.ratio}` : "",
    intent.type === "image" && intent.size ? `- size(分辨率): ${intent.size}` : "",
    intent.type === "video" && intent.resolution ? `- resolution: ${intent.resolution}` : "",
    intent.type === "video" && intent.duration ? `- duration: ${intent.duration}` : "",
    intent.type === "audio" && intent.voice ? `- voice: ${intent.voice}` : "",
    intent.type === "audio" && typeof intent.speed === "number" && intent.speed !== 1 ? `- speed: ${intent.speed}` : "",
    intent.type === "audio" && intent.format ? `- format: ${intent.format}` : "",
    intent.type === "audio" && intent.sampleRate ? `- sampleRate: ${intent.sampleRate}` : "",
    intent.count && intent.count > 1 ? `- count: ${intent.count}` : "",
    intent.background === "transparent" ? "- background: transparent" : "",
    "请严格使用上面的参数；生成后只用一句话说明结论（如「已生成 2 张」），不要再贴图片、markdown 图片链接或重复粘贴产物路径——工具结果卡片会展示它们。支持用户继续追加修改（如「再大一点」「换成蓝色」）。",
  ].filter(Boolean);
  return lines.join("\n");
}

function submitMessage(mode?: "steer" | "followUp") {
  if (busy.value || remoteRunning.value) return sendQueuedMessage(mode ?? "followUp");
  return sendMessage(editingId.value ? messages.value.find(item => item.id === editingId.value) : undefined);
}

async function sendQueuedMessage(streamingBehavior: "steer" | "followUp") {
  const instance = input.value;
  const draft = instance?.getDraft();
  const prompt = draft?.prompt.trim();
  const model = selectedModelChoice.value;
  const expectedRunId = runId;
  const sessionFile = props.sessionFile;
  if (!props.active || props.disabled || submitting.value || stopping.value || projectStops.value > 0 || compacting.value
    || deletingId.value || restoringAttachment.value || voiceActive.value || editingId.value || !instance || !draft || !prompt) return;
  if (draft.attachments.length || draft.mentionedIds.length) return ElMessage.warning("生成中的排队和引导仅支持文字，附件和提及请在本轮结束后发送");
  if (!directory || !sessionFile || !expectedRunId) return ElMessage.warning("对话正在准备，请稍后发送");
  const queuedUnavailable = modelUnavailableReason(model, modelChoices.value);
  if (queuedUnavailable) return ElMessage.warning(queuedUnavailable);
  const requestController = new AbortController();
  const requestRunId = crypto.randomUUID();
  queueController = requestController;
  submitting.value = true;
  pendingRunIds.add(requestRunId);
  let accepted = false;
  try {
    await refreshModelChoices(true, requestController.signal);
    if (!selectedModelChoice.value) selectedModel.value = getDefaultModelKey("text", modelChoices.value);
    const currentModel = selectedModelChoice.value;
    if (!currentModel) throw new Error(desktopAccountUser.value ? "平台尚未发布文本模型，请联系管理员" : "请先选择模型");
    const response = await fetch("/api/agent", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-lumo-workspace": "1" },
      body: JSON.stringify({ prompt, directory, sessionFile, runId: requestRunId, expectedRunId,
        providerId: currentModel.providerId, modelId: currentModel.modelId, thinkingLevel: reasoningEffort.value || undefined, streamingBehavior }),
      signal: requestController.signal,
    });
    // 队列快照由原回复流发送；这个短请求只确认接收，不能结束或覆盖正在生成的回复。
    for await (const event of readAgentEvents(response, requestController.signal)) {
      if (event.type !== "accepted" || event.runId !== expectedRunId) continue;
      accepted = true;
      if (event.message?.mode === "steer") showSteeringMessage(event.message);
      const currentDraft = instance.getDraft();
      if (input.value === instance && currentDraft.prompt === draft.prompt && !currentDraft.attachments.length && !currentDraft.mentionedIds.length) {
        await instance.clearDraft();
      }
    }
    if (!accepted) throw new Error("服务端未确认接收，请重试");
  } catch (error) {
    if (!accepted && !requestController.signal.aborted) {
      let message = error instanceof Error ? error.message : "发送失败，请重试";
      let refreshed = false;
      if ((error as { terminal?: boolean })?.terminal && !controller && !busy.value && runId === expectedRunId) {
        try {
          const { data } = await axios.get<{ code: number; data: AgentConversation; message?: string }>("/api/agent/get", {
            params: { directory, sessionFile }, headers: { "x-lumo-workspace": "1" }, signal: requestController.signal, timeout: 10000,
          });
          if (data.code !== 200) throw new Error(data.message || "读取对话失败");
          const session = data.data;
          if (!requestController.signal.aborted && !controller && !busy.value && runId === expectedRunId && props.sessionFile === sessionFile
            && input.value === instance && (!session.running || session.runId !== expectedRunId)) {
            stream.finish();
            messages.value = session.messages.map(message => (message.role === "user" ? { ...message, content: stripMediaHint(message.content) } : { ...message }));
            stats.value = session.stats;
            contextUsage.value = session.contextUsage;
            remoteRunning.value = session.running ?? false;
            runId = session.runId;
            receivingForwardedStream = false;
            compacting.value = false;
            queue.value = session.queue ?? { runId: session.runId ?? "", revision: 0, steering: [], followUp: [] };
            for (const message of queue.value.steering) showSteeringMessage(message);
            message = "会话状态已更新，草稿已保留，请重新发送";
            refreshed = true;
          }
        } catch {
          message += "；读取最新会话状态失败，请重新打开对话";
        }
      }
      if (!requestController.signal.aborted) {
        if (refreshed) ElMessage.warning(message);
        else ElMessage.error(message);
      }
    }
  } finally {
    pendingRunIds.delete(requestRunId);
    queueController = undefined;
    submitting.value = false;
  }
}

async function copyMessage(content: string) {
  try {
    await writeClipboardText(content);
    ElMessage.success("已复制");
  } catch {
    ElMessage.error("复制失败，请重试");
  }
}

async function updateQueuedMessage(message: AgentQueuedMessage, action: "steer" | "delete" | "edit") {
  const instance = input.value;
  const draft = instance?.getDraft();
  const queueRunId = queue.value.runId;
  if (queueLocked.value || !instance || !draft || !directory || !props.sessionFile || !queueRunId || queueRunId !== runId) return;
  if (action === "edit" && (draft.prompt.trim() || draft.attachments.length || draft.mentionedIds.length)) {
    return ElMessage.warning("请先发送或清空输入框，再编辑排队消息");
  }
  submitting.value = true;
  queueAction.value = { id: message.id, type: action };
  try {
    // 队列操作不随停止生成中断，避免服务端已完成操作却丢失确认结果。
    const { data } = await axios<{ code: number; message?: string; data: {
      message?: AgentQueuedMessage; queue: AgentQueue;
    } }>({
      url: action === "steer" ? "/api/agent/queue/steer" : "/api/agent/queue",
      method: action === "steer" ? "POST" : "DELETE",
      data: { directory, sessionFile: props.sessionFile, runId: queueRunId, messageId: message.id },
      headers: { "x-lumo-workspace": "1" },
      timeout: 10000,
    });
    if (data.code !== 200) throw new Error(data.message || "操作排队消息失败");
    applyQueue(data.data.queue);
    if (action === "steer") showSteeringMessage(data.data.message ?? message);
    if (action === "edit") await instance.fillQueuedMessage(data.data.message?.content ?? message.content);
  } catch (error) {
    if (axios.isAxiosError(error) && !error.response) {
      if (action === "edit") {
        await instance.fillQueuedMessage(message.content);
        ElMessage.warning("取回结果未确认，文字已保留到输入框；原消息可能仍会执行，请核对对话后再发送");
      } else ElMessage.warning("操作结果未确认，请核对队列状态后重试");
    } else {
      const detail = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
      ElMessage.error(detail || (error instanceof Error ? error.message : "操作排队消息失败"));
    }
  } finally {
    queueAction.value = undefined;
    submitting.value = false;
  }
}

async function deleteMessage(item: AgentMessage) {
  if (locked.value || remoteRunning.value || item.streaming || item.report || item.agentMessage) return;
  deletingId.value = item.id;
  try {
    if (item.entryId || item.replyTo) {
      if (!directory || !props.sessionFile) throw new Error("请重新打开对话后再删除");
      const { data } = await axios.delete<{ code: number; data: AgentConversation; message?: string }>("/api/agent/message", {
        data: {
          directory, sessionFile: props.sessionFile,
          ...(item.replyTo ? { replyTo: item.replyTo } : { entryIds: [item.entryId!] }),
        },
        headers: { "x-lumo-workspace": "1" },
      });
      if (data.code !== 200) throw new Error(data.message || "删除消息失败");
      stats.value = data.data.stats;
      contextUsage.value = data.data.contextUsage;
    }
    messages.value = messages.value.filter(message => message.id !== item.id &&
      !(item.replyTo && message.role === "assistant" && !message.report && !message.agentMessage && message.replyTo === item.replyTo));
  } catch (error) {
    const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
    ElMessage.error(message || (error instanceof Error ? error.message : "删除消息失败"));
  } finally {
    deletingId.value = undefined;
  }
}

function abortRequest() {
  if (controller) remoteRunning.value = true;
  controller?.abort();
  queueController?.abort();
}

function beginProjectStop() {
  const runIds = [...pendingRunIds, ...(runId ? [runId] : [])];
  const wasRunning = !!controller || remoteRunning.value;
  projectStops.value++;
  abortRequest();
  let finished = false;
  return {
    runIds,
    finish(success: boolean) {
      if (finished) return;
      finished = true;
      if (success) {
        for (const id of runIds) pendingRunIds.delete(id);
        // 项目停止已断开转发来源；本地主流仍由自己的 finally 收尾。
        if (!controller) receiveEvent({ type: "done" });
      }
      else if (wasRunning) remoteRunning.value = true;
      projectStops.value--;
    },
  };
}

async function stopMessage() {
  if (!directory || stopping.value || projectStops.value > 0 || (!controller && !remoteRunning.value)) return;
  const runIds = [...pendingRunIds, ...(runId ? [runId] : [])];
  stopping.value = true;
  queueController?.abort();
  // 已建立的流继续接收子任务结束事件；准备阶段先取消，避免停止后才发出请求。
  if (!connected) abortRequest();
  try {
    await stopAgent(directory, runIds);
    for (const id of runIds) pendingRunIds.delete(id);
    // 停止确认可能先于原流的最终文本和队列落盘事件，不能提前拆掉归并器。
    if ((!runId || runIds.includes(runId)) && !controller && !receivingForwardedStream) receiveEvent({ type: "done" });
  } catch (error) {
    remoteRunning.value = !!runId || pendingRunIds.size > 0;
    ElMessage.error(error instanceof Error ? error.message : "停止生成失败，请重试");
  } finally {
    stopping.value = false;
  }
}

async function uploadAttachments(attachments: AgentAttachment[], directory: string, signal: AbortSignal) {
  if (!attachments.some(item => item.file)) return;
  const files = useWorkspaceFiles(directory);
  for (const path of ["assets", "assets/chat"]) {
    await files.mkdir(path).catch(error => {
      if (error?.response?.data?.data?.code !== "EEXIST") throw error;
    });
    signal.throwIfAborted();
  }
  for (const attachment of attachments) {
    if (!attachment.file) continue;
    attachment.mimeType = getReadableFileMimeType(attachment.name, attachment.mimeType) ?? attachment.mimeType;
    const readableExtension = getReadableFileExtension(attachment.name, attachment.mimeType);
    const extension = readableExtension ? `.${readableExtension}` : attachment.name.match(/\.[a-zA-Z0-9]{1,10}$/)?.[0].toLowerCase() ?? "";
    const path = `assets/chat/${crypto.randomUUID()}${extension}`;
    await files.write(path, attachment.file, true, signal);
    attachment.path = path;
    attachment.file = undefined;
    signal.throwIfAborted();
  }
}

async function sendCanvasResult(event: Extract<AgentEvent, { type: "canvasCall" }>, canvasContext: CanvasContext | undefined, signal: AbortSignal) {
  let body: string;
  try {
    signal.throwIfAborted();
    if (!canvasContext) throw Object.assign(new Error("当前页面没有激活的画布"), { code: "CANVAS_UNAVAILABLE" });
    const result = await canvasContext.call(event, signal);
    body = JSON.stringify({ directory, callId: event.callId, result: result ?? null });
  } catch (error) {
    body = JSON.stringify({ directory, callId: event.callId, error: (error instanceof Error && error.message ? error.message : translate("画布操作失败")).slice(0, 8000), unavailable: (error as { code?: string })?.code === "CANVAS_UNAVAILABLE" });
  }
  const cancelled = signal.aborted;
  if (cancelled) body = JSON.stringify({ directory, callId: event.callId, error: translate("画布操作已取消"), cancelled: true });
  try {
    const response = await fetch("/api/agent/canvasResult", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-lumo-workspace": "1" },
      body,
      keepalive: cancelled,
      signal: cancelled ? AbortSignal.timeout(5000) : signal,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.message || "画布操作结果回传失败");
    }
  } catch (error) {
    // 局部停止也可能发生在回传途中，不能因此断开父任务的流。
    if (!signal.aborted) throw error;
  }
}

async function sendMessage(source?: AgentMessage) {
  const instance = input.value;
  const draft = instance?.getDraft();
  const editing = source && editingId.value === source.id;
  let prompt = (source && !editing ? source.content : (draft?.prompt ?? "")).trim();
  // 生成模式：用户消息保持原文进对话，另外给 Agent 一条隐藏的媒体意图说明，
  // 由它调用 generateMediaInPanel 生成（保留思考链路与多轮追问）。
  const mediaIntent = source ? undefined : input.value?.getMediaIntent() as MediaIntent | undefined;
  const mediaHint = mediaIntent ? buildMediaHint(mediaIntent) : "";
  // task-80：设计风格在输入区只留名称标签，完整约束作为隐藏 hint 与生成模式 hint 合并发送（display:false）。
  // task-90/bug3：只选了风格、没输入文字时也要能发送——用风格名组成可读的用户消息，约束仍走隐藏 hint。
  const styleSelection = source ? undefined : input.value?.getStyleSelection?.();
  const styleHint = styleSelection?.constraint ?? "";
  if (!prompt && !(draft?.attachments ?? []).length && styleSelection) prompt = `使用设计风格：${styleSelection.name}`;
  const hiddenHint = [styleHint, mediaHint].filter(Boolean).join("\n\n");
  // ACT: 隐藏指令单独传输（服务端只存用户原文，组装模型输入时再拼），避免回推时把指令显示给用户。
  const mediaMeta = mediaIntent ? {
    type: mediaIntent.type,
    label: mediaIntent.model?.label,
    ratio: mediaIntent.ratio,
    size: mediaIntent.size,
    resolution: mediaIntent.resolution,
    duration: mediaIntent.duration,
    count: mediaIntent.count ?? 1,
    voice: mediaIntent.voice,
  } : undefined;
  const attachments = reactive((source && !editing ? source.attachments ?? [] : draft?.attachments ?? []).map(item => ({ ...item })));
  const mentionedIds = source && !editing ? (source.mentions ?? []).filter(mention => prompt.includes(`{{mention:${mention.id}}}`)).map(mention => mention.id)
    : draft?.mentionedIds ?? [];
  const references = source && !editing ? source.mentions ?? [] : draft?.mentions ?? [];
  const mentions = references.filter(mention => mentionedIds.includes(mention.id)).map(mention => ({ ...mention }));
  if (mentionedIds.some(id => !mentions.some(mention => mention.id === id))) return ElMessage.warning("存在无法读取的提及，请删除后重新选择");
  if (!source && editingId.value !== undefined) return;
  const resendIndex = source ? messages.value.findIndex(item => item.id === source.id) : -1;
  if (source && (source.role !== "user" || resendIndex < 0)) return;
  const resendFrom = source ? source.entryId ?? messages.value.slice(resendIndex + 1).find(item => item.role === "user" && item.entryId)?.entryId : undefined;
  if (locked.value || !instance || (!prompt && !attachments.length)) return;
  const model = selectedModelChoice.value;
  if (!directory) return ElMessage.warning("请先打开项目");
  // ACT(task-90)：模型不可用（平台模式已关闭 / 目录里没有该模型）时就地提示，不发必然失败的请求。
  const unavailable = modelUnavailableReason(model, modelChoices.value);
  if (unavailable && !model) return ElMessage.warning(unavailable);
  if (unavailable) {
    await refreshModelChoices(true).catch(() => {});
    const fallback = getDefaultModelKey("text", modelChoices.value);
    if (fallback) selectedModel.value = fallback;
    return ElMessage.warning(`${unavailable}，已尝试切换默认模型，请重试`);
  }

  const requestController = new AbortController();
  const requestRunId = crypto.randomUUID();
  const wasRemoteRunning = remoteRunning.value;
  const initialSessionRunId = lastSessionRunId;
  const isSuperseded = () => lastSessionRunId !== initialSessionRunId && lastSessionRunId !== requestRunId;
  const canvasContext = createCanvasContext?.();
  controller = requestController;
  if (!remoteRunning.value) runId = requestRunId;
  connected = false;
  busy.value = true;
  compacting.value = false;
  const reply = reactive<AgentMessage>({ id: crypto.randomUUID(), role: "assistant", content: "", parts: [], streaming: true });
  const userMessage = reactive<AgentMessage & { mediaMeta?: typeof mediaMeta }>({ id: crypto.randomUUID(), role: "user", content: prompt, attachments, mentions, ...(mediaMeta ? { mediaMeta } : {}) });
  let ownsStream = !remoteRunning.value;
  let forwarded = false;
  if (!source) {
    messages.value.push(userMessage);
    if (ownsStream) messages.value.push(reply);
  }
  let accepted = false;
  if (ownsStream) stream.begin(reply);
  const handledCanvasCalls = new Set<string>();
  const pendingQuestions = new Map<string, string>();
  const notifiedQuestions = new Set<string>();
  // ACT: 保留到本流结束，停止后才读到的缓冲调用也不能再执行。
  const stoppedRunIds = new Set<string>();
  let canvasCall: { controller: AbortController; runIds: string[] } | undefined;
  const unlistenStop = onAgentStopped(runIds => {
    for (const id of runIds) stoppedRunIds.add(id);
    if (canvasCall?.runIds.some(id => stoppedRunIds.has(id))) canvasCall.controller.abort();
  });
  const finishStats = anonymousData.startAgent();
  try {
    if (!source) await instance.clearDraft();
    requestController.signal.throwIfAborted();
    await uploadAttachments(attachments, directory, requestController.signal);
    await refreshModelChoices(true, requestController.signal);
    if (!selectedModelChoice.value) selectedModel.value = getDefaultModelKey("text", modelChoices.value);
    const currentModel = selectedModelChoice.value;
    if (!currentModel) throw new Error(desktopAccountUser.value ? "平台尚未发布文本模型，请联系管理员" : "请先选择模型");
    if (!isSuperseded()) remoteRunning.value = true;
    pendingRunIds.add(requestRunId);
    const response = await fetch("/api/agent", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-lumo-workspace": "1" },
      body: JSON.stringify({ prompt, ...(hiddenHint ? { mediaHint: hiddenHint } : {}), ...(mediaMeta ? { mediaMeta } : {}), mentions, attachments: attachments.map(({ name, path, mimeType }) => ({ name, path, mimeType })), directory, runId: requestRunId, conversationMode: props.conversationMode, providerId: currentModel.providerId, modelId: currentModel.modelId, thinkingLevel: reasoningEffort.value || undefined, sessionFile: props.sessionFile, resendFrom, canvas: canvasContext ? { id: canvasContext.id, tools: canvasContext.tools, studioSelection: canvasContext.studioSelection, embeddedTimeline: canvasContext.embeddedTimeline, automaticFilm: canvasContext.automaticFilm } : undefined }),
      signal: requestController.signal,
    });
    connected = response.ok;
    for await (const event of readAgentEvents(response, requestController.signal)) {
      if (isSuperseded() && !["subAgent", "subAgentEvent", "report", "agentMessage"].includes(event.type)) {
        if (event.type === "userMessage") {
          const existing = messages.value.find(message => message.role === "user"
            && (message.entryId === event.id || (event.queueId && message.queueId === event.queueId)));
          const message: AgentMessage = existing ?? (!accepted && !event.queueId ? userMessage : { id: event.id, role: "user", content: event.content ?? "" });
          Object.assign(message, { entryId: event.id, queueId: event.queueId ?? message.queueId, content: event.content === undefined ? message.content : stripMediaHint(event.content), attachments: event.attachments, mentions: event.mentions, mediaMeta: event.mediaMeta ?? (message as { mediaMeta?: unknown }).mediaMeta, delivery: event.delivery });
          if (!existing && message !== userMessage) messages.value.push(message);
          if (message === userMessage) {
            if (!accepted) { reply.replyTo = event.id; reply.delivery = event.delivery; }
            accepted = true;
          }
        }
        continue;
      }
      // 子任务复用发起委派时的画布与取消通道，界面切换不改变工具执行目标。
      let toolEvent: AgentEvent = event;
      let scope = "";
      const canvasRunIds: string[] = [requestRunId];
      while (toolEvent.type === "subAgentEvent") {
        canvasRunIds.push(toolEvent.runId);
        scope += `${toolEvent.file}/`;
        toolEvent = toolEvent.event;
      }
      if (toolEvent.type === "question") {
        pendingQuestions.set(`${scope}${toolEvent.toolCallId}`, toolEvent.callId);
        if (!notifiedQuestions.has(toolEvent.callId) && !stopping.value && !projectStops.value
          && !requestController.signal.aborted && !canvasRunIds.some(id => stoppedRunIds.has(id))) {
          notifiedQuestions.add(toolEvent.callId);
          void showNotification({ title: "Lumo", body: translate("工具正在等待你的确认") })
            .catch(error => console.warn("系统通知发送失败", error));
        }
      }
      if (toolEvent.type === "tool" && toolEvent.tool.status !== "running") {
        pendingQuestions.delete(`${scope}${toolEvent.tool.id}`);
        if (toolEvent.tool.name === "installMarketPlugin" && toolEvent.tool.status === "success" && toolEvent.tool.result) {
          const result = JSON.parse(toolEvent.tool.result);
          if (result.installed === true) {
            const { type, name } = result;
            window.dispatchEvent(new CustomEvent("lumo:plugin-installed", { detail: { type, name } }));
            if (type === "ext") window.dispatchEvent(new CustomEvent("lumo:ext-updated", { detail: { name } }));
          }
        }
      }
      if (toolEvent.type === "canvasCall") {
        if (handledCanvasCalls.has(toolEvent.callId)) throw new Error("收到重复的画布调用");
        handledCanvasCalls.add(toolEvent.callId);
        canvasCall = { controller: new AbortController(), runIds: canvasRunIds };
        if (canvasRunIds.some(id => stoppedRunIds.has(id))) canvasCall.controller.abort();
        try {
          await sendCanvasResult(toolEvent, canvasContext, AbortSignal.any([requestController.signal, canvasCall.controller.signal]));
        } finally { canvasCall = undefined; }
        continue;
      }
      switch (event.type) {
        case "accepted":
          runId = event.runId;
          remoteRunning.value = true;
          forwarded = true;
          if (event.message) {
            const existing = messages.value.find(message => message.role === "user" && message.queueId === event.message.id);
            if (existing && existing !== userMessage) messages.value = messages.value.filter(message => message !== userMessage);
            else {
              userMessage.queueId = event.message.id;
              if (event.message.mode === "steer" && !userMessage.entryId) {
                const previousUser = messages.value.findLast(message => message.role === "user" && message !== userMessage);
                userMessage.delivery = { mode: "steer", taskMessageId: previousUser?.delivery?.taskMessageId ?? previousUser?.entryId ?? previousUser?.id ?? event.message.id };
              }
            }
          }
          if (ownsStream) {
            stream.finish();
            messages.value = messages.value.filter(message => message !== reply);
          }
          break;
        case "userMessage":
          runId = requestRunId;
          remoteRunning.value = true;
          if (!accepted) {
            if (!ownsStream) {
              messages.value.push(reply);
              stream.begin(reply);
            }
            userMessage.entryId = event.id;
            userMessage.queueId = event.queueId;
            userMessage.delivery = event.delivery;
            reply.replyTo = event.id;
            reply.delivery = event.delivery;
            if (source) {
              messages.value.splice(resendIndex, messages.value.length - resendIndex, userMessage, reply);
              stats.value = undefined;
              contextUsage.value = undefined;
              await instance.restoreEditingDraft();
            }
            accepted = true;
            ownsStream = true;
          }
          applyEvent(event);
          break;
        case "stats":
          if (source && !accepted) break;
          applyEvent(event);
          break;
        default: applyEvent(event);
      }
    }
    if (ownsStream && !forwarded && !isSuperseded()) {
      remoteRunning.value = false;
      clearQueue();
    }
    pendingRunIds.delete(requestRunId);
    if (runId === requestRunId) runId = undefined;
    if (source && !accepted) throw new Error("服务端未确认重发，请重新打开对话后重试");
    finishStats("success");
    emit("sent", mentionPlainText(prompt, mentions) || attachments[0]?.name || "新对话");
    if (accepted && ownsStream && !forwarded && !isSuperseded() && !props.initialSession?.parentFile && !stopping.value && !projectStops.value
      && !requestController.signal.aborted && !stoppedRunIds.has(requestRunId)) {
      void showNotification({ title: "Lumo", body: translate("Agent 已完成回复") })
        .catch(error => console.warn("系统通知发送失败", error));
    }
  } catch (error) {
    if ((error as { terminal?: boolean })?.terminal) {
      pendingRunIds.delete(requestRunId);
      if (!isSuperseded() && (!wasRemoteRunning || runId === requestRunId)) {
        remoteRunning.value = false;
        runId = undefined;
        clearQueue();
      }
    }
    finishStats(requestController.signal.aborted ? "cancelled" : "failed");
    const responseMessage = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    const message = requestController.signal.aborted || stoppedRunIds.has(requestRunId) ? translate("已停止生成") : responseMessage || (error instanceof Error ? error.message : translate("发送失败，请重试"));
    if ((source && !accepted) || !ownsStream) { userMessage.error = message; ElMessage.error(message); }
    else if (isSuperseded()) {
      reply.error = message;
      reply.streaming = false;
      if (!messages.value.includes(reply)) { userMessage.error = message; ElMessage.error(message); }
    }
    else stream.receive({ type: "error", message });
  } finally {
    unlistenStop();
    // ACT: Bun 的流断开事件可能不触发；主动结束仍在等待的提问，不依赖断开通知。
    for (const callId of pendingQuestions.values()) {
      void fetch("/api/agent/answer", {
        method: "POST", headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-lumo-workspace": "1" },
        body: JSON.stringify({ directory, callId, cancelled: true }), keepalive: true,
      }).catch(() => {});
    }
    if (ownsStream && !forwarded && !isSuperseded()) stream.finish();
    if (!isSuperseded() && stoppedRunIds.has(requestRunId) && (!runId || runId === requestRunId)) {
      remoteRunning.value = false;
      runId = undefined;
      clearQueue();
    }
    if (!isSuperseded()) compacting.value = false;
    busy.value = false;
    controller = undefined;
    connected = false;
  }
}

const canDispatchPendingMessage = inject<() => boolean>("canDispatchPendingAgentMessage", () => !!createCanvasContext?.());
watch(() => !props.initialSession?.parentFile && props.active && !locked.value && !!input.value && canDispatchPendingMessage()
  && (!(busy.value || remoteRunning.value) || !workspaceStore.pendingAgentMessage?.attachments?.length) ? workspaceStore.pendingAgentMessage : null, async message => {
  const instance = input.value;
  if (!message || !instance || message.directory !== directory) return;
  const filled = await instance.fillPrompt(message.prompt, message.attachments ?? []);
  if (!filled || input.value !== instance || !props.active || workspaceStore.pendingAgentMessage !== message) return;
  workspaceStore.pendingAgentMessage = null;
  void submitMessage();
}, { flush: "post" });

// task-96：风格库预填——只填提示词 + 选风格 chip，不自动发送（用户改完自己点）。
watch(() => props.active && !locked.value && !remoteRunning.value && !editingId.value && input.value ? workspaceStore.pendingAgentStyle : null, async payload => {
  const instance = input.value;
  if (!payload || !instance || payload.directory !== directory) return;
  const filled = await instance.fillPrompt(payload.prompt);
  if (!filled || input.value !== instance || !props.active || workspaceStore.pendingAgentStyle !== payload) return;
  instance.applyLibraryStyle(payload.style);
  // task-97：预填后光标落在输入框，用户直接改文案；仍不自动发送。
  instance.focusInput();
  workspaceStore.pendingAgentStyle = null;
}, { flush: "post" });

watch(() => props.active && !locked.value && !remoteRunning.value && !editingId.value && input.value ? workspaceStore.pendingAgentDraft : null, async draft => {
  const instance = input.value;
  if (!draft || !instance || draft.directory !== directory || (draft.mode && draft.mode !== props.conversationMode)) return;
  const added = await instance.appendPrompt(draft.text, draft.images);
  if (added && workspaceStore.pendingAgentDraft === draft) workspaceStore.pendingAgentDraft = null;
}, { flush: "post" });

onBeforeUnmount(abortRequest);
</script>

<style lang="scss">
.agentConversation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;

  .compactionStatus {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
    margin: 0 12px 8px;
    color: var(--el-text-color-secondary);
    font-size: var(--fs-caption);
  }

  .messageQueue {
    flex-shrink: 0;
    max-height: 160px;
    margin: 0 24px -1px;
    border: 1px solid var(--el-border-color-light);
    border-bottom: 0;
    border-radius: 14px 14px 0 0;
    background: var(--el-fill-color-extra-light);
    overflow-y: auto;

    .queueMessage {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 5px 10px;
      color: var(--el-text-color-regular);
      font-size: var(--fs-caption);

      & + .queueMessage { border-top: 1px solid var(--el-border-color-extra-light); }

      .queueIcon {
        flex-shrink: 0;
        color: var(--el-text-color-secondary);
      }

      .queueContent {
        flex: 1;
        min-width: 0;
        margin: 0;
        overflow: hidden;
        line-height: 24px;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .queueActions {
        display: flex;
        flex-shrink: 0;
        align-items: center;
        gap: 2px;

        .el-button {
          height: 24px;
          margin: 0;
          color: var(--el-text-color-secondary);
        }

        .queueSteer {
          padding: 0 5px;

          > span { gap: 3px; }
        }

        .queueIconButton {
          width: 24px;
          padding: 0;
        }
      }
    }
  }
}
</style>
