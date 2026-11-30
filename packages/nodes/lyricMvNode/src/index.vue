<template>
  <nodeSkeleton
    v-bind="nodeProps"
    v-model:bottomVisible="node.selected"
    :topVisible="node.selected"
    topWidth="max-content"
    :downloadUrl="previewUrl"
    :downloadName="version?.output?.split('/').at(-1)"
    :bottomWidth="760"
    :style="{ width: version ? '760px' : undefined }">
    <div v-loading="busy" class="lyricContent nopan" :aria-busy="busy">
      <video v-if="previewUrl" class="nodeVideo" :src="previewUrl" controls playsinline />
      <div v-else class="nodeEmpty" role="img" :aria-label="'暂无歌词 MV'">
        <icon-music :size="44" stroke="1.25" aria-hidden="true" />
        <p>{{ audioPath ? '选好段落与风格后生成预览' : '把音频节点连进来开始' }}</p>
      </div>
      <div v-if="version?.scenes?.length" class="sceneStrip">
        <button v-for="scene in version.scenes" :key="scene.id" class="sceneChip" type="button" :disabled="busy"
          :title="scene.text || '无歌词'" @click="startEdit(scene)">{{ formatMs(scene.startMs) }}</button>
      </div>
    </div>

    <template #bottom>
      <el-card class="lyricCard" shadow="never" :bodyStyle="{ padding: '12px 14px' }">
        <div class="section">
          <span class="sectionTitle">{{ '选段' }}</span>
          <span class="rangeText">{{ formatMs(range.startMs) }} → {{ formatMs(range.endMs) }}</span>
          <span v-if="chorusPicked" class="badge">{{ '高潮段' }}</span>
          <el-button size="small" text :disabled="busy || !audioPath" :loading="analyzing" @click="analyze">{{ 'AI 选高潮' }}</el-button>
        </div>
        <el-slider v-if="analysis" v-model="rangeLengthSeconds" :min="3" :max="15" :step="0.5" :disabled="busy" @change="applyRangeLength" />

        <div class="section">
          <span class="sectionTitle">{{ '风格' }}</span>
          <el-button size="small" text :disabled="busy || !audioPath" :loading="proposing" @click="loadPlans">{{ '换一批方案' }}</el-button>
        </div>
        <div class="styleGrid">
          <button v-for="plan in plans" :key="plan.id" class="styleCard" type="button" :class="{ on: activePlan?.id === plan.id }" :disabled="busy" @click="activePlan = plan">
            <!-- 风格缩略图直接用该风格的背景/前景/字体/圆角预览，与成片一致。 -->
            <span class="styleThumb" :style="thumbStyle(plan.style)">
              <em>{{ previewText }}</em>
            </span>
            <strong>{{ plan.name }}</strong>
            <small>{{ plan.description }}</small>
          </button>
        </div>

        <div class="footer">
          <el-button class="sendButton" type="primary" :loading="rendering" :disabled="!activePlan || busy" @click="renderPreview">{{ '生成预览' }}</el-button>
          <el-button :disabled="!version || busy" :loading="exporting" @click="exportSelection">{{ '导出完整选段' }}</el-button>
          <span v-if="status" class="statusText">{{ status }}</span>
          <span v-if="error" class="errorText" role="alert">{{ error }}</span>
        </div>
      </el-card>
    </template>
  </nodeSkeleton>

  <el-dialog v-model="editingOpen" :title="'修改这一句歌词'" width="min(520px, calc(100vw - 32px))" alignCenter appendToBody>
    <el-input v-model="editingText" type="textarea" :rows="3" :maxlength="2000" :aria-label="'歌词内容'" />
    <template #footer>
      <el-button @click="editingOpen = false">{{ '取消' }}</el-button>
      <el-button type="primary" :loading="editing" @click="submitEdit">{{ '保存并重新预览' }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { ElButton, ElCard, ElDialog, ElInput, ElSlider, ElMessage } from "element-plus";
import { IconMusic } from "@tabler/icons-vue";
import { nodeSkeleton, useNode, useNodeInputs, type NodeHandle } from "@lumo/nodes-scaffold/runtime";
import useWorkspaceFiles from "@lumo/nodes-scaffold/workspaceFiles";

// 端口：音频必须，歌词可选（可以用文字节点接进来）。
defineOptions({
  inheritAttrs: false,
  icon: IconMusic,
  handles: [
    { id: "audio", type: "target", dataType: "AUDIO", label: "歌曲" },
    { id: "lyric", type: "target", dataType: "STRING", label: "歌词（可选）" },
    { id: "video", type: "source", dataType: "VIDEO", label: "歌词 MV" },
  ] satisfies NodeHandle[],
});

const { node, nodeProps, outputs, files } = useNode({
  label: "歌词 MV",
  outputs: { video: { dataType: "VIDEO", value: { url: "", mimeType: "video/mp4" } } },
});
// 上游值按端口读取：音频节点给 AUDIO，文字节点给 STRING 歌词。
const { getTargetValues } = useNodeInputs();

type Plan = { id: string; style: "pixel" | "paper" | "editorial" | "neon"; name: string; treatment: number; description: string; example?: { startMs: number; endMs: number; text?: string } };
type Scene = { id: string; startMs: number; endMs: number; text: string };
type Version = { versionId: string; output: string; durationMs: number; scenes?: Scene[] };
type Analysis = { durationMs: number; range: { startMs: number; endMs: number }; rangeSource: string; lyricsStatus: string };

// 风格外观与 render.ts 的 looks 保持一致，缩略图即最终观感。
const looks = {
  pixel: { background: "#15102f", foreground: "#ccff68", font: "monospace", radius: 0 },
  paper: { background: "#e8d2ae", foreground: "#3a2119", font: "serif", radius: 12 },
  editorial: { background: "#f8f5ef", foreground: "#101010", font: "serif", radius: 0 },
  neon: { background: "#080c22", foreground: "#85faff", font: "sans-serif", radius: 20 },
};

// 预览地址直接从输出端口读，导出/改词写回端口后自动刷新。
const previewUrl = files.useFileUrl(
  computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined),
  () => { ElMessage.error("歌词 MV 读取失败"); },
);
const analysis = shallowRef<Analysis>();
const plans = shallowRef<Plan[]>([]);
const activePlan = shallowRef<Plan>();
const version = shallowRef<Version>();
const error = ref("");
const status = ref("");
const analyzing = ref(false), proposing = ref(false), rendering = ref(false), exporting = ref(false), editing = ref(false);
const editingOpen = ref(false);
const editingScene = shallowRef<Scene>();
const editingText = ref("");
const busy = computed(() => analyzing.value || proposing.value || rendering.value || exporting.value || editing.value);
const range = ref({ startMs: 0, endMs: 12_000 });
const rangeLengthSeconds = computed({
  get: () => (range.value.endMs - range.value.startMs) / 1000,
  set: (value: number) => { range.value = { startMs: range.value.startMs, endMs: range.value.startMs + Math.round(value * 1000) }; },
});
const chorusPicked = computed(() => analysis.value?.rangeSource === "suggested");
const previewText = computed(() => activePlan.value?.example?.text?.slice(0, 8) || "歌词");
function applyRangeLength(value: number | number[]) {
  rangeLengthSeconds.value = Number(value);
}

// 音频路径来自连接的音频节点；歌词优先用连进来的文本，否则自动找同名 LRC。
const audioPath = computed(() => {
  const value = getTargetValues(node.id, "audio").find(item => item.dataType === "AUDIO")?.value;
  return value && typeof value === "object" && "url" in value && typeof value.url === "string" ? value.url : "";
});
const lyricText = computed(() => {
  const value = getTargetValues(node.id, "lyric").find(item => item.dataType === "STRING")?.value;
  return typeof value === "string" ? value.trim() : "";
});
const lrcPath = shallowRef<string>();
// 工作目录由工作区文件实例在首次 list 时返回，节点内用它拼项目内相对路径。
const workspaceDirectory = ref("");
void (async () => {
  try { workspaceDirectory.value = (await files.getWorkspaceFiles().list("")).directory; }
  catch { workspaceDirectory.value = ""; }
})();
watch([audioPath, workspaceDirectory], async ([audio, directory]) => {
  lrcPath.value = undefined;
  if (!audio || !directory) return;
  const base = audio.replace(/\.[^.]+$/, "");
  try {
    const { entries } = await files.getWorkspaceFiles().list(base.split("/").slice(0, -1).join("/"));
    if (entries.some(entry => entry.path === `${base}.lrc`)) lrcPath.value = `${base}.lrc`;
  } catch { /* 没有同名 LRC 时按无歌词处理。 */ }
}, { immediate: true });

const source = computed(() => ({ directory: workspaceDirectory.value, audioPath: audioPath.value, ...(lrcPath.value ? { lrcPath: lrcPath.value } : {}) }));

// 节点运行在宿主页面里，直接调宿主接口；响应是 { code, data, message } 包装。
async function request<T>(path: string, data: unknown, signal?: AbortSignal) {
  const response = await fetch(`/api/lyricMv/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lumo-workspace": "1" },
    body: JSON.stringify(data),
    signal,
  });
  const payload = await response.json() as { code: number; data?: T; message?: string };
  if (!response.ok || typeof payload?.code !== "number") throw new Error(payload?.message || `请求失败（${response.status}）`);
  if (payload.code !== 200 || payload.data === undefined) throw new Error(payload.message || "请求失败");
  return payload.data;
}

async function run<T>(task: (signal: AbortSignal) => Promise<T>, start: () => void, label: string, done: (value: T) => void) {
  const controller = new AbortController();
  start(); error.value = ""; status.value = label;
  try {
    const value = await task(controller.signal);
    if (!controller.signal.aborted) done(value);
  } catch (failure) {
    if (!controller.signal.aborted) error.value = failure instanceof Error ? failure.message : "操作失败";
  } finally {
    analyzing.value = proposing.value = rendering.value = exporting.value = editing.value = false;
    status.value = "";
  }
}

function analyze() {
  if (!audioPath.value) return;
  void run(
    signal => request<Analysis & { plans?: Plan[] }>("analyze", { ...source.value, ...(lyricText.value ? { timedLyrics: parseTimedLyrics(lyricText.value) } : {}) }, signal),
    () => { analyzing.value = true; },
    "正在找高潮段…",
    value => { analysis.value = value; range.value = { ...value.range }; },
  );
}

// 文字节点给的歌词按「一行一句」均分选段，够用即可。
function parseTimedLyrics(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const span = 12_000 / Math.max(1, lines.length);
  return lines.map((line, index) => ({ startMs: Math.round(index * span), endMs: Math.round((index + 1) * span), text: line }));
}

function loadPlans() {
  if (!audioPath.value || !analysis.value) return;
  void run(
    signal => request<{ plans: Plan[] }>("propose", { ...source.value, range: range.value }, signal),
    () => { proposing.value = true; },
    "正在生成方案…",
    value => { plans.value = value.plans; activePlan.value = value.plans[0]; },
  );
}

function renderPreview() {
  const plan = activePlan.value;
  if (!plan || !analysis.value) return;
  void run(
    signal => request<Version>("preview", { ...source.value, range: range.value, style: plan.style, treatment: plan.treatment }, signal),
    () => { rendering.value = true; },
    "正在渲染预览…",
    value => { version.value = value; setPreview(value.output); },
  );
}

function setPreview(path: string) {
  outputs.value.video = { dataType: "VIDEO", value: { url: path, mimeType: "video/mp4" } };
}

function startEdit(scene: Scene) {
  editingScene.value = scene;
  editingText.value = scene.text;
  editingOpen.value = true;
}

function submitEdit() {
  const scene = editingScene.value, current = version.value;
  if (!scene || !current) return;
  void run(
    signal => request<Version>("editScene", { directory: workspaceDirectory.value, versionId: current.versionId, sceneId: scene.id, text: editingText.value }, signal),
    () => { editing.value = true; },
    "正在保存并重新预览…",
    value => { version.value = value; editingOpen.value = false; setPreview(value.output); },
  );
}

function exportSelection() {
  const current = version.value;
  if (!current) return;
  void run(
    signal => request<Version>("export", { directory: workspaceDirectory.value, versionId: current.versionId }, signal),
    () => { exporting.value = true; },
    "正在导出完整选段…",
    value => { version.value = value; setPreview(value.output); ElMessage.success("已导出完整选段"); },
  );
}

function thumbStyle(style: Plan["style"]) {
  const look = looks[style];
  return { background: look.background, color: look.foreground, fontFamily: look.font, borderRadius: `${look.radius}px` };
}

function formatMs(ms: number) {
  const total = Math.max(0, ms) / 1000;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${(total % 60).toFixed(1).padStart(4, "0")}`;
}

</script>

<style scoped lang="scss">
.lyricContent {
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

  .sceneStrip { display: flex; flex-wrap: wrap; gap: 4px; }
  .sceneChip {
    padding: 2px 8px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    background: var(--el-fill-color-lighter);
    border: 0;
    border-radius: var(--ui-radius-small);
    cursor: pointer;

    &:hover:not(:disabled) { color: var(--el-color-primary); }
  }
}

.lyricCard {
  --el-card-border-color: transparent;

  .section { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
  .sectionTitle { color: var(--el-text-color-secondary); font-size: 12px; }
  .rangeText { color: var(--el-text-color-regular); font-size: 12px; font-variant-numeric: tabular-nums; }
  .badge {
    padding: 1px 6px;
    color: var(--el-color-primary);
    font-size: 11px;
    background: var(--el-color-primary-light-9);
    border-radius: var(--ui-radius-small);
  }

  .styleGrid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
  .styleCard {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px;
    color: inherit;
    font: inherit;
    text-align: start;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--ui-radius);
    cursor: pointer;

    &:hover:not(:disabled) { border-color: var(--el-border-color); }
    &.on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
    strong { font-size: 12px; }
    small { color: var(--el-text-color-placeholder); font-size: 11px; line-height: 1.4; }
  }

  .styleThumb {
    display: grid;
    place-items: center;
    height: 56px;
    overflow: hidden;

    em { font-size: 15px; font-style: normal; font-weight: 700; }
  }

  .footer { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .statusText { color: var(--el-text-color-placeholder); font-size: 11.5px; }
  .errorText { color: var(--el-color-danger); font-size: 11.5px; overflow-wrap: anywhere; }
}
</style>