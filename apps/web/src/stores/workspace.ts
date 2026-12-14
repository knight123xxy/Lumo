import { defineStore } from "pinia";
import { ref } from "vue";
import axios from "axios";
import { translate } from "@lumo/i18n/vue";
import http from "@/lib/http";
import { createEmptyProject, timelineProjectFile } from "@/pages/workspace/panels/timeline/timelineModel";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import type { AgentAttachment } from "@/components/agent/types";

export type ProjectMode = "canvas" | "edit";
export type ProjectCategory = "drama" | "aiCreation" | "videoEditing";

export type Project = {
  directory: string;
  name: string;
  lastOpenedAt: number;
  mode?: ProjectMode;
  category?: ProjectCategory;
  status?: "draft" | "generating" | "editing" | "exported";
};

export const useWorkspaceStore = defineStore("workspace", () => {
  const project = ref<Project | null>(null);
  const projectList = ref<Project[]>([]);
  const projectLoading = ref(false);
  const projectLoadingDrawn = ref(false);
  const projectLoadingVisible = ref(false);
  const pendingAgentMessage = ref<{ directory: string; prompt: string; attachments?: AgentAttachment[]; model: string; reasoningEffort: string } | null>(null);
  // task-96：风格库「使用风格」→ 预填提示词 + 选中风格 chip，但不自动发送。
  const pendingAgentStyle = ref<{ directory: string; prompt: string; style: { name: string; constraint: string } } | null>(null);
  const pendingAgentDraft = ref<{ directory: string; text: string; mode?: ProjectMode; images?: File[] } | null>(null);
  // 等工作区切到目标工具后，由 Agent 栏消费打开请求。
  const pendingAgentSession = ref<{ directory: string; file: string; mode: ProjectMode } | null>(null);
  const activeAgentSession = ref<{ directory: string; file: string } | null>(null);
  const sidebarSessionChange = ref<{ directory: string; file: string; removed: boolean; name?: string }>();
  const agentHistoryChange = ref<{ directory: string }>();
  // 白模预演打开过的场景文件夹，与普通项目列表分开；最近打开的排在最前。
  const sceneList = ref<Project[]>([]);

  // directory 须为服务端规范化后的目录，避免同一文件夹不同写法重复入列。
  function addScene(directory: string) {
    const existing = sceneList.value.find(item => item.directory === directory);
    const name = existing?.name || directory.split(/[\\/]/).filter(Boolean).at(-1) || directory;
    sceneList.value = [{ directory, name, lastOpenedAt: Date.now() }, ...sceneList.value.filter(item => item.directory !== directory)];
  }

  function renameScene(path: string, name: string) {
    const target = sceneList.value.find(item => item.directory === path);
    if (target && name.trim()) target.name = name.trim();
  }

  // 只从列表移除，不删除场景文件夹。
  function removeScene(path: string) {
    sceneList.value = sceneList.value.filter(item => item.directory !== path);
  }

  async function addProject(path: string, name?: string, signal?: AbortSignal, previousDirectory = path, metadata?: Pick<Project, "mode" | "category">) {
    const { data } = await axios.get<{ code: number; data?: { directory: string }; message?: string }>("/api/workspaces/check", {
      params: { directory: path }, headers: { "x-lumo-workspace": "1" }, signal,
    });
    signal?.throwIfAborted();
    if (data.code !== 200 || !data.data?.directory) throw new Error(data.message || "工作目录校验失败");
    const checkedDirectory = data.data.directory;
    const existing = projectList.value.find(project => project.directory === previousDirectory)
      ?? projectList.value.find(project => project.directory === checkedDirectory);
    const mode = existing?.mode ?? metadata?.mode;
    const added: Project = {
      ...existing,
      directory: checkedDirectory,
      name: name?.trim() || existing?.name || checkedDirectory.split(/[\\/]/).filter(Boolean).at(-1) || checkedDirectory,
      lastOpenedAt: Date.now(),
      mode,
      category: existing?.category ?? metadata?.category ?? (mode === "edit" ? "videoEditing" : mode === "canvas" ? "aiCreation" : undefined),
    };
    projectList.value = existing
      ? projectList.value.flatMap(item => item === existing ? [added] : item.directory === checkedDirectory ? [] : [item])
      : [added, ...projectList.value];
    return added;
  }

  async function openProject(path: string, previousDirectory = path, signal?: AbortSignal, mode?: ProjectMode) {
    const savedMode = mode ?? projectList.value.find(item => item.directory === previousDirectory)?.mode;
    const projectMode = savedMode ?? ((await useWorkspaceFiles(path).list("", signal)).entries.some(entry => entry.type === "file" && entry.name === timelineProjectFile) ? "edit" : "canvas");
    const opened = await addProject(path, undefined, signal, previousDirectory, { mode: projectMode });
    if (project.value?.directory !== opened.directory) {
      pendingAgentMessage.value = null;
      pendingAgentStyle.value = null;
      pendingAgentDraft.value = null;
      pendingAgentSession.value = null;
    }
    project.value = opened;
    return opened;
  }

  async function createProject(mode: ProjectMode, signal: AbortSignal, directory?: string) {
    if (!directory) {
      // tfnqo51e：列表里不再出现一串「未命名画布」，默认带上创建时间，先可区分再等 Agent 按内容改名。
      const now = new Date();
      const pad = (value: number) => String(value).padStart(2, "0");
      const stamp = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
      const name = `${translate(mode === "edit" ? "新剪辑" : "新画布")} ${stamp}`;
      ({ directory } = await http<{ directory: string }>({ method: "POST", url: "/api/workspaces/create", data: { name }, signal }));
    }
    signal.throwIfAborted();
    const { directory: canonical, empty } = await useWorkspaceFiles(directory).list("", signal);
    signal.throwIfAborted();
    if (!empty) throw new Error(translate("该文件夹不为空，请重新选择空文件夹；已有项目请从项目列表打开。"));
    const files = useWorkspaceFiles(canonical);
    if (mode === "edit") await files.writeJson(timelineProjectFile, createEmptyProject(), true);
    else await files.writeJson("画布1.json", { lumoCanvas: true, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, true);
    return openProject(canonical, canonical, signal, mode);
  }

  function renameProject(path: string, name: string) {
    const target = projectList.value.find(item => item.directory === path);
    if (!target || !name.trim()) return;
    target.name = name.trim();
    if (project.value?.directory === path) project.value = target;
  }

  function updateProjectMetadata(directory: string, metadata: Pick<Project, "category" | "status">) {
    const entry = projectList.value.find(item => item.directory === directory);
    if (entry) Object.assign(entry, metadata);
    if (project.value?.directory === directory) Object.assign(project.value, metadata);
  }

  function removeProject(path: string) {
    projectList.value = projectList.value.filter(item => item.directory !== path);
    if (project.value?.directory === path) project.value = null;
  }

  return { project, projectList, sceneList, projectLoading, projectLoadingDrawn, projectLoadingVisible, pendingAgentMessage, pendingAgentStyle, pendingAgentDraft, pendingAgentSession, activeAgentSession, sidebarSessionChange, agentHistoryChange, addProject, addScene, renameScene, removeScene, openProject, createProject, renameProject, updateProjectMetadata, removeProject };
}, {
  persist: {
    key: "lumo.projectList",
    pick: ["project", "projectList", "sceneList"],
  },
});
