<template>
  <nodeSkeleton
    v-bind="nodeProps"
    v-model:bottomVisible="node.selected"
    :topVisible="node.selected"
    topWidth="max-content"
    :downloadUrl="previewUrl"
    :downloadName="filmPath?.split('/').at(-1)"
    :bottomWidth="760"
    :style="{ width: filmPath ? '760px' : undefined }">
    <div v-loading="busy" class="explainerContent nopan" :aria-busy="busy">
      <video v-if="previewUrl" class="nodeVideo" :src="previewUrl" controls playsinline />
      <div v-else class="nodeEmpty" role="img" :aria-label="'暂无成片'">
        <icon-microscope :size="44" stroke="1.25" aria-hidden="true" />
        <p>{{ project?.plan ? (project.stages.sample === 'confirmed' ? '方案已确认，可以制作整片' : '先确认方案，再制作样片') : '填写题目和时长，开始一个知识讲解' }}</p>
      </div>
    </div>

    <template #bottom>
      <el-card class="explainerCard" shadow="never" :bodyStyle="{ padding: '12px 14px' }">
        <div class="section">
          <span class="sectionTitle">{{ '题目' }}</span>
          <span class="sectionValue">{{ project?.plan?.title || '未填写' }}</span>
          <span v-if="project" class="badge">{{ ratioText }}</span>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '时长' }}</span>
          <el-input-number v-model="durationSeconds" :min="15" :max="180" :step="5" :disabled="busy" size="small" />
          <el-button size="small" type="primary" :loading="saving" :disabled="busy" @click="savePlan">{{ '保存方案' }}</el-button>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '风格' }}</span>
          <el-select v-model="styleId" size="small" :disabled="busy || !styles.length" :placeholder="'选择风格参考'">
            <el-option v-for="item in styles" :key="item.id" :label="item.name" :value="item.id" />
          </el-select>
          <el-button size="small" :loading="drafting" :disabled="busy || !project?.script?.length" @click="draftShots">{{ '生成分镜' }}</el-button>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '方案' }}</span>
          <span class="sectionValue">{{ project?.confirmedProposal === project?.proposalRevision ? '已确认' : '待确认' }}</span>
          <el-button size="small" type="primary" :disabled="busy || !project?.shots?.length || confirmed" @click="confirmProposal">{{ '确认方案' }}</el-button>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '样片' }}</span>
          <span class="sectionValue">{{ sampleText }}</span>
          <el-button size="small" :loading="sampling" :disabled="busy || !readyShots.length" @click="makeSample">{{ '生成样片' }}</el-button>
          <el-button size="small" :disabled="busy || !project?.sample?.output || project?.stages?.sample === 'confirmed'" @click="confirmSample">{{ '确认样片' }}</el-button>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '制作' }}</span>
          <span class="sectionValue">{{ progressText }}</span>
          <el-button size="small" :loading="rendering" :disabled="busy || project?.stages?.sample !== 'confirmed'" @click="resumeShots">{{ '制作其余镜头' }}</el-button>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '成片' }}</span>
          <span class="sectionValue">{{ filmText }}</span>
          <el-button size="small" type="primary" :loading="exporting" :disabled="busy || project?.stages?.sample !== 'confirmed' || !project?.sample?.output" @click="exportFilm">{{ '导出整片' }}</el-button>
        </div>
        <p v-if="error" class="errorText" role="alert">{{ error }}</p>
      </el-card>
    </template>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { ElButton, ElCard, ElInputNumber, ElMessage, ElOption, ElSelect } from "element-plus";
import { IconMicroscope } from "@tabler/icons-vue";
import { nodeSkeleton, useNode, type NodeHandle } from "@lumo/nodes-scaffold/runtime";

defineOptions({
  inheritAttrs: false,
  icon: IconMicroscope,
  handles: [
    { id: "script", type: "target", dataType: "STRING", label: "脚本（可选）" },
    { id: "video", type: "source", dataType: "VIDEO", label: "知识讲解成片" },
  ] satisfies NodeHandle[],
});

const { node, nodeProps, outputs, files } = useNode({
  label: "知识讲解",
  outputs: { video: { dataType: "VIDEO", value: { url: "", mimeType: "video/mp4" } } },
});

type Stage = "empty" | "draft" | "confirmed" | "failed";
type Render = { shotId: string; status: string; output?: string; attempt: number; error?: string };
type Project = {
  proposalRevision: string;
  confirmedProposal?: string;
  plan?: { title: string; angle: string; audience: string; durationMs: number; ratio: "16:9" | "9:16" };
  script: { id: string }[];
  shots: { id: string; startMs: number; endMs: number }[];
  renders: Render[];
  activeRenders?: Render[];
  stages: Record<"sample" | "film", Stage>;
  sample: { shotIds: string[]; output?: string; confirmedAt?: string };
  export: { output?: string; exportedAt?: string; renderPlan?: { versionId: string } };
};
type StylePreset = { id: string; name: string };

const project = shallowRef<Project>();
const styles = shallowRef<StylePreset[]>([]);
const styleId = ref("");
const durationSeconds = ref(25);
const title = ref("");
const saving = ref(false);
const drafting = ref(false);
const sampling = ref(false);
const rendering = ref(false);
const exporting = ref(false);
const error = ref("");
const workspaceDirectory = ref("");

const busy = computed(() => saving.value || drafting.value || sampling.value || rendering.value || exporting.value);
const confirmed = computed(() => !!project.value?.confirmedProposal && project.value.confirmedProposal === project.value.proposalRevision);
const readyShots = computed(() => project.value?.shots.filter(shot => project.value!.renders.some(render => render.shotId === shot.id && render.status === "ready")) .map(shot => shot.id) ?? []);
const filmPath = ref<string>();
const ratioText = computed(() => project.value?.plan?.ratio === "9:16" ? "竖屏 9:16" : "横屏 16:9");
const sampleText = computed(() => {
  const sample = project.value?.sample;
  if (!sample?.output) return "未生成";
  return sample.confirmedAt ? "已确认" : "待确认";
});
const progressText = computed(() => {
  const total = project.value?.shots.length ?? 0;
  if (!total) return "无镜头";
  const active = project.value?.activeRenders?.length ?? 0;
  const done = project.value?.renders.filter(render => render.status === "ready").length ?? 0;
  return active ? `制作中 ${done}/${total}` : `已完成 ${done}/${total}`;
});
const filmText = computed(() => project.value?.export?.output ? "已导出" : "未导出");

const previewUrl = files.useFileUrl(
  computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined),
  () => { ElMessage.error("知识讲解成片读取失败"); },
);

// 节点运行在宿主页面里，直接调宿主接口；响应是 { code, data, message } 包装。
async function request<T>(path: string, data: unknown): Promise<T> {
  const response = await fetch(`/api/filmWorkflow/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lumo-workspace": "1" },
    body: JSON.stringify({ directory: workspaceDirectory.value, ...(data as object) }),
  });
  const payload = await response.json() as { code: number; data?: T; message?: string };
  if (!response.ok || typeof payload?.code !== "number") throw new Error(payload?.message || `请求失败（${response.status}）`);
  if (payload.code !== 200 || payload.data === undefined) throw new Error(payload.message || "请求失败");
  return payload.data;
}

async function run<T>(label: string, task: () => Promise<T>, done?: (value: T) => void) {
  error.value = label;
  try {
    const value = await task();
    done?.(value);
    error.value = "";
    return value;
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : "操作失败";
    return undefined;
  }
}

function applyProject(value: Project) {
  project.value = value;
  durationSeconds.value = Math.round((value.plan?.durationMs ?? 25000) / 1000);
  title.value = value.plan?.title ?? "";
  if (value.export?.output) filmPath.value = value.export.output;
  (node.data as typeof node.data & { filmVersionId?: string }).filmVersionId = value.export?.renderPlan?.versionId;
  outputs.value.video = value.export?.output
    ? { dataType: "VIDEO", value: { url: value.export.output, mimeType: "video/mp4" } }
    : { dataType: "VIDEO", value: { url: "", mimeType: "video/mp4" } };
}

async function refresh() {
  if (!workspaceDirectory.value) return;
  await run("读取工程", async () => applyProject(await request<Project>("get", {})));
}

async function savePlan() {
  saving.value = true;
  await run("保存方案", async () => {
    const current = project.value;
    const plan = {
      title: title.value.trim() || current?.plan?.title || "未命名讲解",
      angle: current?.plan?.angle ?? "用一组可核验的数据讲清一个具体问题",
      audience: current?.plan?.audience ?? "好奇的普通人",
      durationMs: durationSeconds.value * 1000,
      ratio: current?.plan?.ratio ?? "16:9",
    };
    applyProject(await request<Project>("save", { plan, stages: { facts: "draft" } }));
  });
  saving.value = false;
}

async function draftShots() {
  if (!styleId.value) return ElMessage.warning("请先选择风格参考");
  drafting.value = true;
  await run("生成分镜", async () => {
    const draft = await request<{ style: unknown; shots: unknown[] }>("draftShots", { styleId: styleId.value });
    applyProject(await request<Project>("save", { style: draft.style, shots: draft.shots, stages: { shots: "draft" } }));
  });
  drafting.value = false;
}

async function confirmProposal() {
  await run("确认方案", async () => {
    applyProject(await request<Project>("confirmProposal", { proposalRevision: project.value?.proposalRevision }));
  });
}

async function makeSample() {
  sampling.value = true;
  await run("生成样片", async () => {
    await request("sample", { shotIds: readyShots.value.slice(0, 6) });
    await refresh();
  });
  sampling.value = false;
}

async function confirmSample() {
  await run("确认样片", async () => {
    applyProject(await request<Project>("confirmSample", { output: project.value?.sample.output }));
  });
}

async function resumeShots() {
  rendering.value = true;
  await run("制作其余镜头", async () => {
    await request("resumeShots", { output: project.value?.sample.output });
    await refresh();
  });
  rendering.value = false;
}

async function exportFilm() {
  exporting.value = true;
  await run("导出整片", async () => {
    await request("export", { output: project.value?.sample.output });
    await refresh();
  });
  exporting.value = false;
}

function loadStyleReference() {
  void run("读取风格参考", async () => {
    const result = await request<{ styles: StylePreset[] }>("styles", {});
    styles.value = result.styles;
    styleId.value ||= result.styles[0]?.id ?? "";
  });
}

// 工作目录由工作区文件实例返回；拿到后再读工程。
void (async () => {
  try {
    workspaceDirectory.value = (await files.getWorkspaceFiles().list("")).directory;
  } catch {
    workspaceDirectory.value = "";
    return;
  }
  loadStyleReference();
  await refresh();
})();

watch(() => node.selected, selected => { if (selected) void refresh(); });

let poller: ReturnType<typeof setInterval> | undefined;
watch(rendering, active => {
  clearInterval(poller);
  if (!active) return;
  // ACT: 制作期间按固定间隔读工程，接口只返回当前方案的状态，不触发额外渲染。
  poller = setInterval(() => { void refresh(); }, 2000);
});
onBeforeUnmount(() => clearInterval(poller));
</script>

<style scoped lang="scss">
.explainerContent {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 220px;

  .nodeVideo { width: 100%; max-height: 320px; background: #000; border-radius: var(--ui-radius); }
  .nodeEmpty {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    justify-content: center;
    color: var(--el-text-color-placeholder);

    p { margin: 0; font-size: 12px; }
  }
}

.explainerCard {
  .section {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    padding: 4px 0;
  }

  .sectionTitle { min-width: 44px; font-size: 12px; color: var(--el-text-color-secondary); }
  .sectionValue { flex: 1; font-size: 12px; overflow-wrap: anywhere; }
  .badge { padding: 0 6px; font-size: 11px; color: var(--el-color-primary); border: 1px solid currentColor; border-radius: 8px; }
  .errorText { margin: 6px 0 0; font-size: 12px; color: var(--el-color-danger); overflow-wrap: anywhere; }
}
</style>