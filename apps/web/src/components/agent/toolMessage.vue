<template>
  <component v-if="renderer" :is="renderer" :tool="tool" :directory="directory" :toolSessionId="toolSessionId" @copy="emit('copy', $event)" />
  <el-text v-if="rendererError" type="danger">工具界面加载失败，请停止后重试：{{ rendererError }}</el-text>
  <el-button v-if="tool.name === 'createAutomaticFilm' && tool.status === 'success' && openFilmTimeline && directory"
    text size="small" @click="openFilmTimeline(directory)">{{ translate('查看成片时间线') }}</el-button>
  <el-button v-if="exportedPath && sendToTimeline && directory"
    text size="small" @click="sendToTimeline(directory, exportedPath)">{{ translate('发送到剪辑台') }}</el-button>
  <figure v-if="previewUrl" class="toolPreview">
    <video v-if="previewVideo" :src="previewUrl" controls preload="metadata" playsinline />
    <img v-else :src="previewUrl" alt="" />
    <figcaption>
      <span class="toolPreviewName">{{ previewName.split('/').at(-1) }}</span>
      <span class="toolPreviewActions">
        <el-button v-if="actualPlatform.isDesktop" text size="small" @click="revealInFinder">{{ translate('在文件夹中显示') }}</el-button>
        <el-button v-if="actualPlatform.isDesktop" text size="small" @click="openWithDefaultApp">{{ translate('用默认播放器打开') }}</el-button>
      </span>
    </figcaption>
  </figure>
  <div v-if="marketCases.length" class="marketCaseLinks">
    <router-link v-for="item in marketCases" :key="item.id" :to="{ name: 'marketCase', params: { caseId: item.id } }">{{ item.name }}</router-link>
  </div>
  <chat-reasoning v-model:collapsed="collapsed" class="messageReasoning toolCall" expandIconPlacement="left">
    <template #expandIcon><component :is="collapsed ? IconChevronRight : IconChevronDown" :size="14" aria-hidden="true" /></template>
    <template #header>
      <span class="toolHeader" :data-status="tool.status">
        <icon-tool :size="14" />
        <span class="toolName">{{ tool.name === "installMarketPlugin" ? "安装插件" : renderer ? "操作工具" : tool.name || "工具调用" }}</span>
        <span class="toolState">{{ tool.name === 'subAgent' && tool.status === 'success' ? '调用已返回' : toolStatusLabels[tool.status] }}</span>
      </span>
    </template>
    <div v-if="!collapsed" class="toolDetails">
      <template v-for="(data, index) in [args, result]" :key="index">
        <template v-if="data">
          <span class="toolLabel">
            {{ index === 0 ? "参数" : "结果" }}
            <el-button v-if="!data.markdown" text size="small" :icon="IconCopy" :aria-label="index === 0 ? '复制工具参数' : '复制工具结果'" @click="emit('copy', data.content)" />
          </span>
          <messageMarkdown v-if="data.markdown" class="toolData" :class="{ toolError: index === 1 && tool.status === 'error' }" :content="data.markdown" :directory="directory" :codeOptions="toolCodeOptions" />
          <pre v-else class="toolData toolPlain" :class="{ toolError: index === 1 && tool.status === 'error' }" tabindex="0" :aria-label="index === 0 ? '工具参数' : '工具结果'">{{ data.content }}</pre>
        </template>
      </template>
    </div>
  </chat-reasoning>
</template>

<script setup lang="ts">
import { computed, inject, onErrorCaptured, ref, shallowRef, watch, type Component } from "vue";
import { translate } from "@lumo/i18n/vue";
import { getCachedToolComponent, loadToolComponent } from "@lumo/tools-scaffold/client";
import { IconChevronDown, IconChevronRight, IconCopy, IconTool } from "@tabler/icons-vue";
import chatReasoning from "@tdesign-vue-next/chat/es/chat-reasoning";
import type { AgentToolCall } from "@lumo/server/agent/types";
import messageMarkdown from "@/components/messageMarkdown.vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { actualPlatform } from "@/lib/platform";
import marketInstallApproval from "./marketInstallApproval.vue";
import { projectCase, templateCatalog } from "@lumo/server/templateCatalog";

const { tool, directory, toolSessionId } = defineProps<{ tool: AgentToolCall; directory?: string; toolSessionId?: string }>();
const emit = defineEmits<{ copy: [content: string] }>();
const openFilmTimeline = inject<(directory: string) => Promise<void>>("openFilmTimeline");
const sendToTimeline = inject<(directory: string, path: string) => Promise<void>>("sendToTimeline");
// 工具产物里的媒体路径（相对或绝对）→ 内联预览：产品要求「剪出的前 3 秒要能在对话框里看到」。
const previewName = computed(() => {
  if (tool.status !== "success") return "";
  try {
    const value = typeof tool.result === "string" ? JSON.parse(tool.result) : tool.result;
    // N7：generateMediaInPanel 的产物在 items[] 里，取第一条做内联预览。
    const candidate = value?.output ?? value?.absolutePath ?? value?.video?.path ?? value?.path
      ?? value?.items?.[0]?.absolutePath ?? value?.items?.[0]?.path;
    return typeof candidate === "string" && /\.(mp4|mov|webm|m4v|mp3|wav|m4a|png|jpe?g|webp|gif)$/i.test(candidate) ? candidate : "";
  } catch { return ""; }
});
const previewVideo = computed(() => /\.(mp4|mov|webm|m4v)$/i.test(previewName.value));
const previewUrl = ref("");
watch([() => previewName.value, () => directory], async ([path, dir], _old, onCleanup) => {
  previewUrl.value = "";
  if (!path || !dir) return;
  // absolutePath 是绝对路径，工作区文件接口要相对路径；先按工程目录前缀还原。
  const root = dir.replace(/\\/g, "/").replace(/\/$/, "");
  const normalized = path.replace(/\\/g, "/");
  const relative = normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
  if (!relative || relative.startsWith("/")) return;
  const preview = useWorkspaceFiles(dir).acquireUrl(relative, previewVideo.value ? "video/mp4" : "image/png");
  let cancelled = false;
  onCleanup(() => { cancelled = true; preview.release(); });
  try {
    const url = await preview.url;
    if (!cancelled) previewUrl.value = url;
  } catch { /* 预览失败保持静默：路径仍可复制或发送到剪辑台 */ }
}, { immediate: true });
// 产物卡片的两个桌面动作：在文件夹中显示 / 用默认播放器打开。都要求绝对路径。
const hostBridge = window as Window & { __electrobunSendToHost?: (message: { type: "showItemInFolder" | "openPath"; path: string }) => void };
const absolutePath = computed(() => {
  const root = (directory ?? "").replace(/\\/g, "/").replace(/\/$/, "");
  const normalized = previewName.value.replace(/\\/g, "/");
  if (!normalized) return "";
  return root && !normalized.startsWith(`${root}/`) ? `${root}/${normalized}` : normalized;
});
function revealInFinder() {
  const path = absolutePath.value;
  if (path) hostBridge.__electrobunSendToHost?.({ type: "showItemInFolder", path });
}
function openWithDefaultApp() {
  const path = absolutePath.value;
  if (path) hostBridge.__electrobunSendToHost?.({ type: "openPath", path });
}
// 纯 web 调试环境没有宿主桥接时退化为浏览器新窗口（桌面主路径走 Utils.openPath）。
function openPreview() {
  if (previewUrl.value) window.open(previewUrl.value, "_blank", "noopener");
}
// 成片导出结果里带 output/absolutePath；聊天直接给「发送到剪辑台」，不必再让用户找路径。
const exportedPath = computed(() => {
  if (tool.name !== "exportTimelineMp4" || tool.status !== "success") return "";
  try {
    const value = typeof tool.result === "string" ? JSON.parse(tool.result) : tool.result;
    const path = (value as { output?: unknown })?.output;
    return typeof path === "string" ? path : "";
  } catch { return ""; }
});
const renderer = shallowRef<Component>();
const rendererError = ref("");
watch(() => [tool.name, tool.question?.callId] as const, async ([name], previous, onCleanup) => {
  let active = true;
  onCleanup(() => { active = false; });
  rendererError.value = "";
  if (name === "installMarketPlugin" && !toolSessionId) {
    renderer.value = marketInstallApproval;
    return;
  }
  if (name !== previous?.[0]) renderer.value = name === "subAgent" ? undefined : getCachedToolComponent(name);
  if (name === "subAgent") return;
  const initialRenderer = renderer.value;
  try {
    const component = await loadToolComponent(name);
    if (active && (!rendererError.value || component !== initialRenderer)) {
      renderer.value = component;
      rendererError.value = "";
      if (!component && tool.status === "running" && tool.question?.callId) {
        // ACT: 有些工具直接调用问答上下文、自己没有界面（例如审核科普资料）。这时退回通用提问卡片，
        // 而不是丢一句「未提供可用的交互组件」把流程卡死。
        const fallback = await loadToolComponent("askUser").catch(() => undefined);
        if (active && fallback) {
          renderer.value = fallback;
          rendererError.value = "";
        } else if (active) {
          rendererError.value = "该工具未提供可用的交互组件";
        }
      }
    }
  } catch (error) {
    if (active) {
      renderer.value = undefined;
      rendererError.value = error instanceof Error ? error.message : String(error);
    }
  }
}, { immediate: true });
onErrorCaptured(error => {
  if (!renderer.value) return;
  renderer.value = undefined;
  rendererError.value = error.message;
  return false;
});
const collapsed = defineModel<boolean>("collapsed", { default: true });
const toolStatusLabels = { running: "调用中…", success: "已完成", error: "调用失败", interrupted: "已中断" };
const toolCodeOptions = { maxHeight: 240, lineNumbers: false };
const args = computed(() => formatToolData(tool.args));
const result = computed(() => formatToolData(tool.result));
const marketCases = computed(() => {
  if (tool.name !== "listMarketCases" || tool.status !== "success" || typeof tool.result !== "string") return [];
  try {
    const matches: unknown = JSON.parse(tool.result);
    if (!Array.isArray(matches)) return [];
    return [...templateCatalog, projectCase].filter(item => matches.some(match => match?.id === item.id));
  } catch { return []; }
});

function formatToolData(value: unknown) {
  if (value === undefined) return;
  try {
    const content = JSON.stringify(typeof value === "string" ? JSON.parse(value) : value, null, 2) ?? "";
    // ACT: 超过 16K 字符只渲染完整文本，限制高亮与 token DOM 开销；更大数据量可改为虚拟行。
    return { content, markdown: content.length <= 16_384 ? `~~~json\n${content}\n~~~` : undefined };
  } catch {
    return { content: String(value), markdown: undefined };
  }
}
</script>

<style scoped lang="scss">
.toolPreview {
  margin: 8px 0 4px;
  max-width: 420px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  video {
    width: 100%;
    max-height: 260px;
    border-radius: 6px;
    background: #000;
  }
  img {
    width: 100%;
    max-height: 260px;
    object-fit: contain;
    border-radius: 6px;
  }
  figcaption {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }
  .toolPreviewActions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .toolPreviewName {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--el-text-color-secondary);
  }
}

.toolCall {
  min-width: 0;
  :deep(.t-collapse-panel__icon) { color: var(--el-text-color-secondary); }

  .toolHeader {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--el-text-color-secondary);

    .toolName {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .toolState {
      flex-shrink: 0;
      font-size: var(--fs-caption);
    }

    &[data-status="error"] .toolState { color: var(--el-color-danger); }
  }

  .toolDetails {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    font-size: var(--fs-caption);

    .toolLabel {
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: var(--el-text-color-secondary);
    }

    .toolData {
      margin: 0 0 6px;
      font-size: var(--fs-caption);
      line-height: 1.5;

      :deep([data-stream-markdown="code-block"]) {
        margin: 0;
        border-radius: var(--ui-radius);
      }

      :deep([data-stream-markdown="code-block-content"]) {
        overscroll-behavior: contain;
        pre {
          white-space: pre;
          overflow-wrap: normal;
        }
      }

      &.toolError :deep([data-stream-markdown="code-block"]) { border-color: var(--el-color-danger-light-5); }

      &.toolPlain {
        min-width: 0;
        max-width: 100%;
        max-height: 240px;
        padding: 12px;
        overflow: auto;
        overscroll-behavior: contain;
        white-space: pre;
        overflow-wrap: normal;
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        color: var(--el-text-color-primary);
        background: var(--el-fill-color-light);
        border: 1px solid var(--el-border-color-lighter);
        border-radius: var(--ui-radius);

        &.toolError { border-color: var(--el-color-danger-light-5); }
      }
    }
  }
}
</style>
