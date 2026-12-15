<template>
  <component v-if="renderer" :is="renderer" :tool="tool" :directory="directory" :toolSessionId="toolSessionId" @copy="emit('copy', $event)" />
  <el-text v-if="rendererError" type="danger">工具界面加载失败，请停止后重试：{{ rendererError }}</el-text>
  <el-button v-if="tool.name === 'createAutomaticFilm' && tool.status === 'success' && openFilmTimeline && directory"
    text size="small" @click="openFilmTimeline(directory)">{{ translate('查看成片时间线') }}</el-button>
  <el-button v-if="exportedPath && sendToTimeline && directory"
    text size="small" @click="sendToTimeline(directory, exportedPath)">{{ translate('发送到剪辑台') }}</el-button>
  <!-- 媒体产物：DSH 式文件卡片（缩略图 + 文件名 + 剪辑台/打开方式） -->
  <p v-if="canvasNote" class="mediaCanvasNote">{{ canvasNote }}</p>
  <!-- ACT(task-87 D2)：工具发现依赖资源未安装 → 直接给下载入口，不用用户自己找设置 -->
  <div v-if="resourceMissing.length" class="resourceMissing" role="status">
    <span class="resourceMissingText">
      {{ translate('需要先下载本地资源才能继续') }}：{{ resourceMissing.map(item => item.name || item.id).join('、') }}
    </span>
    <el-button text size="small" type="primary" @click="resourceDialogVisible = true">{{ translate('下载并继续') }}</el-button>
  </div>
  <component :is="resourceDialog" v-if="resourceDialog" v-model="resourceDialogVisible" :resourceIds="resourceMissing.map(item => item.id).filter(Boolean)" @installed="onResourceInstalled" />
  <p v-if="resourceInstalled" class="resourceInstalledHint">{{ translate('资源已就绪，请重新发起刚才的操作。') }}</p>

  <!-- 生成三态提示（取消/失败/超时/部分失败）+ 计费透明 + 一键重试（task-68） -->
  <div v-if="mediaNotice" class="mediaNotice" :class="{ danger: mediaNoticeDanger }" role="status">
    <span class="mediaNoticeText">{{ mediaNotice }}</span>
    <el-button v-if="mediaRetryPrompt" text size="small" class="mediaRetry" @click="retryMediaGeneration">{{ translate('重试') }}</el-button>
  </div>
  <div v-if="mediaCards.length" class="mediaCards">
    <div v-for="(item, index) in mediaCards" :key="item.path" class="mediaCard" draggable="true"
      :title="translate('可拖到剪辑台预览区/时间线')" @dragstart="startMediaDrag($event, item)">
      <button class="mediaCardThumb" type="button" :class="{ audio: cardKind(item) === 'audio' }"
        :title="cardErrors[index] ? translate('缩略图不可用，点击可预览') : translate('点击预览')" :aria-label="translate('预览')" @click="openMediaViewer(index)">
        <video v-if="cardKind(item) === 'video' && cardUrls[index] && !cardErrors[index]" :src="videoThumbUrl(cardUrls[index])"
          preload="metadata" muted playsinline @error="cardErrors[index] = true" />
        <img v-else-if="cardKind(item) === 'image' && cardUrls[index] && !cardErrors[index]" :src="cardUrls[index]" alt="" @error="cardErrors[index] = true" />
        <icon-music v-else-if="cardKind(item) === 'audio'" :size="20" aria-hidden="true" />
        <icon-video v-else-if="cardKind(item) === 'video'" :size="20" aria-hidden="true" />
        <icon-photo v-else :size="20" aria-hidden="true" />
      </button>
      <div class="mediaCardInfo">
        <button class="mediaCardName" type="button" :title="item.path" @click="openMediaViewer(index)">{{ cardName(item) }}</button>
        <span class="mediaCardMeta">{{ cardMeta(item) }}</span>
        <span v-if="mediaBilling" class="mediaCardBilling" :title="mediaUnitPrice ? `${translate('实际单价')} ${mediaUnitPrice}` : undefined">{{ mediaBilling }}</span>
      </div>
      <div class="mediaCardActions">
        <el-button v-if="sendToTimeline && directory" class="mediaCardAction" text circle :title="translate('在剪辑台中打开')" :aria-label="translate('在剪辑台中打开')" @click="insertCard(item)">
          <icon-movie :size="16" />
        </el-button>
        <el-popover trigger="click" placement="bottom-end" :width="196" :showArrow="false">
          <template #reference>
            <el-button class="mediaCardAction" text circle :title="translate('打开方式')" :aria-label="translate('打开方式')">
              <icon-dots :size="16" />
            </el-button>
          </template>
          <div class="mediaCardMenu" role="menu">
            <button v-if="actualPlatform.isDesktop" type="button" role="menuitem" @click="openCard(item)">{{ translate('用默认播放器打开') }}</button>
            <button v-if="actualPlatform.isDesktop" type="button" role="menuitem" @click="revealCard(item)">{{ translate('在文件夹中显示') }}</button>
            <button type="button" role="menuitem" @click="copyCard(item)">{{ translate('复制路径') }}</button>
          </div>
        </el-popover>
      </div>
    </div>
  </div>
  <!-- 应用内预览：图片灯箱 / 视频播放器 / 音频播放条（Esc 关闭，与「▾ 打开方式」职责分开） -->
  <el-dialog v-model="viewerOpen" :title="viewerItem ? cardName(viewerItem) : translate('预览')" width="min(920px, 86vw)" align-center append-to-body class="mediaViewer" @closed="viewerIndex = null; viewerError = false">
    <div v-if="viewerItem" class="mediaViewerBody">
      <template v-if="!viewerError">
        <img v-if="cardKind(viewerItem) === 'image' && viewerUrl" :src="viewerUrl" alt="" @error="viewerError = true" />
        <video v-else-if="cardKind(viewerItem) === 'video' && viewerUrl" :src="videoThumbUrl(viewerUrl)" controls autoplay playsinline @error="viewerError = true" />
        <audio v-else-if="cardKind(viewerItem) === 'audio' && viewerUrl" :src="viewerUrl" controls autoplay />
        <p v-else class="mediaViewerEmpty">{{ translate('预览加载失败，可用「打开方式」改用系统播放器') }}</p>
      </template>
      <p v-else class="mediaViewerEmpty">{{ translate('预览加载失败，可用「打开方式」改用系统播放器') }}</p>
    </div>
    <template #footer>
      <el-button v-if="actualPlatform.isDesktop && viewerItem" @click="openCard(viewerItem)">{{ translate('用默认播放器打开') }}</el-button>
      <el-button @click="viewerOpen = false">{{ translate('关闭') }}</el-button>
    </template>
  </el-dialog>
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
import { computed, defineAsyncComponent, inject, onErrorCaptured, ref, shallowRef, watch, type Component } from "vue";
import { ElMessage } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { getCachedToolComponent, loadToolComponent } from "@lumo/tools-scaffold/client";
import { IconChevronDown, IconChevronRight, IconCopy, IconDots, IconMovie, IconMusic, IconPhoto, IconTool, IconVideo } from "@tabler/icons-vue";
import chatReasoning from "@tdesign-vue-next/chat/es/chat-reasoning";
import type { AgentToolCall } from "@lumo/server/agent/types";
import messageMarkdown from "@/components/messageMarkdown.vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { actualPlatform } from "@/lib/platform";
import marketInstallApproval from "./marketInstallApproval.vue";
import { canvasMediaSink } from "@/lib/canvasMediaBridge";
import { templateCatalog } from "@lumo/server/templateCatalog";

const { tool, directory, toolSessionId } = defineProps<{ tool: AgentToolCall; directory?: string; toolSessionId?: string }>();
const emit = defineEmits<{ copy: [content: string] }>();
const openFilmTimeline = inject<(directory: string) => Promise<void>>("openFilmTimeline");
const sendToTimeline = inject<(directory: string, path: string, options?: { at?: number; inPoint?: number; outPoint?: number }) => Promise<void>>("sendToTimeline");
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
// 媒体产物卡片：generateMediaInPanel 的 items[]（图片/视频/音频统一）。
type MediaCardItem = { path: string; absolutePath?: string; mimeType?: string; mediaType?: string; durationSeconds?: number };
const mediaCards = computed<MediaCardItem[]>(() => {
  if (tool.status !== "success") return [];
  try {
    const value = typeof tool.result === "string" ? JSON.parse(tool.result) : tool.result;
    const items = (value as { items?: unknown })?.items;
    if (!Array.isArray(items)) return [];
    return items.filter((item): item is MediaCardItem => !!item && typeof (item as MediaCardItem).path === "string");
  } catch { return []; }
});
const cardUrls = ref<Record<number, string>>({});
// task-103：缩略图/预览失败不再静默——记录失败卡片，显示占位图标与 title，避免空白块。
const cardErrors = ref<Record<number, boolean>>({});
const viewerError = ref(false);
/** 视频首帧：Chromium/WebView2 里 preload=metadata 常常不出画面，加 #t=0.1 强制 seek 到首帧。 */
function videoThumbUrl(url: string) {
  if (!url) return "";
  return url.includes("#") ? url : `${url}#t=0.1`;
}
function cardKind(item: MediaCardItem): "image" | "video" | "audio" {
  if (item.mediaType === "audio" || item.mediaType === "video" || item.mediaType === "image") return item.mediaType;
  if (/\.(mp4|mov|webm|m4v)$/i.test(item.path)) return "video";
  if (/\.(mp3|wav|m4a|aac|flac)$/i.test(item.path)) return "audio";
  return "image";
}
watch([mediaCards, () => directory], async ([items, dir], _old, onCleanup) => {
  cardUrls.value = {};
  cardErrors.value = {};
  if (!dir || !items.length) return;
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  const root = dir.replace(/\\/g, "/").replace(/\/$/, "");
  for (const [index, item] of items.entries()) {
    const kind = cardKind(item);
    if (kind === "audio") continue;
    const normalized = item.path.replace(/\\/g, "/");
    const relative = normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
    if (!relative || relative.startsWith("/")) continue;
    const mime = kind === "video" ? "video/mp4" : (item.mimeType ?? "image/png");
    const preview = useWorkspaceFiles(dir).acquireUrl(relative, mime);
    onCleanup(() => preview.release());
    try {
      const url = await preview.url;
      if (!cancelled) cardUrls.value = { ...cardUrls.value, [index]: url };
    } catch { /* 缩略图失败仍保留卡片与动作 */ }
  }
}, { immediate: true });
// ACT(task-58)：在画布项目里生成图片/视频 → 直接落成画布节点（对话卡片保留）。
// 不在画布面板时不打扰；画布未就绪/节点未启用 → 卡片区给一行可读说明，不静默。
const canvasNote = ref("");
let canvasAppliedFor = "";
watch(mediaCards, items => {
  if (!items.length) return;
  const sink = canvasMediaSink();
  if (!sink) return;
  const key = items.map(item => item.path).join("|");
  if (canvasAppliedFor === key) return;
  canvasAppliedFor = key;
  if (!sink.isReady()) { canvasNote.value = translate("已生成（未加入画布：画布尚未就绪）"); return; }
  const root = cardRoot();
  const payloads: { path: string; name: string; mimeType: string; kind: "image" | "video" | "audio" }[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    const kind = cardKind(item);
    const absolute = cardAbsolute(item).replace(/\\/g, "/");
    const relative = root && absolute.startsWith(`${root}/`) ? absolute.slice(root.length + 1) : (/^(?:\/|[a-z]:\/)/i.test(item.path) ? "" : item.path);
    if (!relative) { skipped.push(cardName(item)); continue; }
    payloads.push({ path: relative, name: cardName(item), mimeType: item.mimeType ?? (kind === "audio" ? "audio/mpeg" : kind === "video" ? "video/mp4" : "image/png"), kind });
  }
  if (!payloads.length) { canvasNote.value = translate("已生成（未加入画布：没有可放入画布的产物）"); return; }
  void sink.addMedia(payloads).then(result => {
    const parts = [result.added ? `${translate("已加入画布")} ${result.added} ${translate("个节点")}` : translate("已生成（未加入画布）")];
    if (result.skipped.length) parts.push(`${translate("跳过")} ${result.skipped.length}：${result.skipped.slice(0, 2).join("；")}`);
    canvasNote.value = parts.join(" · ");
  }).catch(error => {
    canvasNote.value = `${translate("已生成（未加入画布：")}${error instanceof Error ? error.message : String(error)}）`;
  });
}, { immediate: true });

function cardRoot() {
  return (directory ?? "").replace(/\\/g, "/").replace(/\/$/, "");
}
function cardAbsolute(item: MediaCardItem) {
  const root = cardRoot();
  if (item.absolutePath) return item.absolutePath;
  const normalized = item.path.replace(/\\/g, "/");
  if (!root || normalized.startsWith("/")) return normalized;
  return `${root}/${normalized}`;
}
function cardName(item: MediaCardItem) {
  return item.path.split("/").at(-1) ?? item.path;
}
function cardMeta(item: MediaCardItem) {
  const kind = cardKind(item);
  const label = kind === "video" ? translate("视频") : kind === "audio" ? translate("音频") : translate("图片");
  return label;
}
const viewerIndex = ref<number | null>(null);
const viewerOpen = computed({
  get: () => viewerIndex.value !== null,
  set: value => { if (!value) viewerIndex.value = null; },
});
const viewerItem = computed<MediaCardItem | undefined>(() => viewerIndex.value === null ? undefined : mediaCards.value[viewerIndex.value]);
const viewerUrl = computed(() => viewerIndex.value === null ? "" : cardUrls.value[viewerIndex.value] ?? "");
function openMediaViewer(index: number) {
  viewerIndex.value = index;
  viewerError.value = false;
}
// 拖拽到剪辑台：把产物信息塞进 dataTransfer（path/mediaType/durationSeconds）。
// Studio 是跨源 iframe，落点由剪辑台面板在外层容器接管（见 panels/timeline/index.vue 的投放盾）。
function startMediaDrag(event: DragEvent, item: MediaCardItem) {
  if (!event.dataTransfer || !directory) return;
  const payload = {
    path: item.path,
    absolutePath: cardAbsolute(item),
    mediaType: cardKind(item),
    ...(item.durationSeconds ? { durationSeconds: item.durationSeconds } : {}),
    directory,
  };
  event.dataTransfer.setData("application/x-lumo-media", JSON.stringify(payload));
  event.dataTransfer.setData("text/plain", cardAbsolute(item));
  event.dataTransfer.effectAllowed = "copy";
}

async function insertCard(item: MediaCardItem) {
  if (!sendToTimeline || !directory) return;
  try {
    // 生成结果自带 durationSeconds 时直接带上；没有则由 importTimelineSource 自动探测。
    await sendToTimeline(directory, item.path, item.durationSeconds ? { outPoint: item.durationSeconds } : undefined);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("插入剪辑台失败"));
  }
}
function openCard(item: MediaCardItem) {
  hostBridge.__electrobunSendToHost?.({ type: "openPath", path: cardAbsolute(item) });
}
function revealCard(item: MediaCardItem) {
  hostBridge.__electrobunSendToHost?.({ type: "showItemInFolder", path: cardAbsolute(item) });
}
async function copyCard(item: MediaCardItem) {
  try {
    await navigator.clipboard.writeText(cardAbsolute(item));
    ElMessage.success(translate("路径已复制"));
  } catch {
    ElMessage.warning(translate("复制失败，请手动选择路径"));
  }
}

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
// ACT(task-68)：生成结果三态（已取消 / 失败 / 超时 / 部分失败）+ 计费透明 + 重试。
const mediaToolData = computed<{ status?: string; model?: { providerId?: string; label?: string }; resources?: { id?: string; name?: string; size?: number; license?: string }[]; failures?: { kind?: string; reason?: string }[]; billing?: { upstreamSubmitted?: boolean }; note?: string } | undefined>(() => {
  if (tool.status !== "success") return undefined;
  try {
    const value = typeof tool.result === "string" ? JSON.parse(tool.result) : tool.result;
    if (!value || typeof value !== "object") return undefined;
    // 媒体生成卡片 + 任意工具的 resource_missing（lemoRender/readLemoStyle/reviewVisual 等）都要能拉起资源确认框
    if (tool.name !== "generateMediaInPanel" && (value as { status?: unknown }).status !== "resource_missing") return undefined;
    return value as Record<string, unknown>;
  } catch { return undefined; }
});
// ACT(task-82)：生成结果卡片标注「扣谁的钱」——本地模式不产生 Lumo 账单，官方模式才计入。
// ACT(task-87 D2)：资源未安装 → 卡片内直接拉起下载确认框；装完提示重试原操作。
const resourceMissing = computed(() => (mediaToolData.value?.status === "resource_missing" ? mediaToolData.value.resources ?? [] : []));
const resourceDialogVisible = ref(false);
const resourceDialog = shallowRef<Component>();
const resourceInstalled = ref(false);
function onResourceInstalled() {
  resourceInstalled.value = true;
}
watch(resourceDialogVisible, value => {
  if (value) resourceDialog.value ??= defineAsyncComponent(() => import("@/components/settings/panels/resources/resourceConfirmDialog.vue"));
});
// 产品要求：工具报 resource_missing 时直接在对话里弹下载确认框，不用用户去设置页找。
watch(resourceMissing, list => {
  if (!list.length || resourceInstalled.value) return;
  resourceDialog.value ??= defineAsyncComponent(() => import("@/components/settings/panels/resources/resourceConfirmDialog.vue"));
  resourceDialogVisible.value = true;
}, { immediate: true, deep: true });
const mediaBilling = computed(() => {
  const providerId = mediaToolData.value?.model?.providerId;
  if (!providerId) return "";
  return providerId === "multiTenant"
    ? translate("本次已计入 Lumo 账单（官方积分）")
    : translate("本次使用你自己的算力汇 Key，未计入 Lumo 账单");
});
// 单价：官方模型 label 形如「GPT Image 2.5 · 0.019 CNY/次」，本地目录通常不带价格 → 没有就不显示。
const mediaUnitPrice = computed(() => {
  const label = mediaToolData.value?.model?.label ?? "";
  const match = /([\d.]+)\s*(CNY|¥)\s*\/\s*([^\s·]+)/i.exec(label);
  return match ? `¥${match[1]}/${match[3]}` : "";
});

const mediaRetryPrompt = computed(() => {
  if (tool.name !== "generateMediaInPanel") return "";
  const input = (typeof tool.args === "string" ? (() => { try { return JSON.parse(tool.args); } catch { return undefined; } })() : tool.args) as { prompt?: unknown } | undefined;
  return typeof input?.prompt === "string" ? input.prompt : "";
});
const mediaNotice = computed(() => {
  if (tool.name !== "generateMediaInPanel") return "";
  if (tool.status === "interrupted") {
    return translate("已中断：已生成的产物仍可用；上游可能已产生费用。可点「重试」把提示词填回输入框后再发送。");
  }
  if (tool.status === "error") {
    const reason = typeof tool.result === "string" && tool.result.trim() ? tool.result.trim() : translate("未知原因");
    return `${translate("生成失败")}：${reason}`;
  }
  const data = mediaToolData.value;
  if (data?.status === "cancelled") return data.note ?? translate("已取消（你点的停止）：已生成的产物仍可用；上游可能已产生费用。");
  if (data?.status === "partial") return `${translate("部分失败")}（${data.failures?.length ?? 0} ${translate("条")}）：${data.note ?? translate("已成功的产物仍可用")}`;
  return "";
});
const mediaNoticeDanger = computed(() => tool.status === "error" || mediaToolData.value?.status === "partial");
function retryMediaGeneration() {
  if (!mediaRetryPrompt.value) return;
  window.dispatchEvent(new CustomEvent("lumo:agent-retry", { detail: { prompt: mediaRetryPrompt.value } }));
  ElMessage.info(translate("已把提示词填回输入框，确认后发送"));
}

const toolStatusLabels = { running: "调用中…", success: "已完成", error: "调用失败", interrupted: "已中断" };
const toolCodeOptions = { maxHeight: 240, lineNumbers: false };
const args = computed(() => formatToolData(tool.args));
const result = computed(() => formatToolData(tool.result));
const marketCases = computed(() => {
  if (tool.name !== "listMarketCases" || tool.status !== "success" || typeof tool.result !== "string") return [];
  try {
    const matches: unknown = JSON.parse(tool.result);
    if (!Array.isArray(matches)) return [];
    return templateCatalog.filter(item => matches.some(match => match?.id === item.id));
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
// 媒体产物卡片（DSH 式一个交互框：缩略图 + 文件名 + 剪辑台/打开方式）
.mediaNotice {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 2px;
  padding: 6px 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-regular);
  background: var(--el-fill-color-light);
  border-radius: var(--ui-radius-small);
}
.mediaNotice.danger { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
.mediaNoticeText { flex: 1; min-width: 0; }
.mediaRetry { flex: 0 0 auto; }
.mediaCanvasNote { margin: 4px 0 2px; font-size: 12px; color: var(--el-text-color-secondary); }
.resourceMissing { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 6px 0; padding: 8px 10px;
  font-size: var(--fs-caption); color: var(--el-text-color-regular); background: var(--el-fill-color-lighter); border-radius: var(--ui-radius); }
.resourceMissingText { flex: 1 1 220px; }
.resourceInstalledHint { margin: 4px 0 0; font-size: var(--fs-caption-2); color: var(--el-color-success); }
.mediaCardBilling {
  display: block;
  margin-top: 2px;
  font-size: calc(var(--fs-caption-2) - 1px);
  line-height: 1.4;
  color: var(--el-text-color-placeholder);
}
.mediaCards {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px 0;
}
.mediaCard {
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  padding: 8px 10px;
  background: var(--el-fill-color-blank);
}
.mediaCardThumb {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  cursor: pointer;
  border-radius: 8px;
  overflow: hidden;
  background: var(--el-fill-color-light);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--el-text-color-secondary);
  flex: 0 0 auto;
  img, video { width: 100%; height: 100%; object-fit: cover; display: block; }
  video { background: #000; }
}
.mediaCardInfo {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mediaCardName {
  border: 0;
  background: transparent;
  padding: 0;
  text-align: left;
  cursor: pointer;
  font-size: 13px;
  color: var(--el-text-color-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mediaCardMeta {
  font-size: 11px;
  color: var(--el-text-color-secondary);
}
.mediaCardActions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}
/* ACT(task-103)：预览弹窗 append-to-body 后 scoped 样式不命中（teleport 出去的元素没有 data-v 属性），
   会被渲染成「一块白」；这里用 :global 让弹窗内容样式在 teleport 后仍然生效。 */
:global(.mediaViewer .el-dialog__body) { padding: 16px 20px 8px; }
:global(.mediaViewer .mediaViewerBody) {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 200px;
  background: var(--el-fill-color-lighter);
  border-radius: 8px;
  overflow: hidden;
  img, video { max-width: 100%; max-height: 70vh; display: block; background: #000; }
  audio { width: 100%; }
}
:global(.mediaViewer .mediaViewerEmpty) {
  font-size: 13px;
  color: var(--el-text-color-secondary);
  padding: 40px;
  margin: 0;
}
.mediaCardMenu {
  display: flex;
  flex-direction: column;
  button {
    text-align: left;
    border: 0;
    background: transparent;
    padding: 6px 8px;
    border-radius: 6px;
    font-size: 12px;
    cursor: pointer;
    &:hover { background: var(--el-fill-color-light); }
  }
}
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
