<template>
  <div class="appShell" :inert="workspaceStore.projectLoadingVisible">
    <appSidebar
      v-model:collapsed="sidebarCollapsed"
      :disabled="!currentPage || currentPage.navigationBusy || creatingConversation"
      :activeSection="activeSection"
      @create="selectConversationProject()"
      @createProject="projectModeVisible = true"
      @createChat="selectConversationProject"
      @section="goSection"
      @openProject="project => currentPage?.openSidebarProject(project)"
      @openChat="openChat"
      @settings="currentPage?.openSidebarSettings()"
      @account="currentPage?.openSidebarSettings('account')"
      @update="currentPage?.openSidebarSettings('about')"
      @deviceLink="currentPage?.openSidebarSettings('deviceLink')" />
    <div class="shellContent">
      <el-tooltip v-if="workspaceStore.project && !agentVisible" :content="translate('展开 Lumo Agent')" placement="bottom" :showArrow="false">
        <el-button class="agentReopen" :aria-expanded="false" :aria-label="translate('展开 Lumo Agent')" aria-controls="agentPanel" @click="agentVisible = true">
          <icon-layout-sidebar-left-expand :size="17" aria-hidden="true" />
        </el-button>
      </el-tooltip>
      <router-view v-slot="{ Component }">
        <component :is="Component" ref="currentPage" />
      </router-view>
    </div>
    <div v-show="agentWidth > 0" class="agentSpace" :style="{ width: `${agentWidth}px` }" aria-hidden="true" />
    <floatingAgent ref="agentRef" v-model="agentVisible" :inert="workspaceStore.projectLoadingVisible" @resize="agentWidth = $event" @command="runAgentCommand">
      <template #menuItems>
        <template v-if="workspacePage?.canvasMenu">
          <el-dropdown-item divided command="add" :disabled="workspacePage.canvasMenu.canvasBlocked">{{ translate('添加节点') }}</el-dropdown-item>
          <el-dropdown-item command="search" :disabled="workspacePage.canvasMenu.canvasBlocked">{{ translate('搜索节点') }}</el-dropdown-item>
          <el-dropdown-item command="hand">{{ workspacePage.canvasMenu.hand ? translate('切换为移动工具') : translate('切换为抓手') }}</el-dropdown-item>
          <el-dropdown-item command="sendTimeline" :disabled="workspacePage.canvasMenu.sendBlocked">{{ translate('发送到剪辑') }}</el-dropdown-item>
          <el-dropdown-item v-if="workspacePage.canvasMenu.openFilmAvailable" command="sendStudio" :disabled="workspacePage.canvasMenu.sendBlocked">{{ translate('发送到 OpenFilm Studio') }}</el-dropdown-item>
          <el-dropdown-item command="previs" :disabled="workspacePage.canvasMenu.previsBlocked">{{ translate('白模预演') }}</el-dropdown-item>
          <el-dropdown-item v-if="workspacePage.canvasMenu.hasScene" command="previsScene" :disabled="workspacePage.canvasMenu.sceneBlocked">{{ translate('预演当前场景') }}</el-dropdown-item>
          <el-dropdown-item v-if="workspacePage.canvasMenu.hasShot" command="shot" :disabled="workspacePage.canvasMenu.shotBlocked">{{ translate('转为视频生成节点') }}</el-dropdown-item>
          <el-dropdown-item command="help">{{ translate('帮助与反馈') }}</el-dropdown-item>
        </template>
        <template v-if="workspaceStore.project">
          <el-dropdown-item divided command="wf-drama">{{ translate('短剧工作流表单') }}</el-dropdown-item>
          <el-dropdown-item command="wf-template">{{ translate('整集模板表单') }}</el-dropdown-item>
          <el-dropdown-item command="wf-marketing">{{ translate('营销脚本表单') }}</el-dropdown-item>
          <el-dropdown-item command="wf-film">{{ translate('一键成片表单') }}</el-dropdown-item>
        </template>
      </template>
    </floatingAgent>
    <creationDialog v-model="projectModeVisible" :busy="currentPage?.navigationBusy" @select="createProjectInMode" />
    <creationDialog v-model="conversationCreationVisible" v-model:directory="conversationDirectory" conversation
      :projects="workspaceStore.projectList" :busy="creatingConversation" @select="createConversation" />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";
import { computed, onScopeDispose, provide, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { IconLayoutSidebarLeftExpand } from "@tabler/icons-vue";
import { ElMessage } from "element-plus";
import type { CanvasContext } from "@lumo/tool-canvas/runtime";
import type { MentionCanvasSource } from "@lumo/server/agent/mentionSources";
import { waitForControlValue } from "@/lib/mcpControl";
import http from "@/lib/http";
import { currentUser } from "@/stores/multiTenant";
import { useWorkspaceStore, type Project, type ProjectMode } from "@/stores/workspace";
import appSidebar from "./home/components/appSidebar.vue";
import creationDialog from "./home/components/creationDialog.vue";
import floatingAgent from "./workspace/components/floatingAgent.vue";

type WorkspaceAgentPage = {
  agentReady: boolean;
  canvasMenu?: {
    canvasBlocked: boolean;
    hand: boolean;
    openFilmAvailable: boolean;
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
  openWorkspaceTemplate(): Promise<void>;
};

const router = useRouter();
const route = useRoute();
const workspaceStore = useWorkspaceStore();
const lifetime = new AbortController();
onScopeDispose(() => lifetime.abort());

const sidebarCollapsed = ref(false);
const currentPage = shallowRef<Partial<WorkspaceAgentPage> & {
  navigationBusy: boolean;
  createSidebarProject(mode: ProjectMode): Promise<void | boolean>;
  openSidebarProject(project: Project, mode?: ProjectMode): Promise<Project | undefined>;
  openSidebarSettings(panel?: string): void;
} | null>(null);
// ACT: 路由内容切换期间不向上一页派发工作区命令。
const workspacePage = computed(() => route.path === "/workspace" && currentPage.value?.getCanvasContext ? currentPage.value as WorkspaceAgentPage : undefined);
const agentVisible = ref(false);
const agentWidth = ref(0);
const agentRef = ref<InstanceType<typeof floatingAgent>>();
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
provide("mentionCanvas", () => workspacePage.value?.getMentionSource());
provide("canDispatchPendingAgentMessage", () => workspacePage.value?.agentReady === true);
provide("openSettingsPanel", (id: string) => currentPage.value?.openSidebarSettings(id));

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
provide("openWorkspaceTemplate", () => withWorkspace(page => page.openWorkspaceTemplate()));

function runAgentCommand(command: string) {
  if (command.startsWith("wf-")) return withWorkspace(page => page.runCanvasCommand(command));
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
provide("agentWorkflows", agentChips.map(({ id, label, prompt }) => ({
  id, label, run: () => agentRef.value?.appendPrompt(prompt),
})));

const activeSection = computed(() => route.path === "/home"
  ? route.query.section === "assets" && currentUser.value?.role !== "user" ? "assets" : "skills"
  : undefined);

function goSection(section: string) {
  if (route.path === "/home") void router.replace({ query: { ...route.query, section } });
  else void router.push({ path: "/home", query: { section } });
}

const projectModeVisible = ref(false);
const conversationCreationVisible = ref(false);
const conversationDirectory = ref("");
const creatingConversation = ref(false);

function selectConversationProject(project?: Project) {
  const selected = project ?? workspaceStore.projectList.find(item => item.directory === workspaceStore.project?.directory) ?? workspaceStore.projectList[0];
  if (!selected) {
    projectModeVisible.value = true;
    return;
  }
  conversationDirectory.value = selected.directory;
  conversationCreationVisible.value = true;
}

async function createProjectInMode(mode: ProjectMode) {
  const page = currentPage.value;
  if (!page || page.navigationBusy) return;
  if (await page.createSidebarProject(mode)) projectModeVisible.value = false;
}

async function openChat(project: Project, file: string, mode?: ProjectMode) {
  const page = currentPage.value;
  if (!page || page.navigationBusy) return;
  const opened = await page.openSidebarProject(project, mode);
  if (!opened || lifetime.signal.aborted || route.path !== "/workspace" || workspaceStore.project?.directory !== opened.directory) return;
  // 会话目标和浮窗展开在应用壳内一起更新，跨页面也走同一个入口。
  workspaceStore.pendingAgentSession = { directory: opened.directory, file };
  agentVisible.value = true;
}

async function createConversation(mode: ProjectMode) {
  const project = workspaceStore.projectList.find(item => item.directory === conversationDirectory.value);
  const page = currentPage.value;
  if (!project || !page || page.navigationBusy || creatingConversation.value) return;
  creatingConversation.value = true;
  try {
    const result = await http<{ file: string }>({ method: "POST", url: "/api/agent/create", data: { directory: project.directory, mode }, signal: lifetime.signal });
    lifetime.signal.throwIfAborted();
    workspaceStore.agentHistoryChange = { directory: project.directory };
    conversationCreationVisible.value = false;
    if (page === currentPage.value) await openChat(project, result.file, mode);
  } catch (error) {
    if (!lifetime.signal.aborted) ElMessage.error(error instanceof Error ? error.message : translate("新建对话失败"));
  } finally {
    creatingConversation.value = false;
  }
}

watch(() => [route.path, route.query.create], ([path, create]) => {
  if (path !== "/home" || create !== "1") return;
  projectModeVisible.value = true;
  const query = { ...route.query };
  delete query.create;
  void router.replace({ query });
}, { immediate: true });
</script>

<style scoped lang="scss">
.appShell {
  display: flex;
  height: 100dvh;
  overflow: hidden;

  .shellContent {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;

    .agentReopen {
      position: absolute;
      top: calc(59px + var(--titlebarInset, 0px));
      left: 15px;
      z-index: 6;
      width: 32px;
      height: 32px;
      padding: 0;
    }
  }

  .agentSpace { flex: 0 0 auto; }
}
</style>
