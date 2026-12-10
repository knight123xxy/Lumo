<template>
  <div class="home" :inert="creating || opening || workspaceStore.projectLoadingVisible">
    <bg class="pageBackground" />
    <homeAdvertisementCarousel class="topPromotion" :advertisements="advertisements.banners" placement="banner" :mode="advertisements.bannerMode" :interval="advertisements.bannerInterval" @activate="activateAdvertisement" />
    <el-scrollbar v-show="activeSection !== 'assets'" ref="pageScroll" class="pageScroll">
      <div class="pageBody">
        <el-main class="pageContent">
          <skillsPage v-show="activeSection === 'skills'" :active="activeSection === 'skills'" :disabled="creating || opening" @start="startPipeline" @openTemplate="openCaseTemplate" @copyProjectCase="copyProjectCase" @createProductPromo="createProductPromo" @startPrompt="startPrompt" @manage="openSettingsPanel?.('pluginMarket')" />
        </el-main>
      </div>
    </el-scrollbar>
    <!-- 素材库自带内部滚动，需要确定高度，所以与滚动区占同一格，而不放进滚动区。 -->
    <assetsPage v-if="currentUser?.role !== 'user'" v-show="activeSection === 'assets'" :active="activeSection === 'assets'" />
    <el-dialog v-model="filmProjectVisible" :title="`${translate(destinationLabels[workspaceDestination])} · ${translate('选择工作区')}`" width="min(440px, calc(100vw - 32px))">
      <el-select v-if="workspaceStore.projectList.length" v-model="filmProjectDirectory" :placeholder="translate('选择已有项目')" :aria-label="translate('选择已有项目')">
        <el-option v-for="project in workspaceStore.projectList" :key="project.directory" :label="project.name" :value="project.directory" />
      </el-select>
      <template #footer>
        <el-button @click="startWorkspace()">{{ translate('新建项目') }}</el-button>
        <el-button v-if="workspaceStore.projectList.length" type="primary" :disabled="!filmProjectDirectory" @click="startWorkspace(filmProjectDirectory)">{{ translate('打开项目') }}</el-button>
      </template>
    </el-dialog>
    <workspacePicker ref="relocationPicker" hideTrigger />
  </div>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";
import axios from "axios";
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage, ElMessageBox, type ScrollbarInstance } from "element-plus";
import type { HomeAdvertisement, HomeAdvertisements } from "@lumo/server/channel";
import { useWorkspaceStore, type Project, type ProjectMode } from "@/stores/workspace";
import { currentUser } from "@/stores/multiTenant";
import http from "@/lib/http";
import { emptyProductPromoInput, requestProductPromo } from "@/lib/productPromo";
// 336 §四：宣传片/歌词 MV 退役；保留常量便于同批删除时一次性清干净。
const legacyPromoAllowed = false;
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { timelineProjectFile, uid } from "@/pages/workspace/panels/timeline/timelineModel";
import type { TimelineProject } from "@/pages/workspace/panels/timeline/timelineTypes";
import bg from "./bg.vue";
import workspacePicker from "./workspacePicker.vue";
import homeAdvertisementCarousel from "./homeAdvertisementCarousel.vue";
import assetsPage from "./pages/assets/index.vue";
import skillsPage from "./pages/skills/index.vue";
import { productPromoCase, projectCase, type CaseThemeId, type TemplateStructure } from "@lumo/server/templateCatalog";
import { modelChoices, saveSettings } from "@/stores/settings";
import { getDefaultModelKey } from "@/components/settings/panels/model/defaultModels";

const openSettingsPanel = inject<(id: string) => boolean>("openSettingsPanel");
const advertisements = ref<HomeAdvertisements>({ banner: null, banners: [], bannerMode: "carousel", bannerInterval: 5, sidebar: [] });
const pageScroll = ref<ScrollbarInstance>();
const activeSection = ref("skills");
const homeSectionIds = ["skills", "assets"];

const router = useRouter();
const route = useRoute();
const pageLifetime = new AbortController();
const creating = ref(false);
const opening = ref(false);
const filmProjectVisible = ref(false);
const filmProjectDirectory = ref("");
let marketTemplate: { item: TemplateStructure; theme?: CaseThemeId } | undefined;
function openCaseTemplate(item: TemplateStructure, theme?: CaseThemeId) {
  marketTemplate = { item, theme };
  return enterDestination("template");
}
async function copyProjectCase() {
  if (creating.value || opening.value) return;
  creating.value = true;
  try {
    const { directory } = await http<{ directory: string }>({ method: "POST", url: "/api/workspaces/copyCase", data: { caseId: projectCase.id }, signal: pageLifetime.signal });
    await workspaceStore.openProject(directory, directory, pageLifetime.signal, "edit");
    await nextTick();
    await saveSettings();
    await enterWorkspace("timeline");
  } catch (error) {
    if (!pageLifetime.signal.aborted) ElMessage.error(error instanceof Error ? error.message : translate("无法新建项目，请重试"));
  } finally { creating.value = false; }
}

async function createProductPromo({ target, title, sellingPoint, recording }: {
  target: "canvas" | "edit" | "example"; title: string; sellingPoint: string; recording?: File;
}) {
  if (creating.value || opening.value) return;
  // 336 §四：产品宣传片退役，入口已撤；旧调用方直接拦下，不再建工程。
  if (!legacyPromoAllowed) { ElMessage.warning(translate("产品宣传片已下线：这一版只保留画布与剪辑台")); return; }
  creating.value = true;
  const signal = pageLifetime.signal;
  try {
    const mode = target === "edit" ? "edit" : "canvas";
    const name = target === "example" ? productPromoCase.name : title || translate("产品动效宣传片");
    const { directory } = await http<{ directory: string }>({ method: "POST", url: "/api/workspaces/create", data: { name }, signal });
    const project = await workspaceStore.createProject(mode, signal, directory);
    if (target === "example") {
      await requestProductPromo(project.directory, "save", signal);
    } else {
      const files = useWorkspaceFiles(project.directory);
      let operationPath = "";
      if (recording) {
        await files.mkdir("assets");
        const id = uid("asset");
        operationPath = `assets/${id}.${recording.name.split(".").at(-1)?.toLowerCase()}`;
        await files.write(operationPath, recording, true, signal);
        if (mode === "edit") {
          const timeline = await files.readJson<TimelineProject>(timelineProjectFile, signal);
          timeline.assets.push({ id, path: operationPath, name: recording.name, kind: "video", mimeType: recording.type || "application/octet-stream", size: recording.size });
          await files.writeJson(timelineProjectFile, timeline);
        }
      }
      await requestProductPromo(project.directory, "save", signal, { ...emptyProductPromoInput, title, subtitle: sellingPoint, operationPath });
      const text = [
        translate("我想从 Product Promo 案例制作软件产品宣传片。"),
        title ? `${translate("产品名")}：${title}` : translate("产品名待补。"),
        sellingPoint ? `${translate("核心卖点")}：${sellingPoint}` : translate("核心卖点待补，请先帮我提炼一句卖点。"),
        operationPath ? `${translate("操作录屏")}：${operationPath}` : translate("操作录屏待补，请保留素材位。"),
        mode === "edit" ? translate("请先帮我规划录屏选段，不要直接改时间线。") : translate("请先帮我规划片头预览。"),
      ].join("\n");
      workspaceStore.pendingAgentDraft = { directory: project.directory, mode, text };
    }
    await saveSettings();
    if (!signal.aborted) await router.push({ path: "/workspace", query: mode === "edit" ? { panel: "timeline" } : { panel: "canvas", productPromo: "1" } });
  } catch (error) {
    if (!signal.aborted) ElMessage.error(error instanceof Error ? error.message : translate("无法新建项目，请重试"));
  } finally {
    creating.value = false;
  }
}

type WorkspaceDestination = "canvas" | "timeline" | "agent" | "template";

// tfnqo51e：首个提示词就是这条片子的主题，直接拿它当项目名，避免列表里堆一串「未命名画布」。
function projectNameFromText(text: string) {
  const line = text.split("\n").map(item => item.trim()).find(Boolean) ?? "";
  const cleaned = line
    .replace(/^(帮我|请|我想|想要|用)+/g, "")
    .replace(/[，。、,.!?！？:：;；\s]+$/g, "")
    .trim();
  const characters = Array.from(cleaned);
  if (!characters.length) return "";
  return characters.length > 14 ? `${characters.slice(0, 14).join("")}…` : characters.join("");
}

// 首屏提示词：用户点了发送即视为已提交，进工作区后直接由 Agent 开始执行，不用再点一次。
function startPrompt({ text, files, destination, model }: { text: string; files: File[]; destination: "canvas" | "timeline"; model: string }) {
  return createWorkspaceProject(destination === "timeline" ? "edit" : "canvas", "agent", async () => text, files, true, model, projectNameFromText(text));
}

async function createWorkspaceProject(mode: ProjectMode, destination?: WorkspaceDestination, prepareDraft?: (directory: string, signal: AbortSignal) => Promise<string>, draftFiles?: File[], autoSend = false, model?: string, name?: string) {
  if (creating.value || opening.value) return;
  // ACT: 不再让用户先起名——默认「未命名」，进工作区后由 Agent 总结或用户在顶栏改名。
  creating.value = true;
  // ACT: 项目一旦在后端建好，后续步骤（保存设置、跳转路由）失败也不能让「新建项目」弹窗留在屏幕上，
  // 否则用户会看到一个已经建好项目却关不掉的弹窗；失败只提示，不再回滚成功状态。
  let created = false;
  try {
    const signal = pageLifetime.signal;
    const project = await workspaceStore.createProject(mode, signal);
    created = true;
    if (name?.trim()) workspaceStore.renameProject(project.directory, name);
    const draftText = prepareDraft ? await prepareDraft(project.directory, signal) : undefined;
    signal.throwIfAborted();
    await nextTick();
    await saveSettings();
    if (draftText && !pageLifetime.signal.aborted && workspaceStore.project?.directory === project.directory) {
      if (autoSend) {
        // ACT: 首屏附件以本地 File 交给输入框再上传，路径留空与会话内选取附件一致。
        const attachments = draftFiles?.length
          ? draftFiles.map(file => ({ name: file.name, path: "", mimeType: file.type.split(";")[0]!.trim().toLowerCase(), file }))
          : undefined;
        workspaceStore.pendingAgentMessage = {
          directory: project.directory, prompt: draftText, ...(attachments ? { attachments } : {}),
          model: model || getDefaultModelKey("text", modelChoices.value), reasoningEffort: "",
        };
      } else {
        workspaceStore.pendingAgentDraft = { directory: project.directory, mode, text: draftText, ...(draftFiles?.length ? { images: draftFiles } : {}) };
      }
    }
    await enterWorkspace(destination ?? (mode === "edit" ? "timeline" : "canvas"));
    return true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("无法新建项目，请重试"));
    return created ? true : undefined;
  } finally {
    creating.value = false;
  }
}

const workspaceDestination = ref<WorkspaceDestination>("template");
const destinationLabels: Record<WorkspaceDestination, string> = { canvas: "画布", timeline: "剪辑", agent: "Agent", template: "整集模板" };
const sidebarProjects = computed(() => [...workspaceStore.projectList].sort((left, right) => right.lastOpenedAt - left.lastOpenedAt).slice(0, 6));

// ACT: 画布/剪辑/Agent 等优先直接进入——已打开的项目、或最近一个项目都不再追问目录；一个项目都没有时才让用户选文件夹。
async function enterDestination(destination: WorkspaceDestination) {
  if (creating.value || opening.value) return;
  workspaceDestination.value = destination;
  const current = workspaceStore.project;
  if (current) return openProject(current, destination);
  const recent = sidebarProjects.value[0];
  if (recent) return openProject(recent, destination);
  filmProjectDirectory.value = "";
  filmProjectVisible.value = true;
}

function startWorkspace(directory?: string) {
  filmProjectVisible.value = false;
  const project = workspaceStore.projectList.find(item => item.directory === directory);
  if (project) return openProject(project, workspaceDestination.value);
  if (!directory) return createWorkspaceProject(workspaceDestination.value === "timeline" || marketTemplate ? "edit" : "canvas", workspaceDestination.value);
}
const relocationPicker = ref<InstanceType<typeof workspacePicker>>();
const workspaceStore = useWorkspaceStore();
onMounted(() => { void loadAdvertisements(); });
watch([() => route.query.section, () => route.name], ([section, name]) => {
  // ACT: 案例详情与流水线详情都属于应用市场内容区，保持在同一分区内导航。
  if (name === "marketCase" || name === "pipelineDetail") return showSection("skills");
  if (route.path !== "/home") return;
  showSection(section === "assets" && currentUser.value?.role !== "user" ? "assets" : "skills");
}, { immediate: true });

onUnmounted(() => {
  pageLifetime.abort();
});
watch([creating, opening], () => {
  workspaceStore.projectLoading = false;
}, { flush: "sync" });
// 在设置里切换为子账号后素材库入口会隐藏，停留在素材库会让右侧空白。
watch(() => currentUser.value?.role, role => {
  if (role === "user" && activeSection.value === "assets") showSection("skills");
});

async function loadAdvertisements() {
  // ACT: 默认读取后台配置；开发环境显式指定预览模式时才使用临时预览。
  const preview = router.currentRoute.value.query.advertisementPreview;
  if (import.meta.env.DEV && typeof preview === "string" && ["text", "image", "web", "carousel", "stack"].includes(preview)) {
    const now = Date.now();
    const previewSlides: { title: string; subtitle: string; color: string; actionType: HomeAdvertisement["actionType"]; actionTarget: string }[] = [
      { title: "从整集模板开始", subtitle: "4 套结构 + 11 条流水线，换个文案就能成片", color: "#273442", actionType: preview === "web" ? "web" : "path", actionTarget: preview === "web" ? "https://github.com/knight123xxy/Lumo" : "/home?section=skills" },
      { title: "搭建你的工作流", subtitle: "前往插件市场，发现更多创作工具", color: "#2c303b", actionType: "settings", actionTarget: "pluginMarket" },
      { title: "一起创造更多", subtitle: "在 GitHub 了解 Lumo 的新进展", color: "#243734", actionType: "web", actionTarget: "https://github.com/knight123xxy/Lumo" },
    ];
    const sidebar = previewSlides.map((slide, index): HomeAdvertisement => ({
      title: slide.title,
      content: "",
      imageUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
      <svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
        <defs><linearGradient id="background" x2="1" y2="1"><stop stop-color="${slide.color}"/><stop offset="1" stop-color="#13202f"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#background)"/>
        <circle cx="562" cy="60" r="150" fill="var(--color-state-info)" opacity=".15"/>
        <path d="M330 235H400V160H485" fill="none" stroke="#6db5ff" stroke-width="4"/>
        <rect x="280" y="205" width="100" height="64" rx="12" fill="#337ecc"/>
        <rect x="450" y="125" width="110" height="70" rx="12" fill="var(--color-state-info)"/>
        <circle cx="330" cy="237" r="12" fill="#fff" opacity=".85"/>
        <path d="m495 146 25 14-25 14z" fill="#fff"/>
        <g fill="#fff" font-family="Arial, Microsoft YaHei, sans-serif">
          <text x="40" y="58" font-size="17" letter-spacing="3" opacity=".7">LUMO · PREVIEW</text>
          <text x="40" y="136" font-size="38" font-weight="bold">${slide.title}</text>
          <text x="40" y="177" font-size="19" opacity=".7">${slide.subtitle}</text>
          <text x="40" y="303" font-size="16" opacity=".6">侧栏轮播预览 · ${index + 1} / 3</text>
        </g>
      </svg>`)}`,
      buttonText: "",
      actionType: slide.actionType,
      actionTarget: slide.actionTarget,
      endsAt: null,
      updatedAt: now,
    }));
    const bannerImage = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
      <svg xmlns="http://www.w3.org/2000/svg" width="1000" height="40" viewBox="0 0 1000 40">
        <rect width="1000" height="40" rx="4" fill="#23262b"/>
        <g fill="#d8dce3" font-family="Arial, Microsoft YaHei, sans-serif">
          <text x="12" y="25" font-size="14" font-weight="500">创作灵感，从这里开始</text>
          <text x="178" y="25" font-size="12" opacity=".65">探索更多工具，开始你的下一个作品</text>
        </g>
      </svg>`)}`;
    const banner: HomeAdvertisement = {
      title: "创作灵感，从这里开始",
      content: "用 **整集模板** 开始你的下一个作品。\n[整集模板](/home?section=skills) · [插件市场](settings:pluginMarket) · [项目主页](https://github.com/knight123xxy/Lumo)",
      imageUrl: preview === "image" ? bannerImage : "",
      buttonText: "发现工具",
      actionType: "settings",
      actionTarget: "pluginMarket",
      endsAt: now + 2 * 86400000 + 3 * 3600000,
      updatedAt: now,
      appearance: { mode: preview === "image" ? "image" : "text", backgroundColor: "", backgroundEndColor: "", textColor: "", buttonColor: "", buttonTextColor: "" },
    };
    const banners = preview === "carousel" || preview === "stack"
      ? previewSlides.map((slide, index): HomeAdvertisement => ({ ...banner, title: slide.title, content: index === 0 ? banner.content : slide.subtitle, buttonText: "立即查看", actionType: slide.actionType, actionTarget: slide.actionTarget }))
      : [banner];
    advertisements.value = {
      banner: banners[0] ?? null,
      banners,
      bannerMode: preview === "stack" ? "stack" : "carousel",
      bannerInterval: 5,
      sidebar,
    };
    return;
  }
  try {
    const result = await http<HomeAdvertisements>({ method: "GET", url: "/api/channel/community/getAdvertisements", signal: pageLifetime.signal });
    if (!pageLifetime.signal.aborted) advertisements.value = result;
  } catch (error) {
    if (!pageLifetime.signal.aborted) console.warn("加载首页广告失败", error);
  }
}

async function activateAdvertisement(advertisement: HomeAdvertisement) {
  if (advertisement.actionType === "settings") {
    if (!openSettingsPanel?.(advertisement.actionTarget)) ElMessage.warning("当前设备不支持该设置项");
    return;
  }
  if (advertisement.actionType !== "path") return;
  const target = advertisement.actionTarget;
  if (!target.startsWith("/") || target.startsWith("//") || /[\\\u0000-\u0020]/.test(target)) return;
  const resolved = router.resolve(target);
  if (!resolved.matched.length) {
    ElMessage.warning("当前版本不支持该页面");
    return;
  }
  if (resolved.matched.some(route => ["/workspace", "/canvas"].includes(route.path)) && !workspaceStore.project?.directory) {
    ElMessage.info("请先打开一个项目");
    return;
  }
  try {
    await router.push(target);
    if (resolved.matched.some(route => route.path === "/home")) {
      const section = typeof resolved.query.section === "string" ? resolved.query.section : resolved.hash.slice(1);
      showSection(homeSectionIds.includes(section) ? section : "skills");
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "无法打开页面");
  }
}

function showSection(section: string) {
  activeSection.value = section;
  pageScroll.value?.setScrollTop(0);
}

async function enterWorkspace(destination?: WorkspaceDestination, sessionMode?: ProjectMode) {
  // ACT: 直接切换路由，由工作区自行渲染骨架，不再用全屏加载页挡住房型结构。
  if (pageLifetime.signal.aborted) return;
  const directory = workspaceStore.project?.directory;
  await router.push({
    path: "/workspace",
    query: destination === "template" ? marketTemplate ? { panel: "timeline", template: marketTemplate.item.id, theme: marketTemplate.theme } : { panel: "canvas", agent: "1" }
      : destination === "agent" ? { panel: (sessionMode ?? workspaceStore.project?.mode) === "edit" ? "timeline" : "canvas", agent: "1" }
      : destination ? { panel: destination } : {},
  });
  if (destination === "template" && directory && router.currentRoute.value.path === "/workspace" && workspaceStore.project?.directory === directory) {
    const pending = workspaceStore.pendingAgentDraft;
    if (marketTemplate) { marketTemplate = undefined; return; }
    const text = translate("我想用整集模板做一条视频。请先帮我确认主题、文案和已有素材，再推荐合适的结构。");
    workspaceStore.pendingAgentDraft = pending?.directory === directory && pending.mode === "canvas"
      ? { ...pending, text: `${pending.text}\n\n${text}` }
      : { directory, mode: "canvas", text };
  }
}

async function openProject(project: Project, destination?: WorkspaceDestination, sessionMode?: ProjectMode) {
  if (creating.value || opening.value) return;
  opening.value = true;
  try {
    const directory = project.directory;
    try { await workspaceStore.openProject(directory, project.directory, pageLifetime.signal, project.mode); }
    catch (err) {
      if (!axios.isAxiosError(err) || err.response?.status !== 404) throw err;
      const reselect = await ElMessageBox.confirm(`项目“${project.name}”的文件夹不存在，是否重新选择文件夹？`, "工作目录不存在", {
        confirmButtonText: "重新选择", cancelButtonText: "取消", type: "warning",
      }).then(() => true, () => false);
      if (!reselect) return;
      const directory = await relocationPicker.value?.chooseDirectory();
      if (!directory) return;
      await workspaceStore.openProject(directory, project.directory, pageLifetime.signal, project.mode);
    }
    const opened = workspaceStore.project;
    await enterWorkspace(destination ?? ((sessionMode ?? opened?.mode) === "edit" ? "timeline" : "canvas"));
    if (router.currentRoute.value.path === "/workspace") return opened ?? undefined;
  } catch (err) {
    ElMessage.error(axios.isAxiosError<{ message?: string }>(err)
      ? err.response?.data.message || "无法打开项目，请重试"
      : err instanceof Error ? err.message : "无法打开项目，请重试");
  } finally { opening.value = false; }
}

defineExpose({
  navigationBusy: computed(() => creating.value || opening.value),
  createSidebarProject: createWorkspaceProject,
  openSidebarProject: (project: Project, mode?: ProjectMode) => openProject(project, undefined, mode),
});

async function startPipeline(request: { name: string; summary: string; category: string; topic: string }) {
  if (creating.value || opening.value) return;
  creating.value = true;
  try {
    const directory = await relocationPicker.value?.chooseDirectory();
    if (!directory || pageLifetime.signal.aborted) return;
    const project = await workspaceStore.createProject("canvas", pageLifetime.signal, directory);
    const named = projectNameFromText(request.topic) || request.name;
    if (named) workspaceStore.renameProject(project.directory, named);
    workspaceStore.pendingAgentMessage = {
      directory: project.directory,
      prompt: `按「${request.name}」流水线制作。\n类别：${request.category}\n定位：${request.summary}\n主题与要求：${request.topic}\n请先给出阶段计划与分镜方案，确认后再开始生成。`,
      model: getDefaultModelKey("text", modelChoices.value),
      reasoningEffort: "",
    };
    await enterWorkspace("agent");
  } catch (error) {
    if (!pageLifetime.signal.aborted) ElMessage.error(axios.isAxiosError<{ message?: string }>(error)
      ? error.response?.data.message || "无法打开或创建项目，请重试"
      : error instanceof Error ? error.message : "无法打开或创建项目，请重试");
  } finally {
    creating.value = false;
  }
}
</script>

<style lang="scss" scoped>
.previsComposer { display: grid; gap: 10px; }
.previsComposer .el-button { justify-self: end; }

.home {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  height: 100%;
  overflow: hidden;
  color: var(--el-text-color-primary);
  background: color-mix(in srgb, var(--el-bg-color) 96%, var(--el-text-color-primary));

  .topPromotion { grid-column: 1; grid-row: 1; z-index: 1; }

  .pageBackground {
    position: absolute;
    opacity: 0.22;
    inset: 0;
    width: 100%;
  }

  .projectChatHeader { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-weight: 600; }
  .projectChatButton { display: inline-flex; align-items: center; gap: 6px; margin: 0 6px 6px 0; padding: 5px 8px; color: inherit; background: var(--el-fill-color-light); border: 0; border-radius: var(--ui-radius); cursor: pointer; }
  .projectChatEmpty { margin: 0; color: var(--el-text-color-secondary); }

  .pageScroll {
    grid-column: 1;
    grid-row: 2;
    position: relative;
    flex: 1;
    min-width: 0;
    height: 100%;

    :deep(.el-scrollbar__view) { min-height: 100%; }

    .pageBody {
      position: relative;
      min-height: 100%;

      .pageContent {
        padding: 24px clamp(20px, 4vw, 56px) 56px;
      }
    }
  }

  .assetsPanel {
    position: relative;
    grid-column: 1;
    grid-row: 2;
    padding: 24px clamp(20px, 4vw, 56px);
  }

  @media (max-width: 560px) {
    .pageScroll .pageBody .pageContent { padding: 24px 16px 40px; }
    .assetsPanel { padding: 16px; }
  }
}

</style>
