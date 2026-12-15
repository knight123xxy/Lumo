<template>
  <div class="appShell" :class="{ sidebarCollapsed, headerAtWindowStart: sidebarCollapsed && !agentVisible, timelineMode: activeWorkspacePanel === 'timeline', nativeTitlebar: actualPlatform.isDesktop && actualPlatform.isMac, fullscreenWindow }" :inert="workspaceStore.projectLoadingVisible">
    <appSidebar
      v-show="!sidebarCollapsed"
      :disabled="!currentPage || currentPage.navigationBusy || creatingConversation"
      :activeSection="activeSection"
      @create="projectModeVisible = true"
      @createProject="projectModeVisible = true"
      @createChat="createConversation"
      @toggle="sidebarCollapsed = true"
      @section="goSection"
      @openProject="project => currentPage?.openSidebarProject(project)"
      @openChat="openChat"
      @settings="openSettingsPanel"
      @account="openSettingsPanel('account')"
      @update="openSettingsPanel('about')" />
    <agentColumn v-show="route.path === '/workspace' && workspaceStore.project" ref="agentRef" v-model="agentVisible" :mode="workspacePage?.agentMode ?? workspaceStore.project?.mode ?? 'canvas'" :active="route.path === '/workspace'" @command="runAgentCommand">
      <template #menuItems>
        <template v-if="workspacePage?.canvasMenu">
          <el-dropdown-item divided command="add" :disabled="workspacePage.canvasMenu.canvasBlocked">{{ translate('添加节点') }}</el-dropdown-item>
          <el-dropdown-item command="search" :disabled="workspacePage.canvasMenu.canvasBlocked">{{ translate('搜索节点') }}</el-dropdown-item>
          <el-dropdown-item command="hand">{{ workspacePage.canvasMenu.hand ? translate('切换为移动工具') : translate('切换为抓手') }}</el-dropdown-item>
          <el-dropdown-item command="sendTimeline" :disabled="workspacePage.canvasMenu.sendBlocked">{{ translate('发送到剪辑') }}</el-dropdown-item>
          <el-dropdown-item command="previs" :disabled="workspacePage.canvasMenu.previsBlocked">{{ translate('白模预演') }}</el-dropdown-item>
          <el-dropdown-item v-if="workspacePage.canvasMenu.hasScene" command="previsScene" :disabled="workspacePage.canvasMenu.sceneBlocked">{{ translate('预演当前场景') }}</el-dropdown-item>
          <el-dropdown-item v-if="workspacePage.canvasMenu.hasShot" command="shot" :disabled="workspacePage.canvasMenu.shotBlocked">{{ translate('转为视频生成节点') }}</el-dropdown-item>
          <el-dropdown-item command="help">{{ translate('帮助与反馈') }}</el-dropdown-item>
        </template>
        <template v-if="workspaceStore.project">
          <el-dropdown-item divided command="wf-film">{{ translate('开始一键成片') }}</el-dropdown-item>
        </template>
      </template>
    </agentColumn>
    <div class="shellContent">
      <!-- task-70：唯一一层工作区标题行。左组 [⧉] + 标题（canvasMenu 的「项目名+画布切换」teleport 到这里），
           右组 = Agent 收起时的「打开对话」。行内用 flex 排，不再绝对定位 + 手算 px。 -->
      <header v-if="route.path === '/workspace'" class="workspaceHeader" aria-label="工作区标题行">
        <div class="workspaceHeaderLeft">
          <button v-if="sidebarCollapsed" class="headerToggle" type="button" :aria-label="translate('展开侧栏')"
            :title="translate('展开侧栏')" :aria-expanded="false" aria-controls="workspaceSidebar" @click="sidebarCollapsed = false">
            <icon-layout-sidebar-left-expand :size="16" aria-hidden="true" />
          </button>
          <!-- 画布：名称 + 画布切换（canvasMenu 的卡片 teleport 进来）；剪辑/文档：只显示项目名（文档再加文档名）。 -->
          <div v-show="activeWorkspacePanel === 'canvas'" id="workspaceHeaderTitle" class="workspaceHeaderTitle" />
          <span v-if="activeWorkspacePanel !== 'canvas' && workspaceStore.project" class="workspaceHeaderPlainTitle">
            {{ workspaceStore.project.name }}<template v-if="activeWorkspacePanel === 'document' && workspaceDocumentName"> · {{ workspaceDocumentName }}</template>
          </span>
        </div>
        <div class="workspaceHeaderRight">
          <el-button v-if="!agentVisible && workspaceStore.project" class="headerAgentButton" text size="small"
            :aria-label="translate('打开对话框')" :title="translate('打开对话框')" @click="agentVisible = true">
            <icon-message :size="16" aria-hidden="true" />
            <span>{{ translate('对话') }}</span>
          </el-button>
        </div>
      </header>
      <button v-else-if="sidebarCollapsed" class="headerToggle headerToggleFloat" type="button" :aria-label="translate('展开侧栏')"
        :title="translate('展开侧栏')" :aria-expanded="false" aria-controls="workspaceSidebar" @click="sidebarCollapsed = false">
        <icon-layout-sidebar-left-expand :size="16" aria-hidden="true" />
      </button>
      <router-view v-slot="{ Component }">
        <component :is="Component" ref="currentPage" />
      </router-view>
    </div>
    <settingsDialog ref="settingsPanel" v-model="settingsVisible" />
    <creationDialog v-model="projectModeVisible" :busy="currentPage?.navigationBusy" @select="createProjectInMode" />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";
import { computed, onMounted, onScopeDispose, provide, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { IconLayoutSidebarLeftExpand } from "@tabler/icons-vue";
import type { CanvasContext } from "@lumo/tool-canvas/runtime";
import type { MentionCanvasSource } from "@lumo/server/agent/mentionSources";
import { waitForControlValue } from "@/lib/mcpControl";
import http from "@/lib/http";
import { actualPlatform } from "@/lib/platform";
import { currentUser } from "@/stores/multiTenant";
import { saveSettings, settings } from "@/stores/settings";
import { invalidateNodeModels } from "@lumo/nodes-scaffold/nodeAi";
import { useWorkspaceStore, type Project, type ProjectMode } from "@/stores/workspace";
import settingsDialog from "@/components/settings/index.vue";
import appSidebar from "./home/components/appSidebar.vue";
import creationDialog from "./home/components/creationDialog.vue";
import agentColumn from "./workspace/components/agentColumn.vue";

type WorkspaceAgentPage = {
  agentReady: boolean;
  agentMode: ProjectMode;
  // task-75：标题行按当前面板切换（workspace/index.vue 暴露）。
  activePanel?: "canvas" | "document" | "timeline";
  documentName?: string;
  canvasMenu?: {
    canvasBlocked: boolean;
    hand: boolean;
    sendBlocked: boolean;
    previsBlocked: boolean;
    hasScene: boolean;
    sceneBlocked: boolean;
    hasShot: boolean;
    shotBlocked: boolean;
  };
  runCanvasCommand(command: string): void | Promise<void>;
  getCanvasContext(): CanvasContext | undefined;
  getMentionSource(): MentionCanvasSource | undefined;
  activateCanvas(): Promise<boolean>;
  openFilmTimeline(): Promise<void>;
  sendToTimeline(path: string, options?: { at?: number; inPoint?: number; outPoint?: number }): Promise<void>;
  canAnnotate(kind: "region" | "range" | "sentence"): boolean;
  annotateSelection(kind: "region" | "range" | "sentence"): void;
};

const router = useRouter();
const route = useRoute();
const workspaceStore = useWorkspaceStore();
const lifetime = new AbortController();
onScopeDispose(() => lifetime.abort());

// ACT(task-45)：用户显式关掉官方模型（officialModels=false）后，设置加载时的账号供应商自动刷新
// 会把账号供应商再装回来；这里在应用启动后收敛一次，保证「用自己的渠道 Key」重启后仍是关闭态。
let officialModelsNormalized = false;
watch([() => settings.value.officialModels, () => settings.value.lumoProvider], ([flag, provider]) => {
  if (officialModelsNormalized || flag !== false || !provider) return;
  officialModelsNormalized = true;
  void saveSettings(() => ({ lumoProvider: null })).then(() => {
    invalidateNodeModels("media");
    invalidateNodeModels("language");
  }).catch(() => { officialModelsNormalized = false; });
}, { immediate: true });

const sidebarCollapsed = ref(false);
// ACT: 窄窗口自动收起侧栏，避免内容区被挤到不可用；窗口变宽时若由自动收起则恢复。
const narrowLayout = typeof window === "undefined" ? undefined : window.matchMedia("(max-width: 900px)");
let sidebarAutoCollapsed = false;
function syncNarrowLayout(narrow: boolean) {
  if (narrow && !sidebarCollapsed.value) {
    sidebarCollapsed.value = true;
    sidebarAutoCollapsed = true;
  } else if (!narrow && sidebarAutoCollapsed) {
    sidebarCollapsed.value = false;
    sidebarAutoCollapsed = false;
  }
}
if (narrowLayout) {
  syncNarrowLayout(narrowLayout.matches);
  const onNarrowChange = (event: MediaQueryListEvent) => syncNarrowLayout(event.matches);
  narrowLayout.addEventListener("change", onNarrowChange);
  onScopeDispose(() => narrowLayout.removeEventListener("change", onNarrowChange));
}
const currentPage = shallowRef<Partial<WorkspaceAgentPage> & {
  navigationBusy: boolean;
  createSidebarProject(mode: ProjectMode): Promise<void | boolean>;
  openSidebarProject(project: Project, mode?: ProjectMode): Promise<Project | undefined>;
} | null>(null);
// ACT: 路由内容切换期间不向上一页派发工作区命令。
const workspacePage = computed(() => route.path === "/workspace" && currentPage.value?.getCanvasContext ? currentPage.value as WorkspaceAgentPage : undefined);
const agentVisible = ref(false);
// task-80：macOS 原生全屏时红绿灯不存在——标题行不要 30px 空行、控件不要 82px 左偏移。
// ACT: 没有原生窗口 API，用「webview 是否铺满整块屏幕」判定（全屏会隐藏菜单栏/标题栏，窗口与缩放模式恒小于 screen）。
const fullscreenWindow = ref(false);
function syncFullscreenWindow() {
  fullscreenWindow.value = actualPlatform.isDesktop && actualPlatform.isMac
    && window.innerWidth >= window.screen.width - 1 && window.innerHeight >= window.screen.height - 1;
}
onMounted(() => {
  syncFullscreenWindow();
  window.addEventListener("resize", syncFullscreenWindow);
  document.addEventListener("fullscreenchange", syncFullscreenWindow);
});
onScopeDispose(() => {
  window.removeEventListener("resize", syncFullscreenWindow);
  document.removeEventListener("fullscreenchange", syncFullscreenWindow);
});
// task-75：标题行内容随工作区当前面板切换（workspace/index.vue 已 expose）。
const activeWorkspacePanel = computed<"canvas" | "document" | "timeline">(() => workspacePage.value?.activePanel ?? "canvas");
const workspaceDocumentName = computed(() => workspacePage.value?.documentName ?? "");
function annotateFromTimeline(kind: "region" | "range" | "sentence") {
  // 产品缺陷 4：原来 canAnnotate 为 false 时静默什么都不做，用户以为按钮坏了。
  const page = workspacePage.value;
  if (!page) { ElMessage.warning(translate("标注要在工作区里用：先打开一个项目")); return; }
  if (!page.canAnnotate(kind)) {
    ElMessage.info(kind === "region"
      ? translate("当前场景不能标注区域：请先在画布选中区域，或切到有画面的预览")
      : kind === "range"
        ? translate("当前场景不能标注时间范围：请先在时间线选中片段区间")
        : translate("当前场景不能标注句子：请先在文字稿里选中一句话"));
    return;
  }
  page.annotateSelection(kind);
}
const agentRef = ref<InstanceType<typeof agentColumn>>();
let enteredWorkspace = false;
watch(() => [route.path, route.query.agent, workspaceStore.project?.directory] as const, ([path, agent, directory]) => {
  if (!directory) agentVisible.value = false;
  if (path !== "/workspace" || !directory) return;
  if (agent === "1" || (!enteredWorkspace && agent !== "0")) agentVisible.value = true;
  if (agent === "0") agentVisible.value = false;
  enteredWorkspace = true;
}, { immediate: true });
watch(() => workspaceStore.pendingAgentMessage, message => {
  if (message?.directory === workspaceStore.project?.directory && message) agentVisible.value = true;
});

watch(() => workspaceStore.pendingAgentDraft, draft => {
  if (draft && draft.directory === workspaceStore.project?.directory) agentVisible.value = true;
});

provide("canvas", () => workspacePage.value?.getCanvasContext());
provide("agentAnnotate", {
  get region() { return workspacePage.value?.canAnnotate("region") ? () => annotateFromTimeline("region") : undefined; },
  get range() { return workspacePage.value?.canAnnotate("range") ? () => annotateFromTimeline("range") : undefined; },
  get sentence() { return workspacePage.value?.canAnnotate("sentence") ? () => annotateFromTimeline("sentence") : undefined; },
});
provide("mentionCanvas", () => workspacePage.value?.getMentionSource());
provide("canDispatchPendingAgentMessage", () => workspacePage.value?.agentReady === true);
const settingsVisible = ref(false);
const settingsPanel = ref<InstanceType<typeof settingsDialog>>();
function openSettingsPanel(id?: string) {
  if (id) return settingsPanel.value?.openPanel(id) ?? false;
  settingsVisible.value = true;
  return true;
}
provide("openSettingsPanel", openSettingsPanel);
provide("settingsVisible", settingsVisible);
provide("openFilmTimeline", async (directory: string) => {
  if (directory !== workspaceStore.project?.directory) return;
  await withWorkspace(page => page.openFilmTimeline());
});
provide("sendToTimeline", async (directory: string, path: string, options?: { at?: number; inPoint?: number; outPoint?: number }) => {
  if (directory !== workspaceStore.project?.directory) return;
  await withWorkspace(page => page.sendToTimeline(path, options));
});

async function withWorkspace<T>(action: (page: WorkspaceAgentPage, directory: string) => T | Promise<T>) {
  const directory = workspaceStore.project?.directory;
  if (!directory) return;
  try {
    if (route.path !== "/workspace") await router.push("/workspace");
    if (route.path !== "/workspace" || workspaceStore.project?.directory !== directory) return;
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]);
    const page = await waitForControlValue(() => workspacePage.value, signal);
    if (workspacePage.value !== page || workspaceStore.project?.directory !== directory) return;
    return await action(page, directory);
  } catch (error) {
    if (!lifetime.signal.aborted) ElMessage.error(error instanceof Error ? error.message : translate("工作区尚未就绪"));
  }
}

provide("activateCanvasPanel", async () => await withWorkspace(async (page, directory) => {
  if (!await page.activateCanvas()) return false;
  const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]);
  return await waitForControlValue(() => {
    if (workspacePage.value !== page || directory !== workspaceStore.project?.directory) return false;
    return page.getCanvasContext() ? true : undefined;
  }, signal);
}) ?? false);

function runAgentCommand(command: string) {
  const workflow = agentChips.find(item => command === `wf-${item.id}`);
  if (workflow) return insertWorkflowPrompt(workflow.prompt);
  if (workspacePage.value?.canvasMenu) return workspacePage.value.runCanvasCommand(command);
}

// 快捷创作：把画布上原来的表单入口收进对话，点击后把任务写进输入框，由 Agent 继续追问与执行。
const agentChips = [
  { id: "film", label: "一键成片", prompt: "用一键成片做一条 15–30 秒的短视频。先确认主题、素材与成片风格，再开始生成草稿。\n主题：" },
  { id: "previs", label: "白模预演", prompt: "把下面这段剧本做成白模预演：先拆分场景、机位和镜头时长，再生成预演。\n剧本：" },
] as const;
async function insertWorkflowPrompt(prompt: string) {
  try {
    if (await agentRef.value?.appendPrompt(prompt)) return;
    ElMessage.info(translate("对话输入区暂不可用，请稍后再试"));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("无法写入对话草稿"));
  }
}

provide("agentWorkflows", agentChips.map(({ id, label, prompt }) => ({
  id, label, run: () => void insertWorkflowPrompt(prompt),
})));

const activeSection = computed(() => route.name === "marketCase" ? "skills" : route.path === "/home"
  ? route.query.section === "assets" && currentUser.value?.role !== "user" ? "assets"
    : route.query.section === "styles" ? "styles" : "skills"
  : undefined);

function goSection(section: string) {
  if (route.path === "/home") void router.replace({ query: { ...route.query, section } });
  else void router.push({ path: "/home", query: { section } });
}

const projectModeVisible = ref(false);
const creatingConversation = ref(false);
// 刚建完项目的一小段时间内忽略 URL 里的 create=1，避免收尾导航把弹窗再弹一次。
let suppressModeDialogUntil = 0;

async function createProjectInMode(mode: ProjectMode) {
  const page = currentPage.value;
  if (!page || page.navigationBusy) return;
  // ACT: 选定模式就立刻关弹窗。创建过程要几秒，弹窗留在屏幕上既挡视线，也会在异步收尾时
  // 出现「关掉又弹出再关掉」的闪回；失败用提示告知，用户再点一次新建即可。
  projectModeVisible.value = false;
  suppressModeDialogUntil = Date.now() + 5_000;
  const before = workspaceStore.project?.directory;
  const handled = await page.createSidebarProject(mode);
  const created = workspaceStore.project?.directory && workspaceStore.project.directory !== before;
  if (handled || created) agentVisible.value = true;
}

async function openChat(project: Project, file: string, mode?: ProjectMode) {
  const page = currentPage.value;
  if (!page || page.navigationBusy) return;
  const targetMode = mode ?? project.mode ?? "canvas";
  const opened = await page.openSidebarProject(project, targetMode);
  if (!opened || lifetime.signal.aborted || route.path !== "/workspace" || workspaceStore.project?.directory !== opened.directory) return;
  // 会话目标和栏位展开在应用壳内一起更新，跨页面也走同一个入口。
  workspaceStore.pendingAgentSession = { directory: opened.directory, file, mode: targetMode };
  agentVisible.value = true;
}

async function createConversation(project: Project) {
  const mode = project.mode ?? "canvas";
  const page = currentPage.value;
  if (!page || page.navigationBusy || creatingConversation.value) return;
  creatingConversation.value = true;
  try {
    const result = await http<{ file: string }>({ method: "POST", url: "/api/agent/create", data: { directory: project.directory, mode }, signal: lifetime.signal });
    lifetime.signal.throwIfAborted();
    workspaceStore.agentHistoryChange = { directory: project.directory };
    if (page === currentPage.value) await openChat(project, result.file, mode);
  } catch (error) {
    if (!lifetime.signal.aborted) ElMessage.error(error instanceof Error ? error.message : translate("新建对话失败"));
  } finally {
    creatingConversation.value = false;
  }
}

watch(() => [route.path, route.query.create], ([path, create]) => {
  if (path !== "/home" || create !== "1") return;
  if (Date.now() < suppressModeDialogUntil) {
    // 创建刚结束：只清掉 URL 参数，不再弹窗。
    const query = { ...route.query };
    delete query.create;
    void router.replace({ query });
    return;
  }
  projectModeVisible.value = true;
  const query = { ...route.query };
  delete query.create;
  void router.replace({ query });
}, { immediate: true });
</script>

<style scoped lang="scss">
.appShell {
  --sidebarWidth: clamp(212px, 18vw, 256px);
  // task-75：只有一行标题行；红绿灯行（macOS y 0–28）只留背景，标题行从红绿灯行之后开始（y=30）。
  // --shellHeaderTop/Height 同时供 agentColumn 使用，保证 Agent 头与标题行同一行。
  --workspaceHeaderOffset: 0px;
  --workspaceHeaderHeight: 32px;
  --shellHeaderTop: var(--workspaceHeaderOffset);
  --shellHeaderHeight: var(--workspaceHeaderHeight);
  // macOS hiddenInset 红绿灯占位：left 12→78 + 4px 间隙；非 macOS 桌面为 0。
  --trafficLightInset: 0px;
  position: relative;
  display: flex;
  height: 100dvh;
  overflow: hidden;

  .shellContent {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    // 内容/背景仍从 y=0 出血（保住「顶满」），标题行浮在其上。
    padding-top: 0;
  }

  // 唯一一层标题行：顶在 y=0，横向通栏；红绿灯浮在它上面，只让开左侧那 82px。
  .workspaceHeader {
    position: absolute;
    inset-block-start: var(--workspaceHeaderOffset);
    inset-inline: 0;
    z-index: 12;
    display: flex;
    gap: 8px;
    align-items: center;
    height: var(--workspaceHeaderHeight);
    padding-inline: 12px;
    pointer-events: none;

    > * { pointer-events: auto; }
  }

  // 侧栏+对话都收起时，内容区就是窗口最左：整行左内边距让开红绿灯（macOS 82px，其它平台 12px）。
  &.headerAtWindowStart .workspaceHeader {
    padding-inline-start: max(12px, var(--trafficLightInset));
  }

  // 剪辑台是固定深色面板：标题行落在深色底上时改用浅色文字。
  &.timelineMode {
    .workspaceHeaderPlainTitle { color: #e8e8ea; }
    .headerAgentButton { color: #c9c9d1; }
    .headerToggle { color: #a6a6b0; }
  }

  .workspaceHeaderPlainTitle {
    overflow: hidden;
    color: var(--el-text-color-primary);
    font-size: var(--fs-body);
    font-weight: 500;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .workspaceHeaderLeft,
  .workspaceHeaderTitle {
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
  }

  .workspaceHeaderRight {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-inline-start: auto;
  }

  // 收起态展开按钮：标题行左组第一个子元素 → 天然最左（x=12），不再手算 82/44。
  .headerToggle {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--el-text-color-secondary);
    background: transparent;
    border: 0;
    border-radius: var(--radius-md);
    cursor: pointer;

    &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
  }

  &.nativeTitlebar {
    // ACT(task-95)：产品明确不要顶部空带——窗口模式内容也从 y=0 开始，只按水平 82px 让开红绿灯。
    --trafficLightInset: 82px;
    --workspaceHeaderOffset: 0px;

    // 侧栏收起时 Agent 列在最左，头部文字同样要让开红绿灯（否则 y0–32 的「新对话」压到灯上）。
    &.sidebarCollapsed { --agentHeaderStart: max(12px, var(--trafficLightInset)); }
  }

  // 全屏（无红绿灯）：顶部不留空行、控件贴左 x=12。
  &.nativeTitlebar.fullscreenWindow {
    --trafficLightInset: 0px;
    --workspaceHeaderOffset: 0px;
  }

  // 首页等非工作区路由：没有标题行容器，收起态仍需要一个展开入口（同一行、让开红绿灯）。
  .headerToggleFloat {
    position: absolute;
    inset-block-start: var(--workspaceHeaderOffset);
    inset-inline-start: max(12px, var(--trafficLightInset));
    z-index: 12;
  }

  .headerAgentButton {
    flex-shrink: 0;
    gap: 4px;
    color: var(--el-text-color-regular);
  }
}
</style>
