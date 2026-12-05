<template>
  <nodeSkeleton
    v-bind="nodeProps"
    v-model:bottomVisible="node.selected"
    :topVisible="node.selected"
    topWidth="max-content"
    :downloadUrl="previewUrl"
    :downloadName="version?.output?.split('/').at(-1)"
    bottomWidth="100%"
    style="width: 760px">
    <!-- 整块内容默认可拖动节点；视频与按钮各自标记 nodrag 保持交互。 -->
    <div v-loading="busy" class="lyricContent nopan nowheel" :aria-busy="busy">
      <video v-if="previewUrl" class="nodeVideo nodrag nopan nowheel" :src="previewUrl" controls playsinline @pointerdown.stop @mousedown.stop @dblclick.stop />
      <div v-else class="nodeEmpty" role="img" :aria-label="'暂无歌词 MV'">
        <icon-music :size="44" stroke="1.25" aria-hidden="true" />
        <p>{{ audioPath ? '选好段落与风格后生成预览' : '上传歌曲，或把音频节点连进来' }}</p>
        <el-button v-if="!audioPath" class="nodrag nopan" size="small" type="primary" :loading="uploadingAudio" :disabled="busy" @click="audioInput?.click()">上传歌曲</el-button>
      </div>
      <input ref="audioInput" type="file" accept="audio/*" hidden :aria-label="'选择歌曲文件'" @change="uploadAudio" />
      <div v-if="version?.scenes?.length" class="sceneStrip">
        <button v-for="scene in version.scenes" :key="scene.id" class="sceneChip nodrag nopan" type="button" :disabled="busy"
          :title="scene.text || '无歌词'" @click="startEdit(scene)">{{ formatMs(scene.startMs) }}</button>
      </div>
    </div>

    <template #bottom>
      <el-card class="lyricCard" shadow="never" :bodyStyle="{ padding: '12px 14px' }">
        <div class="section">
          <span class="sectionTitle">{{ '歌曲' }}</span>
          <span class="audioName">{{ audioSummary }}</span>
          <el-button
            v-if="audioPath"
            size="small"
            text
            :icon="auditionOpen ? IconPlayerPause : IconPlayerPlay"
            :aria-pressed="auditionOpen"
            :aria-label="auditionOpen ? '收起歌曲试听' : '试听歌曲'"
            :title="auditionOpen ? '收起试听' : '试听歌曲'"
            @click="toggleAudition">{{ auditionOpen ? '收起试听' : '试听' }}</el-button>
          <el-button v-if="!connectedAudio" size="small" text :loading="uploadingAudio" :disabled="busy" @click="audioInput?.click()">{{ audioPath ? '更换' : '上传' }}</el-button>
        </div>
        <audioPlayer
          v-if="auditionOpen && auditionUrl"
          ref="songPlayer"
          class="songPlayer"
          :src="auditionUrl"
          :mimeType="auditionMedia?.mimeType"
          label="歌曲试听"
          @loadedmetadata="updateNodeInternals" />
        <div class="section">
          <span class="sectionTitle">{{ '选段' }}</span>
          <span class="rangeText">{{ formatMs(range.startMs) }} → {{ formatMs(range.endMs) }}</span>
          <span v-if="chorusPicked" class="badge">{{ '高潮段' }}</span>
          <el-button size="small" text :disabled="busy || !audioPath" :loading="analyzing" @click="analyze">{{ 'AI 选高潮' }}</el-button>
        </div>
        <!-- 播放头打点：试听到合适位置按下，用当前播放时间做起点或终点。 -->
        <div class="section markRow">
          <el-button size="small" :disabled="!auditionOpen || !auditionUrl || busy" @click="markStart">{{ '设为起点' }}</el-button>
          <el-button size="small" :disabled="!auditionOpen || !auditionUrl || busy" @click="markEnd">{{ '设为终点' }}</el-button>
          <span v-if="!auditionOpen" class="lyricStatus">展开试听后可在播放位置打点</span>
          <span v-else-if="markHint" class="lyricStatus">{{ markHint }}</span>
        </div>
        <el-slider v-if="analysis" v-model="rangeLengthSeconds" :min="3" :max="15" :step="0.5" :disabled="busy" @change="applyRangeLength" />

        <div class="section">
          <span class="sectionTitle">{{ '歌词' }}</span>
          <span class="lyricStatus">{{ lyricSummary }}</span>
          <el-button size="small" text :disabled="busy" @click="lyricInput?.click()">{{ '上传 LRC' }}</el-button>
          <el-button size="small" text :disabled="busy || !audioPath" :loading="searchingLyric" @click="searchLyrics">{{ 'AI 找歌词' }}</el-button>
          <el-button size="small" text :disabled="busy" @click="openLyricEditor">{{ lyricDraft ? '修改歌词' : '粘贴歌词' }}</el-button>
          <el-button v-if="lyricDraft || uploadedLrcPath" size="small" text :disabled="busy" @click="clearLyric">{{ '清除' }}</el-button>
          <input ref="lyricInput" type="file" accept=".lrc,text/plain" hidden :aria-label="'选择 LRC 文件'" @change="uploadLrc" />
        </div>

        <div class="section">
          <span class="sectionTitle">{{ '画面故事' }}</span>
          <span class="lyricStatus">{{ chosenPlan ? `已选《${chosenPlan.plan.storyPlan?.name ?? chosenPlan.name}》· ${chosenPlan.plan.styleName ?? styles[chosenPlan.plan.style]}` : '按歌词意境生成 4 个画面故事看样片，每次换一批画风' }}</span>
          <el-button v-if="chosenPlan" size="small" text :disabled="busy" @click="resetStyle">{{ '重选' }}</el-button>
          <template v-else>
            <el-button size="small" text :disabled="busy || !audioPath" :loading="sampling" @click="sampleStyles">{{ '生成 4 个故事方案' }}</el-button>
            <el-button v-if="samples.length" size="small" text :disabled="busy || !audioPath" :loading="sampling" @click="sampleStyles">{{ '换一批' }}</el-button>
          </template>
        </div>
        <!-- 每案是一段有主角、场景和动作的画面故事，不是字幕模板。 -->
        <div class="sampleGrid">
          <div v-for="item in samples" :key="item.key" class="sampleCard" :class="{ on: chosenPlan?.key === item.key }">
            <button class="samplePick" type="button" :disabled="busy || !item.url" @click="pickSample(item)">
              <video v-if="item.url" class="sampleVideo nodrag nopan nowheel" :src="item.url" muted loop playsinline autoplay @pointerdown.stop @mousedown.stop />
              <span v-else class="sampleLoading">{{ item.pending ? '渲染中…' : '待生成' }}</span>
            </button>
            <el-button
              v-if="item.url"
              class="sampleZoom nodrag nopan"
              :icon="IconMaximize"
              text
              circle
              size="small"
              :aria-label="`放大查看 ${item.name}`"
              :title="'放大查看'"
              @pointerdown.stop
              @mousedown.stop
              @click.stop="openSamplePreview(item)" />
            <strong>{{ item.name }}</strong>
            <small>{{ item.description }}</small>
            <small v-if="item.plan.storyPlan" class="storyStyle">{{ item.plan.styleName ?? styles[item.plan.style] }}</small>
          </div>
        </div>
        <p v-if="chosenPlan?.plan.storyPlan" class="lyricHint">
          {{ chosenPlan.plan.storyPlan.hook }} → {{ chosenPlan.plan.storyPlan.payoff }}
        </p>

        <div class="footer">
          <el-button class="sendButton" type="primary" :loading="rendering" :disabled="!chosenPlan || !hasLyrics || busy" @click="renderPreview">{{ '生成预览' }}</el-button>
          <el-button :disabled="!version || busy" :loading="exporting" @click="exportSelection">{{ '导出完整选段' }}</el-button>
          <el-button v-if="version" :icon="IconFolderOpen" :disabled="busy" @click="revealExport">{{ '打开所在文件夹' }}</el-button>
          <span v-if="analysis && !hasLyrics" class="warnText">还没有歌词：先上传 LRC、粘贴歌词或用「AI 找歌词」，才能出片</span>
          <span v-if="status" class="statusText">{{ status }}</span>
          <span v-if="error" class="errorText" role="alert">{{ error }}</span>
        </div>
      </el-card>
    </template>
  </nodeSkeleton>

  <el-dialog v-model="lyricPickerOpen" :title="'搜索歌词'" width="min(560px, calc(100vw - 32px))" alignCenter appendToBody>
    <div class="searchRow">
      <el-input v-model="lyricQuery" placeholder="输入歌名或「歌名 歌手」" :disabled="searchingLyric" @keyup.enter="searchLyrics" />
      <el-button type="primary" :loading="searchingLyric" @click="searchLyrics">搜索</el-button>
    </div>
    <p class="lyricHint">歌词来自 lrclib.net，按你的歌曲时长优先匹配。</p>
    <div class="candidateList">
      <button v-for="item in lyricCandidates" :key="item.id" class="candidateRow" type="button" @click="useCandidate(item)">
        <strong>{{ item.title }}</strong>
        <span>{{ item.artist }}</span>
        <em>{{ formatMs(item.durationMs) }}</em>
      </button>
      <p v-if="!lyricCandidates.length && !searchingLyric" class="lyricHint">还没有结果，输入歌名后搜索。</p>
    </div>
  </el-dialog>

  <el-dialog v-model="lyricOpen" :title="'粘贴歌词'" width="min(560px, calc(100vw - 32px))" alignCenter appendToBody>
    <p class="lyricHint">每行一句，可带 LRC 时间码；不带时间码时按选段均分。</p>
    <el-input v-model="lyricDraft" type="textarea" :rows="8" :maxlength="20000" :aria-label="'歌词内容'" placeholder="[00:12.00]第一句歌词" />
    <template #footer>
      <el-button @click="lyricOpen = false">取消</el-button>
      <el-button type="primary" @click="applyLyricDraft">确定</el-button>
    </template>
  </el-dialog>

  <!-- ACT: 弹窗 teleport 到 body，scoped 样式不生效，尺寸直接写在元素上。
       destroyOnClose 让关闭时卸载 video，否则 loop+autoplay 会在后台继续出声。 -->
  <el-dialog v-model="samplePreviewOpen" :title="samplePreview?.name" width="min(720px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose @closed="samplePreview = undefined">
    <video v-if="samplePreview" :src="samplePreview.url" controls loop playsinline autoplay style="display: block; width: 100%; max-height: 68vh; background: #000; border-radius: var(--ui-radius)" @pointerdown.stop />
    <p class="lyricHint">{{ samplePreview?.description }}</p>
    <template #footer>
      <el-button @click="samplePreviewOpen = false">{{ '关闭' }}</el-button>
      <el-button type="primary" :disabled="busy || !samplePreview" @click="pickSamplePreviewed">{{ '选这个' }}</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="editingOpen" :title="'修改这一句歌词'" width="min(520px, calc(100vw - 32px))" alignCenter appendToBody>
    <el-input v-model="editingText" type="textarea" :rows="3" :maxlength="2000" :aria-label="'歌词内容'" />
    <template #footer>
      <el-button @click="editingOpen = false">{{ '取消' }}</el-button>
      <el-button type="primary" :loading="editing" @click="submitEdit">{{ '保存并重新预览' }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElCard, ElDialog, ElInput, ElSlider, ElMessage } from "element-plus";
import { IconMusic, IconPlayerPlay, IconPlayerPause, IconMaximize, IconFolderOpen } from "@tabler/icons-vue";
import { getMediaMimeType } from "@lumo/node-shared/mediaTypes";
import audioPlayer from "@lumo/node-audio/audioPlayer";
import { nodeSkeleton, nodeTools, useNode, useNodeInputs, z, type NodeHandle } from "@lumo/nodes-scaffold/runtime";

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

const { node, nodeProps, outputs, files, updateNodeInternals } = useNode({
  label: "歌词 MV",
  outputs: { video: { dataType: "VIDEO", value: { url: "", mimeType: "video/mp4" } } },
});
// 上游值按端口读取：音频节点给 AUDIO，文字节点给 STRING 歌词。
const { getTargetValues } = useNodeInputs();
const nodeState = computed(() => node.data as typeof node.data & { lyricMvAudioPath?: string; lyricMvLrcPath?: string; lyricMvLyricDraft?: string; lyricMvVersionId?: string });

type StoryBeat = { description: string; scene: Record<string, string> };
type LyricStyleId = "pixel" | "paper" | "editorial" | "neon" | "swiss-editorial" | "risograph-print" | "editorial-collage"
  | "one-line" | "comic-pop" | "crayon-storybook" | "cinematic-title" | "blueprint";
type StoryPlan = { name: string; description: string; style: LyricStyleId; hook: string; payoff: string; beats: StoryBeat[] };
type Plan = { id: string; style: LyricStyleId; styleName?: string; name: string; treatment?: number; description: string;
  example?: { startMs: number; endMs: number; text?: string }; storyPlan?: StoryPlan; storyRange?: { startMs: number; endMs: number } };
type Sample = { key: string; plan: Plan; name: string; description: string; url: string; pending: boolean };
type Scene = { id: string; startMs: number; endMs: number; text: string };
type Version = { versionId: string; output: string; durationMs: number; scenes?: Scene[] };
type Analysis = { durationMs: number; range: { startMs: number; endMs: number }; rangeSource: string; lyricsStatus: string; cues?: unknown[] };

// 预览地址直接从输出端口读，导出/改词写回端口后自动刷新。
// ACT: 未出片时端口是占位空地址，须判空后再读，否则会误报读取失败。
const previewUrl = files.useFileUrl(
  computed(() => {
    const output = outputs.value.video;
    return output?.dataType === "VIDEO" && output.value?.url ? output.value : undefined;
  }),
  () => { ElMessage.error("歌词 MV 读取失败"); },
);
const analysis = shallowRef<Analysis>();
const plans = shallowRef<Plan[]>([]);
const version = shallowRef<Version>();
const error = ref("");
const status = ref("");
const analyzing = ref(false), proposing = ref(false), rendering = ref(false), exporting = ref(false), editing = ref(false);
const editingOpen = ref(false);
const editingScene = shallowRef<Scene>();
const editingText = ref("");
const busy = computed(() => analyzing.value || proposing.value || rendering.value || exporting.value || editing.value || sampling.value || uploadingAudio.value);
const range = ref({ startMs: 0, endMs: 12_000 });
const rangeLengthSeconds = computed({
  get: () => (range.value.endMs - range.value.startMs) / 1000,
  set: (value: number) => { range.value = { startMs: range.value.startMs, endMs: range.value.startMs + Math.round(value * 1000) }; },
});
const chorusPicked = computed(() => analysis.value?.rangeSource === "suggested");
// 歌词 MV 的主体是歌词：没有时间码歌词时不允许出片，否则成片只有背景色。
const hasLyrics = computed(() => analysis.value?.lyricsStatus === "timed" && (analysis.value?.cues?.length ?? 0) > 0);
function applyRangeLength(value: number | number[]) {
  rangeLengthSeconds.value = Number(value);
}

// 歌曲来源：优先上游音频节点；没有连线时允许节点内直接上传。
const connectedMedia = computed(() => {
  const value = getTargetValues(node.id, "audio").find(item => item.dataType === "AUDIO")?.value;
  return value && typeof value === "object" && "url" in value && typeof value.url === "string" && value.url ? value : undefined;
});
const connectedAudio = computed(() => connectedMedia.value?.url ?? "");
const uploadedAudio = computed<string | undefined>({
  get: () => typeof nodeState.value.lyricMvAudioPath === "string" ? nodeState.value.lyricMvAudioPath : undefined,
  set: value => { nodeState.value.lyricMvAudioPath = value; },
});
const uploadingAudio = ref(false);
const audioInput = ref<HTMLInputElement>();
const audioPath = computed(() => connectedAudio.value || uploadedAudio.value || "");
const audioSummary = computed(() => {
  if (connectedAudio.value) return '来自音频节点';
  if (uploadedAudio.value) return uploadedAudio.value.split('/').at(-1) ?? '已上传';
  return '未选择（上传或连接音频节点）';
});

// 歌曲试听：直接播放节点绑定的原曲，不重新编码，选段前先确认听感。
const auditionOpen = ref(false);
const auditionMedia = computed(() => {
  if (!audioPath.value) return undefined;
  const source = connectedMedia.value?.url === audioPath.value ? connectedMedia.value.mimeType : getMediaMimeType({ name: audioPath.value, type: "" });
  return { url: audioPath.value, mimeType: source || "audio/mpeg" };
});
const auditionUrl = files.useFileUrl(
  computed(() => auditionMedia.value),
  () => { ElMessage.error("歌曲试听读取失败"); },
);
function toggleAudition() {
  auditionOpen.value = !auditionOpen.value;
}

// 播放头打点：把当前试听位置设为选段起点或终点。
const songPlayer = ref<{ currentTime: number; duration: number }>();
const markHint = ref("");
// ACT: 单支选段上限 12 秒，由服务端 analyze 与渲染共用同一约束。
const maxRangeMs = 12_000;
function markStart() {
  const player = songPlayer.value;
  if (!player) return;
  const at = Math.round(player.currentTime * 1000);
  const end = Math.min(Math.max(range.value.endMs, at + 3000), at + maxRangeMs);
  range.value = { startMs: at, endMs: end };
  markHint.value = `起点 ${formatMs(at)}，终点默认 +${((end - at) / 1000).toFixed(1)}s`;
}
function markEnd() {
  const player = songPlayer.value;
  if (!player) return;
  const at = Math.round(player.currentTime * 1000);
  const start = Math.max(0, Math.min(range.value.startMs, at - 3000));
  if (at - start > maxRangeMs) {
    range.value = { startMs: Math.max(0, at - maxRangeMs), endMs: at };
    markHint.value = `终点 ${formatMs(at)}，选段超过 12 秒已自动截到 12 秒内`;
    return;
  }
  range.value = { startMs: start, endMs: at };
  markHint.value = `选段 ${formatMs(start)} → ${formatMs(at)}（${((at - start) / 1000).toFixed(1)}s）`;
}

// 上传歌曲：存进节点素材目录，节点内即可直接出片。
async function uploadAudio(event: Event) {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement)) return;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (!getMediaMimeType(file).startsWith("audio/")) { error.value = '请选择音频文件'; return; }
  if (file.size > 100 * 1024 * 1024) { error.value = '歌曲文件不能超过 100 MB'; return; }
  uploadingAudio.value = true;
  try {
    uploadedAudio.value = await files.uploadFile(file);
    analysis.value = undefined;
    plans.value = [];
    shownStories.value = [];
    version.value = undefined;
    nodeState.value.lyricMvVersionId = undefined;
    outputs.value.video = { dataType: "VIDEO", value: { url: "", mimeType: "video/mp4" } };
    error.value = "";
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '歌曲上传失败';
  } finally {
    uploadingAudio.value = false;
  }
}
const lyricText = computed(() => {
  const value = getTargetValues(node.id, "lyric").find(item => item.dataType === "STRING")?.value;
  return typeof value === "string" ? value.trim() : "";
});
// 歌词来源优先级：连进来的文字节点 > 手动上传/粘贴 > 同名 LRC。
const uploadedLrcPath = computed<string | undefined>({
  get: () => nodeState.value.lyricMvLrcPath,
  set: value => { nodeState.value.lyricMvLrcPath = value; },
});
// 歌词文本随节点保存：AI 找歌词、粘贴、编辑都写进节点，重开画布不丢。
const lyricDraft = computed<string>({
  get: () => typeof nodeState.value.lyricMvLyricDraft === "string" ? nodeState.value.lyricMvLyricDraft : "",
  set: value => { nodeState.value.lyricMvLyricDraft = value; },
});
const lyricOpen = ref(false);
const lyricInput = ref<HTMLInputElement>();
const lrcPath = shallowRef<string>();
// 工作目录由工作区文件实例在首次 list 时返回，节点内用它拼项目内相对路径。
const workspaceDirectory = ref("");
void (async () => {
  try { workspaceDirectory.value = (await files.getWorkspaceFiles().list("")).directory; }
  catch { workspaceDirectory.value = ""; }
})();
const fallbackLrc = shallowRef<string>();
watch([audioPath, workspaceDirectory], async ([audio, directory]) => {
  fallbackLrc.value = undefined;
  if (!audio || !directory) return;
  const base = audio.replace(/\.[^.]+$/, "");
  try {
    const { entries } = await files.getWorkspaceFiles().list(base.split("/").slice(0, -1).join("/"));
    if (entries.some(entry => entry.path === `${base}.lrc`)) fallbackLrc.value = `${base}.lrc`;
  } catch { /* 没有同名 LRC 时按无歌词处理。 */ }
}, { immediate: true });

// 手动上传的 LRC 最可靠；粘贴的歌词走 timedLyrics；都没有才用同名文件。
watch([uploadedLrcPath, lyricDraft, fallbackLrc], () => {
  lrcPath.value = uploadedLrcPath.value || (!lyricDraft.value.trim() ? fallbackLrc.value : undefined);
}, { immediate: true });
const parsedLyric = computed(() => (lyricDraft.value.trim() ? parseTimedLyrics(lyricDraft.value) : undefined));
const lyricSummary = computed(() => {
  if (lyricText.value) return '来自文字节点';
  if (uploadedLrcPath.value) return '已上传 LRC';
  if (lyricDraft.value.trim()) return `已粘贴 ${parsedLyric.value?.length ?? 0} 句`;
  if (fallbackLrc.value) return '同名 LRC';
  return '未提供（可上传或粘贴）';
});

const source = computed(() => {
  const timedLyrics = lyricText.value ? parseTimedLyrics(lyricText.value) : parsedLyric.value;
  return { directory: workspaceDirectory.value, audioPath: audioPath.value,
    ...(timedLyrics?.length ? { timedLyrics } : lrcPath.value ? { lrcPath: lrcPath.value } : {}) };
});

// 上传 LRC：存进节点素材目录，之后一直跟着这个节点。
async function uploadLrc(event: Event) {
  const input = event.currentTarget;
  if (!(input instanceof HTMLInputElement)) return;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  if (!/\.lrc$/i.test(file.name) && !file.type.startsWith("text/")) {
    error.value = '请选择 .lrc 或文本文件';
    return;
  }
  if (file.size > 256 * 1024) { error.value = 'LRC 文件不能超过 256 KB'; return; }
  try {
    const path = await files.uploadFile(file);
    uploadedLrcPath.value = path;
    lyricDraft.value = "";
    error.value = "";
    void reanalyzeAfterLyric();
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '歌词上传失败';
  }
}

function openLyricEditor() { lyricOpen.value = true; }
function applyLyricDraft() {
  lyricOpen.value = false;
  uploadedLrcPath.value = undefined;
  void reanalyzeAfterLyric();
}
function clearLyric() { uploadedLrcPath.value = undefined; lyricDraft.value = ""; }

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

watch([workspaceDirectory, () => nodeState.value.lyricMvVersionId], async ([directory, versionId], _, cleanup) => {
  if (!directory || typeof versionId !== "string" || version.value?.versionId === versionId) return;
  const requestController = new AbortController();
  cleanup(() => requestController.abort());
  try {
    const saved = await request<Version>("getVersion", { directory, versionId }, requestController.signal);
    if (!requestController.signal.aborted && outputs.value.video?.value?.url === saved.output) version.value = saved;
  } catch (failure) {
    if (!requestController.signal.aborted) error.value = failure instanceof Error ? failure.message : "读取歌词 MV 版本失败";
  }
}, { immediate: true });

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
    signal => request<Analysis>("analyze", source.value, signal),
    () => { analyzing.value = true; },
    "正在找高潮段…",
    value => { analysis.value = value; range.value = { ...value.range }; },
  );
}

// 带 [mm:ss.xx] 时间码的行按时间码解析；否则按「一行一句」均分选段。
function parseTimedLyrics(text: string) {
  const rows = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const timed = rows.flatMap(line => {
    const stamps = [...line.matchAll(/\[(\d{1,2}):(\d{1,2}(?:\.\d{1,3})?)\]/g)];
    if (!stamps.length) return [];
    const content = line.replace(/\[[^\]]*\]/g, "").trim();
    return content ? stamps.map(match => ({ startMs: Math.round((Number(match[1]) * 60 + Number(match[2])) * 1000), text: content })) : [];
  });
  if (timed.length) {
    const sorted = timed.sort((a, b) => a.startMs - b.startMs);
    return sorted.map((row, index) => ({ startMs: row.startMs, endMs: sorted[index + 1]?.startMs ?? row.startMs + 4_000, text: row.text }));
  }
  const span = 12_000 / Math.max(1, rows.length);
  return rows.map((line, index) => ({ startMs: Math.round(index * span), endMs: Math.round((index + 1) * span), text: line }));
}

// 把节点的关键动作暴露给 Agent：Agent 可以在画布上驱动这个节点，而不是只在对话里说。
nodeTools.register({
  name: "prepareLyricMv",
  description: "分析节点歌曲，或传入本轮用户选定的歌曲附件在当前项目内的引用，以绑定到此节点并分析。可一并传入用户选定的 LRC 附件引用。不要向用户索要路径。返回时长、推荐选段和歌词状态。",
  parameters: z.strictObject({ audioPath: z.string().min(1).max(1024).optional(), lrcPath: z.string().min(1).max(1024).optional() }),
  async execute(args, { signal }) {
    signal?.throwIfAborted();
    if (busy.value || uploadingAudio.value || sampling.value) throw new Error("节点正在处理，请稍后重试");
    if (!audioPath.value && !args.audioPath) throw new Error("歌词 MV 节点还没有歌曲，请上传歌曲");
    if (args.audioPath && connectedAudio.value && args.audioPath !== connectedAudio.value) throw new Error("节点已连接其他歌曲，请先调整连线");
    const changingSong = !!args.audioPath && args.audioPath !== audioPath.value;
    const input = changingSong || args.lrcPath
      ? { directory: workspaceDirectory.value, audioPath: args.audioPath ?? audioPath.value, lrcPath: args.lrcPath }
      : source.value;
    if (args.lrcPath && lyricText.value) throw new Error("节点已连接歌词，请先调整连线");
    analyzing.value = true;
    try {
      const result = await request<Analysis>("analyze", input, signal);
      signal?.throwIfAborted();
      if (changingSong || args.lrcPath) {
        if (changingSong) uploadedAudio.value = args.audioPath;
        uploadedLrcPath.value = args.lrcPath;
        lyricDraft.value = "";
        version.value = undefined;
        setPreview("");
        resetStyle();
        plans.value = [];
        shownStories.value = [];
      }
      analysis.value = result;
      range.value = { ...result.range };
        return { audioPath: audioPath.value, durationMs: result.durationMs, range: result.range, lyricsStatus: result.lyricsStatus, cueCount: result.cues?.length ?? 0 };
    } finally {
      analyzing.value = false;
    }
  },
});

nodeTools.register({
  name: "sampleLyricMvStyles",
  description: "按歌词意境让服务端故事导演生成 4 个不同的画面故事，并在节点渲染各自的 3 秒样片供用户挑选。再次调用会避开已展示过的故事。返回片名、简介和样品就绪状态。",
  parameters: z.strictObject({}),
  async execute(_args, { signal }) {
    signal?.throwIfAborted();
    if (!audioPath.value || !analysis.value) throw new Error("请先调用 prepareLyricMv 分析歌曲");
    if (busy.value) throw new Error("节点正在处理，请稍后重试");
    await sampleStylesWithSignal(signal);
    return { samples: samples.value.map(item => ({ name: item.name, description: item.description, style: item.plan.style, beats: item.plan.storyPlan?.beats.length ?? 0, ready: !!item.url })) };
  },
});

let previewReview: { token: string; input: string } | undefined;
function previewReviewInput() {
  return JSON.stringify({ source: source.value, range: range.value, plan: chosenPlan.value?.key });
}

nodeTools.register({
  name: "getLyricMvSelection",
  description: "只读查询节点上用户选中的画面故事和当前选段。准备生成确认卡片前读取。selection 为空时等待用户在节点选故事。",
  parameters: z.strictObject({}),
  execute(_args, { signal }) {
    signal?.throwIfAborted();
    const sample = chosenPlan.value;
    const reviewToken = sample && !busy.value ? crypto.randomUUID() : undefined;
    previewReview = reviewToken ? { token: reviewToken, input: previewReviewInput() } : undefined;
    const { startMs, endMs } = range.value;
    const story = sample?.plan.storyPlan;
    return { song: audioSummary.value, range: { startMs, endMs: Math.min(endMs, startMs + 12_000) }, reviewToken, selection: reviewToken && sample ? {
      name: story?.name ?? sample.name, description: story?.description ?? sample.description,
      style: sample.plan.style, styleName: styles[sample.plan.style],
      hook: story?.hook, payoff: story?.payoff, beats: story?.beats.map(beat => beat.description) ?? [],
    } : null };
  },
});

nodeTools.register({
  name: "pickLyricMvPlan",
  description: "按用户在画布选中的画面故事生成完整预览。只读取节点上用户的实际选择，不接受替代方案。",
  parameters: z.strictObject({ reviewToken: z.uuid() }),
  async execute({ reviewToken }, { signal }) {
    signal?.throwIfAborted();
    if (!analysis.value) throw new Error("请先调用 prepareLyricMv 分析歌曲");
    if (busy.value) throw new Error("节点正在处理，请稍后重试");
    if (!chosenPlan.value) throw new Error("请先在画布选择画面故事");
    if (previewReview?.token !== reviewToken || previewReview.input !== previewReviewInput()) {
      throw new Error("预览内容已变化，请重新读取选段和故事后确认");
    }
    previewReview = undefined;
    rendering.value = true;
    try {
      const preview = await previewViaJob<Version>(storyPayload(), signal);
      version.value = preview;
      setPreview(preview.output);
      return { output: preview.output, versionId: preview.versionId, durationMs: preview.durationMs, scenes: preview.scenes?.length ?? 0 };
    } finally {
      rendering.value = false;
    }
  },
});

// 画面故事：每个方案有自己的主角、场景与动作，换一批会避开已看过的故事。
const styleNames: Record<string, string> = { pixel: "像素叙事", paper: "纸偶剧场", editorial: "杂志排印", neon: "霓虹光轨",
  "swiss-editorial": "瑞士编辑", "risograph-print": "孔版印刷", "editorial-collage": "杂志拼贴",
  "one-line": "一笔线描", "comic-pop": "漫画分格", "crayon-storybook": "蜡笔绘本",
  "cinematic-title": "电影片头", blueprint: "蓝图" };
const styles = styleNames;
const chosenPlan = shallowRef<Sample>();
const shownStories = ref<{ name: string; description: string; style?: string }[]>([]);
const samples = ref<Sample[]>([]);
const sampling = ref(false);
const searchingLyric = ref(false);
const sampleReleases: (() => void)[] = [];
let sampleGeneration = 0;
function releaseSampleUrls() {
  sampleGeneration++;
  for (const release of sampleReleases.splice(0)) release();
}
onScopeDispose(releaseSampleUrls);

// 用预览接口按 3 秒区间渲染样品，四个并行跑，先到的先出画面。

// 预览与样片渲染可能超过浏览器单请求上限，统一走任务式接口。
async function previewViaJob<T>(payload: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const job = await request<{ jobId: string }>("previewStart", { input: payload }, signal);
  const deadlineAt = Date.now() + 240_000;
  for (;;) {
    signal?.throwIfAborted();
    const state = await request<{ status: string; result?: T; message?: string }>("previewResult", { jobId: job.jobId }, signal);
    if (state.status === "done" && state.result) return state.result;
    if (state.status === "error") throw new Error(state.message || "渲染失败");
    if (Date.now() > deadlineAt) throw new Error("渲染超时，请重试");
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
}

async function renderSamples(list: Plan[], tag: string, signal?: AbortSignal) {
  releaseSampleUrls();
  const generation = sampleGeneration;
  const workspaceFiles = files.getWorkspaceFiles();
  const sampleSource = source.value;
  const selection = range.value;
  const sampleStart = Math.max(selection.startMs, Math.min(list[0]?.example?.startMs ?? selection.startMs, selection.endMs - 3000));
  const sampleRange = { startMs: sampleStart, endMs: Math.min(sampleStart + 3000, selection.endMs) };
  samples.value = list.map(plan => ({ key: `${tag}-${plan.id}`, plan, name: plan.name, description: plan.description, url: "", pending: true }));
  await Promise.all(samples.value.map(async sample => {
    try {
      const preview = await previewViaJob<Version>({
        ...sampleSource, range: sampleRange, style: sample.plan.style,
        ...(sample.plan.storyPlan ? { storyPlan: sample.plan.storyPlan, storyRange: sample.plan.storyRange } : { treatment: sample.plan.treatment }),
      }, signal);
      if (generation !== sampleGeneration || signal?.aborted) return;
      const handle = workspaceFiles.acquireUrl?.(preview.output, "video/mp4");
      if (handle) sampleReleases.push(() => handle.release());
      const content = handle ? undefined : await workspaceFiles.read(preview.output);
      if (generation !== sampleGeneration || signal?.aborted) return;
      const url = handle ? await handle.url : URL.createObjectURL(new Blob([content!], { type: "video/mp4" }));
      if (!handle) sampleReleases.push(() => URL.revokeObjectURL(url));
      if (generation !== sampleGeneration || signal?.aborted) return;
      samples.value = samples.value.map(item => item.key === sample.key
        ? { ...item, pending: false, url }
        : item);
    } catch {
      if (generation !== sampleGeneration) return;
      samples.value = samples.value.map(item => item.key === sample.key ? { ...item, pending: false } : item);
    }
  }));
}

async function sampleStylesWithSignal(signal?: AbortSignal) {
  signal?.throwIfAborted();
  resetStyle();
  sampling.value = true;
  try {
    const list = await loadPlans(signal);
    signal?.throwIfAborted();
    shownStories.value = [...shownStories.value, ...list.map(plan => ({ name: plan.name, description: plan.description, style: plan.style }))].slice(-24);
    await renderSamples(list, "story", signal);
    signal?.throwIfAborted();
    if (!samples.value.some(item => item.url)) throw new Error("故事样片生成失败，请重试");
  } finally {
    sampling.value = false;
  }
}

function sampleStyles() {
  if (busy.value || !audioPath.value || !analysis.value) return;
  error.value = "";
  void sampleStylesWithSignal().catch(failure => {
    error.value = failure instanceof Error ? failure.message : "故事样片生成失败";
  });
}

function resetStyle() {
  releaseSampleUrls();
  chosenPlan.value = undefined;
  samples.value = [];
}

// 点选样片即选定这套画面故事，后续预览和导出都基于它。
function pickSample(sample: Sample) {
  if (busy.value || !sample.url) return;
  chosenPlan.value = sample;
}

// 样品放大：74px 缩略图看不出动效细节，放大后再决定选不选。
const samplePreviewOpen = ref(false);
const samplePreview = shallowRef<Sample>();
function openSamplePreview(item: Sample) {
  if (!item.url) return;
  samplePreview.value = item;
  samplePreviewOpen.value = true;
}
function pickSamplePreviewed() {
  const preview = samplePreview.value;
  if (!preview) return;
  samplePreviewOpen.value = false;
  // 第一轮只落到「选中」，仍要用户按下方确认按钮；第二轮才直接选定表现方式。
  pickSample(preview);
}

// AI 找歌词：按歌名查候选，选定后把时间码填进编辑器由用户确认。
const lyricQuery = ref("");
const lyricCandidates = shallowRef<{ id: string; title: string; artist: string; durationMs: number; syncedLyrics: string }[]>([]);
const lyricPickerOpen = ref(false);
nodeTools.register({
  name: "searchLyricMvLyrics",
  description: "按已知歌名和可选歌手搜索带时码的歌词，把匹配结果展示在当前歌词 MV 节点上供用户选择。",
  parameters: z.strictObject({ query: z.string().trim().min(1).max(200) }),
  async execute({ query }, { signal }) {
    if (!audioPath.value || !analysis.value) throw new Error("请先绑定并分析歌曲");
    if (searchingLyric.value) throw new Error("正在查找歌词，请稍后重试");
    lyricQuery.value = query;
    const candidates = await loadLyricCandidates(query, signal);
    return { candidates: candidates.map(({ id, title, artist, durationMs }) => ({ id, title, artist, durationMs })) };
  },
});

async function loadLyricCandidates(query: string, signal?: AbortSignal) {
  searchingLyric.value = true;
  lyricCandidates.value = [];
  try {
    const result = await request<{ candidates: typeof lyricCandidates.value }>("searchLyrics", { directory: workspaceDirectory.value, query, durationMs: analysis.value?.durationMs }, signal);
    signal?.throwIfAborted();
    lyricCandidates.value = result.candidates;
    lyricPickerOpen.value = true;
    error.value = result.candidates.length ? "" : "没有找到带时间码的歌词，可以换个歌名或手动粘贴";
    return result.candidates;
  } finally {
    searchingLyric.value = false;
  }
}

async function searchLyrics() {
  const query = lyricQuery.value.trim();
  if (!query) { lyricPickerOpen.value = true; return; }
  if (searchingLyric.value) return;
  try {
    await loadLyricCandidates(query);
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : "歌词搜索失败";
  }
}

function useCandidate(candidate: { syncedLyrics: string }) {
  lyricDraft.value = candidate.syncedLyrics;
  uploadedLrcPath.value = undefined;
  lyricPickerOpen.value = false;
  ElMessage.success(`已填入 ${parseTimedLyrics(candidate.syncedLyrics).length} 句歌词`);
  // 歌词变化后重新分析，让出片校验看到带时间码的歌词。
  void reanalyzeAfterLyric();
}

// 补完歌词后刷新分析结果（选段与歌词状态都来自 analyze）。
async function reanalyzeAfterLyric() {
  if (!audioPath.value || analyzing.value) return;
  analyzing.value = true;
  try {
    analysis.value = await request<Analysis>("analyze", source.value);
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : "歌词已填入，但刷新分析失败";
  } finally {
    analyzing.value = false;
  }
}

// 让服务端按歌词意境生成 4 个画面故事；prior 让「换一批」避开已看过的故事。
async function loadPlans(signal?: AbortSignal) {
  if (!audioPath.value || !analysis.value) return [] as Plan[];
  proposing.value = true;
  try {
    const prior = shownStories.value.slice(-12);
    const input = { ...source.value, range: range.value, story: true, ...(prior.length ? { prior } : {}) };
    // 生成可能超过浏览器 60 秒上限，所以先领任务再轮询。
    const job = await request<{ jobId: string }>("proposeStart", { input }, signal);
    const deadlineAt = Date.now() + 180_000;
    for (;;) {
      signal?.throwIfAborted();
      const state = await request<{ status: string; result?: { plans: Plan[] }; message?: string }>("proposeResult", { jobId: job.jobId }, signal);
      if (state.status === "done" && state.result) {
        plans.value = state.result.plans;
        return state.result.plans;
      }
      if (state.status === "error") throw new Error(state.message || "故事生成失败");
      if (Date.now() > deadlineAt) throw new Error("故事生成超时，请重试");
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  } finally {
    proposing.value = false;
  }
}

function storyPayload() {
  const plan = chosenPlan.value?.plan;
  if (!plan?.storyPlan) return { ...source.value, range: range.value, style: plan?.style };
  return { ...source.value, range: range.value, style: plan.style, storyPlan: plan.storyPlan, storyRange: plan.storyRange };
}

function renderPreview() {
  const plan = chosenPlan.value?.plan;
  if (!plan || !analysis.value) return;
  void run(
    signal => previewViaJob<Version>(storyPayload(), signal),
    () => { rendering.value = true; },
    "正在渲染预览…",
    value => { version.value = value; setPreview(value.output); },
  );
}

function setPreview(path: string) {
  nodeState.value.lyricMvVersionId = version.value?.versionId;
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

// 导出完成后记录产物路径，供「打开所在文件夹」直接定位。
const exportedPath = ref("");

function exportSelection() {
  const current = version.value;
  if (!current) return;
  void run(
    signal => request<Version>("export", { directory: workspaceDirectory.value, versionId: current.versionId }, signal),
    () => { exporting.value = true; },
    "正在导出完整选段…",
    value => {
      version.value = value;
      setPreview(value.output);
      exportedPath.value = value.output;
      ElMessage.success("已导出完整选段");
    },
  );
}

async function revealExport() {
  const path = exportedPath.value || version.value?.output;
  if (!path) return;
  try {
    await files.getWorkspaceFiles().reveal?.(path);
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : "打开所在文件夹失败";
  }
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
  .lyricStatus { color: var(--el-text-color-placeholder); font-size: 11.5px; }
  .audioName { max-width: 220px; overflow: hidden; color: var(--el-text-color-regular); font-size: 12px; white-space: nowrap; text-overflow: ellipsis; }

  .badge {
    padding: 1px 6px;
    color: var(--el-color-primary);
    font-size: 11px;
    background: var(--el-color-primary-light-9);
    border-radius: var(--ui-radius-small);
  }

  .sampleGrid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
  .sampleCard {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px;
    border: 1px solid transparent;
    border-radius: var(--ui-radius);

    &.on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
    strong { font-size: 12px; }
    small { color: var(--el-text-color-placeholder); font-size: 11px; line-height: 1.4; }
    .storyStyle { color: var(--el-color-primary); font-size: 10.5px; }
  }

  // 放大入口压在看片按钮右上角，避免遮挡点选区域。
  .sampleZoom {
    position: absolute;
    top: 9px;
    right: 9px;
    width: 22px;
    height: 22px;
    color: #fff;
    background: rgba(0, 0, 0, 0.45);
    border: 0;

    &:hover { background: rgba(0, 0, 0, 0.65); }
  }

  .songPlayer { margin-bottom: 8px; }


  // 3 秒样品直接播放大片，动效差异一眼可见。
  .samplePick {
    display: grid;
    place-items: center;
    height: 74px;
    overflow: hidden;
    padding: 0;
    color: inherit;
    font: inherit;
    background: var(--el-fill-color-lighter);
    border: 0;
    border-radius: var(--ui-radius-small);
    cursor: pointer;
  }

  .sampleVideo { width: 100%; height: 100%; object-fit: cover; }
  .sampleLoading { color: var(--el-text-color-placeholder); font-size: 11px; }

  .searchRow { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
  .candidateList { display: flex; flex-direction: column; gap: 2px; max-height: 300px; overflow-y: auto; }
  .candidateRow {
    display: flex;
    gap: 8px;
    align-items: baseline;
    padding: 6px 8px;
    color: inherit;
    font: inherit;
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--ui-radius-small);
    cursor: pointer;

    &:hover { background: var(--el-fill-color-light); }
    strong { font-size: 12.5px; }
    span { color: var(--el-text-color-regular); font-size: 11.5px; }
    em { margin-inline-start: auto; color: var(--el-text-color-placeholder); font-size: 11px; font-style: normal; }
  }

  .footer { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .statusText { color: var(--el-text-color-placeholder); font-size: 11.5px; }
  .errorText { color: var(--el-color-danger); font-size: 11.5px; overflow-wrap: anywhere; }
  .warnText { color: var(--el-color-warning); font-size: 11.5px; overflow-wrap: anywhere; }
}
</style>