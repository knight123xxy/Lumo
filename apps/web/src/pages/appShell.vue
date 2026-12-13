<template>
  <div class="appShell" :class="{ sidebarCollapsed, nativeTitlebar: actualPlatform.isDesktop && actualPlatform.isMac }" :inert="workspaceStore.projectLoadingVisible">
    <!-- tfoadm47：展开态收起按钮在 logo 行最右侧（appSidebar 内）；折叠后只保留这一个展开入口，位置不跳动。 -->
    <button
      v-if="sidebarCollapsed && !canvasOwnsSidebarToggle"
      class="sidebarToggle"
      type="button"
      :aria-label="translate('展开侧栏')"
      :title="translate('展开侧栏')"
      :aria-expanded="false"
      aria-controls="workspaceSidebar"
      @click="sidebarCollapsed = false">
      <icon-layout-sidebar-left-expand :size="16" aria-hidden="true" />
    </button>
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
          <el-dropdown-item divided command="wf-drama">{{ translate('开始短剧工作流') }}</el-dropdown-item>
          <el-dropdown-item command="wf-template">{{ translate('开始整集模板') }}</el-dropdown-item>
          <el-dropdown-item command="wf-marketing">{{ translate('开始营销脚本') }}</el-dropdown-item>
          <el-dropdown-item command="wf-film">{{ translate('开始一键成片') }}</el-dropdown-item>
        </template>
      </template>
    </agentColumn>
    <div class="shellContent">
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
import { computed, onScopeDispose, provide, ref, shallowRef, watch } from "vue";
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
// ACT(task-69)：侧栏收起时，展开按钮由「画布 toolbar 行」接管（与项目名同一行、最左 12px）。
// 这里把状态与动作 provide 下去；画布面板激活时把 canvasOwnsSidebarToggle 置 true，隐藏本组件原来的浮动按钮。
const canvasOwnsSidebarToggle = ref(false);
provide("canvasOwnsSidebarToggle", canvasOwnsSidebarToggle);
provide("sidebarCollapsedState", computed(() => sidebarCollapsed.value));
provide("expandSidebar", () => { sidebarCollapsed.value = false; });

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
  { id: "drama", label: "短剧工作流", prompt: "用短剧工作流做一条短剧：先按「剧本 → 分镜 → 关键画面 → 分镜视频」拆解，先给方案再逐镜生成。\n主题与要求：" },
  { id: "template", label: "整集模板", prompt: "用整集模板做一条成片。先和我确认模板结构、主题、文案与素材，再开始渲染。\n内容主题：" },
  { id: "marketing", label: "营销脚本", prompt: "写一条营销脚本。先问清产品、目标人群、卖点和投放平台，再输出脚本与分镜。\n产品与卖点：" },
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
  ? route.query.section === "assets" && currentUser.value?.role !== "user" ? "assets" : "skills"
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
  --shellHeaderTop: 21px;
  --shellHeaderHeight: 28px;
  position: relative;
  display: flex;
  height: 100dvh;
  overflow: hidden;

  .sidebarToggle {
    position: absolute;
    /* TapNow 做法：展开按钮与内容区标题同一行（不再浮在顶部空行），
       纵向与展开态侧栏 header 里的收起按钮同一带，两态切换位置不跳。 */
    inset-block-start: calc(var(--shellHeaderTop) + 20px + 3px);
    inset-inline-start: 12px;
    z-index: 20;
    display: grid;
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

  &.sidebarCollapsed {
    /* 收起态：侧栏不渲染，内容标题让出按钮宽度（48px），标题与按钮同行不重叠。 */
    --agentHeaderStart: 48px;
  }

  // ACT(task-67)：macOS hiddenInset 下不再保留横贯整窗的 28px 空行——内容直接顶到 y=0，
  // 只对「红绿灯所在的左上 78×28 小方块」做局部避让（内容标题/工具按钮在该小方块右侧，可顶满）。
  // 原生窗口拖动由 hiddenInset 标题条本身承担（不需要整块空行）。
  &.nativeTitlebar {
    --shellHeaderTop: 0px;
    --shellHeaderHeight: var(--titlebarInset);

    // 整块内容顶满（改前这里 padding-top: 28px，即产品说的「最上面没顶满」的来源）
    .shellContent { padding-top: 0; }

    // 收起态：展开按钮与内容标题同一行，位置让开红绿灯（12→78）后再放按钮
    .sidebarToggle {
      inset-block-start: 2px;
      inset-inline-start: 82px;
    }
    // 内容标题让出 78（红绿灯）+ 4（间隙）+ 24（按钮）+ 8（间距）= 114px，零重叠
    &.sidebarCollapsed { --agentHeaderStart: 114px; }
  }

  .shellContent {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;

  }
}
</style>
