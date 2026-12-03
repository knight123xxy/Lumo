<template>
  <nodeSkeleton
    v-bind="nodeProps"
    v-model:bottomVisible="node.selected"
    :topVisible="node.selected"
    topWidth="max-content"
    :downloadUrl="previewUrl"
    :downloadName="filmPath?.split('/').at(-1)"
    :bottomWidth="760"
    :style="{ width: filmPath || reviewPath ? '760px' : undefined }">
    <div v-loading="busy" class="explainerContent nopan" :aria-busy="busy">
      <video v-if="displayUrl" :key="displayUrl" class="nodeVideo nodrag nopan nowheel" :src="displayUrl" controls playsinline @pointerdown.stop @mousedown.stop />
      <div v-else class="nodeEmpty" role="img" :aria-label="'暂无成片'">
        <icon-microscope :size="44" stroke="1.25" aria-hidden="true" />
        <p>{{ reviewPath ? '正在加载预览…' : selectedShot ? '确认方案后，点击「生成样片」制作这一镜' : project?.plan ? '选定方向后，审阅分镜并生成样片' : '在对话里说说想讲什么，以及希望观众看到什么' }}</p>
      </div>
    </div>

    <template #bottom>
      <el-card class="explainerCard" shadow="never" :bodyStyle="{ padding: '12px 14px' }">
        <div v-if="directions.length" class="directionGrid" aria-label="创作方向">
          <button v-for="direction in directions" :key="direction.styleId" type="button" class="directionCard nodrag" :aria-pressed="styleId === direction.styleId" :disabled="busy" @click="pickDirection(direction.styleId)">
            <span class="directionReference" :style="referenceStyle(direction.styleId)">
              <small>风格示意 · {{ presetFor(direction.styleId)?.preview.eyebrow }}</small>
              <strong>{{ presetFor(direction.styleId)?.preview.title }}</strong>
              <span>{{ presetFor(direction.styleId)?.preview.caption }}</span>
            </span>
            <strong>{{ direction.title }}</strong>
            <span>{{ direction.summary }}</span>
          </button>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '题目' }}</span>
          <span class="sectionValue">{{ project?.plan?.title || '未填写' }}</span>
          <span v-if="project" class="badge">{{ ratioText }}</span>
        </div>
        <details class="nodrag">
          <summary>方案设置</summary>
          <div class="section">
            <span class="sectionTitle">时长</span>
            <el-input-number v-model="durationSeconds" :min="15" :max="180" :step="5" :disabled="busy" size="small" />
            <el-button size="small" type="primary" :loading="saving" :disabled="busy || (!project?.plan && !directorTopic.trim())" @click="savePlan">保存时长</el-button>
          </div>
          <div class="section">
            <span class="sectionTitle">风格</span>
            <el-select v-model="styleId" size="small" :disabled="busy || !styles.length" placeholder="选择风格参考">
              <el-option v-for="item in styles" :key="item.id" :label="item.name" :value="item.id" />
            </el-select>
            <el-button size="small" :loading="drafting" :disabled="busy || !project?.script.length" @click="draftShots">生成分镜</el-button>
          </div>
        </details>
        <details class="contentDirector nodrag">
          <summary>内容导演</summary>
          <el-input v-model="directorTopic" aria-label="主题" placeholder="用一句话描述想讲的内容" :maxlength="2000" :disabled="busy" />
          <el-input v-model="directorRequirements" type="textarea" aria-label="硬性要求" placeholder="硬性要求，每行一条" :disabled="busy" />
          <el-select v-model="directorModelId" aria-label="内容导演模型" :disabled="busy">
            <el-option label="DeepSeek V4.1 Flash" value="deepseek-v4.1-flash" />
            <el-option label="DeepSeek V4.1 Flash 1017" value="deepseek-v4.1-flash-1017" />
          </el-select>
          <el-button size="small" :loading="directing" :disabled="busy || !directorTopic.trim()" @click="draftContent()">生成候选讲法</el-button>
          <template v-if="project?.brief">
            <p>受众{{ project.brief.audience.inferred ? '（推断）' : '' }} · {{ project.brief.audience.value }}</p>
            <p>目标{{ project.brief.goal.inferred ? '（推断）' : '' }} · {{ project.brief.goal.value }}</p>
          </template>
          <article v-for="direction in project?.contentPlan?.directions ?? []" :key="direction.id">
            <strong>{{ direction.title }}</strong>
            <p>{{ direction.summary }}</p>
            <ol><li v-for="(beat, index) in direction.beats" :key="index">{{ beat }}</li></ol>
            <el-button size="small" :disabled="busy || !project?.plan || !directorInputsMatch" @click="draftContent(direction.id)">用此讲法生成脚本</el-button>
          </article>
          <template v-if="project?.contentPlan?.selectedDirectionId && project.contentPlan.segments">
            <strong>{{ project.contentPlan.title }}</strong>
            <p>{{ project.contentPlan.hook }}</p>
            <article v-for="segment in project.contentPlan.segments" :key="segment.id">
              <strong>{{ segment.infoGoal }} · {{ segment.budgetChars }} 字</strong>
              <p v-for="line in directorLines(segment.lineIds)" :key="line.id">
                {{ line.narration }}
                <small v-if="line.factIds.length"> · 资料卡 {{ line.factIds.join('、') }}</small>
              </p>
            </article>
          </template>
          <template v-if="directorFallback">
            <p role="status">{{ directorFallback.message }}</p>
            <p v-if="directorFallback.validationError">{{ directorFallback.validationError }}</p>
            <pre v-if="directorFallback.raw">{{ directorFallback.raw }}</pre>
          </template>
        </details>
        <div class="section">
          <span class="sectionTitle">{{ '方案' }}</span>
          <span class="sectionValue">{{ confirmed ? '已确认' : '待确认' }}</span>
          <el-button size="small" type="primary" :disabled="busy || !project?.shots?.length || confirmed" @click="confirmProposal">{{ '确认方案' }}</el-button>
        </div>
        <details v-if="project?.script.length" class="scriptReview nodrag">
          <summary>查看口语脚本</summary>
          <p v-for="line in project.script" :key="line.id">{{ line.narration }}</p>
        </details>
        <div class="section">
          <span class="sectionTitle">{{ '样片' }}</span>
          <span class="sectionValue">{{ sampleText }}</span>
          <el-button size="small" :loading="sampling" :disabled="busy || !confirmed || !project?.shots.length" @click="makeSample">生成样片</el-button>
          <el-button v-if="project?.sample.output" size="small" @click="selectedShotId = ''; showSample = true">播放样片</el-button>
          <el-button size="small" :disabled="busy || !project?.sample?.output || project?.stages?.sample === 'confirmed'" @click="confirmSample">{{ '确认样片' }}</el-button>
        </div>
        <div v-if="reviewShots.length" class="shotReview" aria-label="样片镜头">
          <button v-for="shot in reviewShots" :key="shot.id" class="shotButton nodrag" type="button" :aria-pressed="selectedShotId === shot.id" @click="selectedShotId = shot.id; showSample = false">
            {{ shotLabel(shot) }} · {{ shotStatus(shot.id) }}
          </button>
          <template v-if="selectedShot">
            <el-button v-if="appendShotDraft" size="small" @click="editSelectedShot">用对话修改此镜头</el-button>
            <details>
              <summary>镜头细节</summary>
              <p>{{ selectedShot.visual }}</p>
              <p v-if="selectedShot.text">{{ selectedShot.text }}</p>
            </details>
          </template>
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
import { computed, inject, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { ElButton, ElCard, ElInput, ElInputNumber, ElMessage, ElOption, ElSelect } from "element-plus";
import { IconMicroscope } from "@tabler/icons-vue";
import { nodeSkeleton, nodeTools, useNode, z, type NodeHandle } from "@lumo/nodes-scaffold/runtime";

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
  renderPlan?: { video: { sceneId: string; sceneRevision: string }[] };
  plan?: { title: string; angle: string; audience: string; durationMs: number; ratio: "16:9" | "9:16" };
  brief?: { topic: string; userSpec: string[]; audience: { value: string; inferred: boolean }; goal: { value: string; inferred: boolean } };
  contentPlan?: {
    directions: { id: string; title: string; summary: string; beats: string[] }[];
    selectedDirectionId?: string;
    title?: string;
    hook?: string;
    segments?: { id: string; infoGoal: string; budgetChars: number; lineIds: string[] }[];
  };
  script: { id: string; narration: string; factIds: string[] }[];
  shots: { id: string; startMs: number; endMs: number; visual: string; text?: string; data: Record<string, string | number | boolean> }[];
  renders: Render[];
  activeRenders?: Render[];
  stages: Record<"sample" | "film", Stage>;
  sample: { shotIds: string[]; output?: string; confirmedAt?: string; renderPlan?: { versionId: string } };
  export: { output?: string; exportedAt?: string; renderPlan?: { versionId: string } };
};
type StylePreset = { id: string; name: string; colors: { value: string }[]; preview: { eyebrow: string; title: string; caption: string } };
const directionSchema = z.strictObject({ styleId: z.string().min(1), title: z.string().trim().min(1).max(120), summary: z.string().trim().min(1).max(500) });
const directionListSchema = z.array(directionSchema).min(1).max(3);
const nodeState = computed(() => node.data as typeof node.data & { explainerDirections?: unknown; filmVersionId?: string });
const directions = computed(() => {
  const saved = directionListSchema.safeParse(nodeState.value.explainerDirections);
  return saved.success ? saved.data.filter(direction => presetFor(direction.styleId)) : [];
});
const appendShotDraft = inject<(text: string) => void>("explainShotDraft");
const selectedShotId = ref("");
const showSample = ref(false);
const reviewShots = computed(() => project.value?.shots ?? []);
const selectedShot = computed(() => reviewShots.value.find(shot => shot.id === selectedShotId.value));

function shotLabel(shot: Project["shots"][number]) {
  return `镜头 ${reviewShots.value.indexOf(shot) + 1} · ${shot.startMs / 1000}–${shot.endMs / 1000} 秒`;
}

function editSelectedShot() {
  const shot = selectedShot.value;
  const current = project.value;
  if (!shot || !current) return;
  appendShotDraft?.(`修改知识讲解的${shotLabel(shot)}（镜头 ID ${shot.id}，方案版本 ${current.proposalRevision}，节点 ${node.id}）。我的修改要求：`);
}

function presetFor(id: string) { return styles.value.find(item => item.id === id); }
function referenceStyle(id: string) {
  const colors = presetFor(id)?.colors;
  return { backgroundColor: colors?.[0]?.value, color: colors?.[1]?.value, borderBottomColor: colors?.[2]?.value };
}

function pickDirection(id: string) {
  styleId.value = id;
  if (project.value?.script.length) void draftShots();
}

const project = shallowRef<Project>();
const scriptById = computed(() => new Map(project.value?.script.map(line => [line.id, line])));
function directorLines(ids: string[]) {
  return ids.flatMap(id => {
    const line = scriptById.value.get(id);
    return line ? [line] : [];
  });
}
const styles = shallowRef<StylePreset[]>([]);
const styleId = ref("");
const durationSeconds = ref(25);
const title = ref("");
const directorModelId = ref("deepseek-v4.1-flash");
const directorTopic = ref("");
const directorRequirements = ref("");
const directing = ref(false);
type DirectorFallback = { status: "unstructured"; message: string; raw: string; validationError?: string };
const directorFallback = shallowRef<DirectorFallback>();
const directorUserSpec = computed(() => directorRequirements.value.split(/\r?\n/).filter(line => line.trim()));
const directorInputsMatch = computed(() => {
  const brief = project.value?.brief;
  return brief?.topic === directorTopic.value && JSON.stringify(brief.userSpec) === JSON.stringify(directorUserSpec.value);
});
const saving = ref(false);
const drafting = ref(false);
const sampling = ref(false);
const rendering = ref(false);
const exporting = ref(false);
const error = ref("");
const workspaceDirectory = ref("");

const busy = computed(() => directing.value || saving.value || drafting.value || sampling.value || rendering.value || exporting.value);
const confirmed = computed(() => !!project.value?.confirmedProposal && project.value.confirmedProposal === project.value.proposalRevision);
const readyShots = computed(() => project.value?.shots.filter(shot => project.value!.renders.some(render => render.shotId === shot.id && render.status === "ready")) .map(shot => shot.id) ?? []);
function shotStatus(id: string) {
  if (project.value?.activeRenders?.some(render => render.shotId === id)) return "制作中";
  const render = project.value?.renders.findLast(item => item.shotId === id);
  if (render?.status === "ready" && render.output) return "可播放";
  return render?.status === "failed" ? "制作失败" : "待制作";
}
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

const reviewPath = computed(() => {
  const current = project.value;
  if (selectedShotId.value) return current?.renders.findLast(render => render.shotId === selectedShotId.value && render.status === "ready")?.output;
  if (showSample.value || !current?.export.output) return current?.sample.output;
});
const reviewUrl = files.useFileUrl(computed(() => reviewPath.value ? { url: reviewPath.value, mimeType: "video/mp4" } : undefined),
  () => { error.value = "样片读取失败"; });
const displayUrl = computed(() => selectedShotId.value || showSample.value || !filmPath.value ? reviewUrl.value : previewUrl.value);

nodeTools.register({
  name: "showExplainerDirections",
  description: "在知识讲解节点展示 1 个推荐方向或 2–3 个备选方向。先读取 showExplainerStyles 获取可用参考，summary 描述首屏、画面变化和停顿。用户点选后再继续。",
  parameters: z.strictObject({ directions: z.array(directionSchema).min(1).max(3) }),
  async execute(input, { signal }) {
    const presets = await request<{ styles: StylePreset[] }>("styles", {}, signal);
    signal?.throwIfAborted();
    const ids = input.directions.map(direction => direction.styleId);
    if (new Set(ids).size !== ids.length || ids.some(id => !presets.styles.some(style => style.id === id))) throw new Error("请选择不同的可用风格参考");
    styles.value = presets.styles;
    nodeState.value.explainerDirections = input.directions;
    styleId.value = "";
    return { count: ids.length };
  },
});

nodeTools.register({
  name: "showExplainerStyles",
  description: "读取知识讲解可用的真实风格参考及其预览描述。",
  parameters: z.strictObject({}),
  execute(_input, { signal }) { return request("styles", {}, signal); },
});

nodeTools.register({
  name: "readExplainerProject",
  description: "读取当前科普工程、分镜和方案版本。时间线引用归档版本时，应先核对归档场景是否仍匹配当前方案。",
  parameters: z.strictObject({ versionId: z.uuid().optional() }),
  async execute({ versionId }, { signal }) {
    const current = await request<Project>("get", {}, signal);
    signal?.throwIfAborted();
    if (!busy.value) applyProject(current);
    if (!versionId) return current;
    const archived = await request("getVersion", { versionId }, signal);
    return { current, archived };
  },
});

nodeTools.register({
  name: "saveExplainerOutline",
  description: "在空白科普工程保存已查证的题目、资料、事实和口语脚本，供用户选择方向后生成分镜。数字需关联真实来源。",
  parameters: z.strictObject({
    plan: z.record(z.string(), z.json()), sources: z.array(z.record(z.string(), z.json())).max(30),
    facts: z.array(z.record(z.string(), z.json())).max(30), script: z.array(z.record(z.string(), z.json())).min(1).max(80),
  }),
  async execute(input, { signal }) {
    if (busy.value) throw new Error("节点正在处理");
    saving.value = true;
    try {
      const current = await request<Project>("get", {}, signal);
      if (current.plan || current.script.length || current.shots.length) throw new Error("当前已有科普方案，请读取并沿用该方案");
      const next = await request<Project>("save", { ...input, expectedProposalRevision: current.proposalRevision }, signal);
      applyProject(next);
      return { proposalRevision: next.proposalRevision, scriptLines: next.script.length };
    } finally { saving.value = false; }
  },
});

nodeTools.register({
  name: "reviseExplainerShot",
  description: "把用户的自然语言要求落实为指定科普镜头的画面说明、屏显文字或已有配方参数。只更新当前方案指定镜头。先读取工程及方案版本，保存后由用户在节点审阅新版方案并重新生成所选镜头的样片。",
  parameters: z.strictObject({
    shotId: z.string().min(1).max(64), proposalRevision: z.string().regex(/^[a-f0-9]{64}$/),
    sourceVersionId: z.uuid().optional(),
    visual: z.string().trim().min(1).max(1000).optional(), text: z.string().trim().max(500).optional(),
    data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  }),
  async execute({ shotId, proposalRevision, sourceVersionId, ...changes }, { signal }) {
    if (busy.value) throw new Error("节点正在处理");
    if (!Object.keys(changes).length) throw new Error("没有镜头修改内容");
    saving.value = true;
    try {
      const current = await request<Project>("get", {}, signal);
      if (current.proposalRevision !== proposalRevision || !current.shots.some(shot => shot.id === shotId)) {
        throw new Error("方案或镜头已变更，请重新读取后修改");
      }
      if (sourceVersionId) {
        const archived = await request<{ renderPlan: NonNullable<Project["renderPlan"]> }>("getVersion", { versionId: sourceVersionId }, signal);
        const source = archived.renderPlan.video.find(scene => scene.sceneId === shotId);
        const target = current.renderPlan?.video.find(scene => scene.sceneId === shotId);
        if (!source || source.sceneRevision !== target?.sceneRevision) throw new Error("归档镜头与当前方案已不同，请在画布重新选择要修改的镜头");
      }
      const shots = current.shots.map(shot => shot.id === shotId ? { ...shot, ...changes, ...(changes.data ? { data: { ...shot.data, ...changes.data } } : {}) } : shot);
      const next = await request<Project & { invalidatedShotIds: string[] }>("save", { expectedProposalRevision: proposalRevision, shots }, signal);
      applyProject(next);
      selectedShotId.value = shotId;
      showSample.value = false;
      return { shotId, proposalRevision: next.proposalRevision, invalidatedShotIds: next.invalidatedShotIds };
    } finally { saving.value = false; }
  },
});

// 节点运行在宿主页面里，直接调宿主接口；响应是 { code, data, message } 包装。
async function request<T>(path: string, data: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/filmWorkflow/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lumo-workspace": "1" },
    body: JSON.stringify({ directory: workspaceDirectory.value, ...data }),
    signal,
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
  if (!project.value || JSON.stringify(project.value.brief) !== JSON.stringify(value.brief)) {
    directorTopic.value = value.brief?.topic ?? value.plan?.title ?? "";
    directorRequirements.value = value.brief?.userSpec.join("\n") ?? "";
  }
  project.value = value;
  durationSeconds.value = Math.round((value.plan?.durationMs ?? 25000) / 1000);
  title.value = value.plan?.title ?? "";
  filmPath.value = value.export?.output;
  if (!value.shots.some(shot => shot.id === selectedShotId.value)) selectedShotId.value = "";
  nodeState.value.filmVersionId = value.export?.renderPlan?.versionId;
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
      title: title.value.trim() || current?.plan?.title || directorTopic.value.trim().slice(0, 300) || "未命名讲解",
      angle: current?.plan?.angle ?? "用一组可核验的数据讲清一个具体问题",
      audience: current?.plan?.audience ?? "好奇的普通人",
      durationMs: durationSeconds.value * 1000,
      ratio: current?.plan?.ratio ?? "16:9",
    };
    applyProject(await request<Project>("save", { plan, stages: { facts: "draft" } }));
  });
  saving.value = false;
}

async function draftContent(selectedDirectionId?: string) {
  if (busy.value || !directorTopic.value.trim() || !workspaceDirectory.value) return;
  if (selectedDirectionId && (!project.value?.plan || !directorInputsMatch.value)) return;
  directing.value = true;
  directorFallback.value = undefined;
  try {
    await run("内容导演正在生成", async () => {
      const result = await request<{ status: "structured" } | DirectorFallback>("draftContent", {
        topic: directorTopic.value,
        userSpec: directorUserSpec.value,
        modelId: directorModelId.value,
        selectedDirectionId,
      });
      if (result.status === "unstructured") directorFallback.value = result;
      else applyProject(await request<Project>("get", {}));
    });
  } finally {
    directing.value = false;
  }
}

async function draftShots() {
  if (!styleId.value) return ElMessage.warning("请先选择风格参考");
  drafting.value = true;
  await run("生成分镜", async () => {
    const current = project.value;
    if (!current?.script.length) throw new Error("请先准备逐句脚本");
    const draft = await request<{ style: unknown; shots: unknown[] }>("draftShots", { styleId: styleId.value });
    applyProject(await request<Project>("save", {
      expectedProposalRevision: current.proposalRevision, style: draft.style, shots: draft.shots, stages: { shots: "draft" },
    }));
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
    const shotId = selectedShotId.value || project.value?.shots[0]?.id;
    if (!shotId) return;
    if (!readyShots.value.includes(shotId)) await request("renderShot", { shotId });
    await request("sample", { shotIds: [shotId] });
    const next = await request<Project>("get", {});
    applyProject(next);
    selectedShotId.value = "";
    showSample.value = true;
  });
  sampling.value = false;
}

async function confirmSample() {
  await run("确认样片", async () => {
    await request("confirmSample", { output: project.value?.sample.output });
    applyProject(await request<Project>("get", {}));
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

  .directionGrid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .directionCard, .shotButton {
    border: 1px solid var(--el-border-color);
    border-radius: 10px;
    background: var(--el-bg-color);
    color: var(--el-text-color-primary);
    padding: 8px;
    text-align: start;
    cursor: pointer;
    &[aria-pressed="true"] { border-color: var(--el-color-primary); }
    &:disabled { cursor: default; }
  }
  .directionCard { display: grid; gap: 6px; overflow-wrap: anywhere; }
  .directionReference {
    display: grid;
    gap: 4px;
    padding: 10px;
    border-bottom: 3px solid;
    border-radius: 6px;
  }
  .shotReview { display: flex; flex-wrap: wrap; gap: 8px; margin-block: 8px; }
  .shotReview details { flex-basis: 100%; }
  .sectionTitle { min-width: 44px; font-size: 12px; color: var(--el-text-color-secondary); }
  .sectionValue { flex: 1; font-size: 12px; overflow-wrap: anywhere; }
  .badge { padding: 0 6px; font-size: 11px; color: var(--el-color-primary); border: 1px solid currentColor; border-radius: 8px; }
  .errorText { margin: 6px 0 0; font-size: 12px; color: var(--el-color-danger); overflow-wrap: anywhere; }
}
</style>