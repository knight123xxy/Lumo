<template>
  <section class="lyricMvEditor" :aria-label="translate('歌词 MV')">
    <header class="editorHead">
      <h3>{{ translate("歌词 MV") }}</h3>
      <el-button text size="small" :disabled="busy" @click="emit('close')">{{ translate("关闭") }}</el-button>
    </header>

    <div class="editorBody">
      <section class="step">
        <h4>{{ translate("1 · 选择歌曲") }}</h4>
        <div class="audioRow">
          <el-select v-model="audioPath" :placeholder="translate('选择项目内的音频')" size="small" :disabled="busy" class="audioSelect">
            <el-option v-for="item in audioOptions" :key="item.path" :label="item.name" :value="item.path" />
          </el-select>
          <el-button size="small" :disabled="busy || !audioPath" @click="loadAnalysis">{{ translate("分析") }}</el-button>
        </div>
        <p v-if="!audioOptions.length" class="hint">{{ translate("项目内还没有音频，先在媒体池上传歌曲。") }}</p>
        <p v-else-if="lyricsMissing" class="hint">{{ translate("这首歌没有歌词，可以只出风格背景，或改用带时码的歌词。") }}</p>
      </section>

      <section v-if="analysis" class="step">
        <h4>{{ translate("2 · 选段") }}</h4>
        <div class="rangeRow">
          <span class="rangeValue">{{ formatMs(range.startMs) }} → {{ formatMs(range.endMs) }}</span>
          <span v-if="analysis.rangeSource === 'suggested'" class="badge">{{ translate("推荐片段") }}</span>
          <span class="rangeValue">{{ translate("时长") }} {{ formatMs(range.endMs - range.startMs) }}</span>
        </div>
        <el-slider v-model="rangeStartSeconds" :min="0" :max="maxStartSeconds" :step="0.5" :disabled="busy" @change="applyRangeStart" />
        <el-slider v-model="rangeLengthSeconds" :min="3" :max="15" :step="0.5" :disabled="busy" @change="applyRangeLength" />
        <p class="hint">{{ translate("预览最多 12 秒，导出会覆盖整个选段。") }}</p>
        <el-button type="primary" size="small" :loading="proposing" :disabled="busy" @click="loadPlans">{{ translate("生成创意方案") }}</el-button>
      </section>

      <section v-if="plans.length" class="step">
        <h4>{{ translate("3 · 选择方案") }}</h4>
        <div class="planGrid">
          <button v-for="plan in plans" :key="plan.id" class="planCard" type="button" :class="{ on: activePlan?.id === plan.id }" :disabled="busy" @click="activePlan = plan">
            <strong>{{ plan.name }}</strong>
            <span class="planStyle">{{ styleLabels[plan.style] ?? plan.style }}</span>
            <span class="planDesc">{{ plan.description }}</span>
            <em v-if="plan.example?.text" class="planLyric">{{ plan.example.text }}</em>
          </button>
        </div>
        <el-button type="primary" size="small" :loading="rendering" :disabled="!activePlan || busy" @click="renderPreview">{{ translate("生成有声预览") }}</el-button>
      </section>

      <section v-if="version" class="step">
        <h4>{{ translate("4 · 预览与修改") }}</h4>
        <video v-if="previewUrl" class="previewVideo" :src="previewUrl" controls playsinline />
        <p class="hint">{{ translate("点击画面里的歌词场景可直接改词，改完生成新版本。") }}</p>
        <div class="sceneList">
          <div v-for="scene in version.scenes ?? []" :key="scene.id" class="sceneRow" :class="{ on: editingScene?.id === scene.id }">
            <span class="sceneTime">{{ formatMs(scene.startMs) }}</span>
            <button class="sceneText" type="button" :disabled="busy" @click="startEdit(scene)">
              {{ scene.text || translate("（无歌词）") }}
            </button>
          </div>
        </div>
        <div v-if="editingScene" class="editRow">
          <el-input v-model="editingText" size="small" :maxlength="2000" :placeholder="translate('这一段要显示的歌词')" @keyup.enter="submitEdit" />
          <el-button size="small" :disabled="busy" @click="editingScene = undefined">{{ translate("取消") }}</el-button>
          <el-button type="primary" size="small" :loading="editing" :disabled="busy" @click="submitEdit">{{ translate("保存并重新预览") }}</el-button>
        </div>
        <el-button type="primary" size="small" :loading="exporting" :disabled="busy" @click="exportSelection">{{ translate("导出完整选段 MP4") }}</el-button>
        <p v-if="exportPath" class="hint">{{ translate("已导出") }}：{{ exportPath }}</p>
      </section>

      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="status" class="hint" role="status">{{ status }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElInput, ElMessage, ElOption, ElSelect, ElSlider } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import {
  analyzeLyricMvSong, editLyricMvScene, exportLyricMvSelection, formatMs, proposeLyricMvPlans,
  renderLyricMvPreview, type LyricMvAnalysis, type LyricMvPlan, type LyricMvScene, type LyricMvStyle, type LyricMvVersion,
} from "@/lib/lyricMv";

const props = defineProps<{ directory: string }>();
const emit = defineEmits<{ close: []; busy: [value: boolean] }>();

const styleLabels: Record<string, string> = { pixel: "像素", paper: "纸偶", editorial: "编辑排版", neon: "霓虹" };
const audioOptions = shallowRef<{ name: string; path: string }[]>([]);
const audioPath = ref("");
const lrcAvailable = shallowRef<{ audio: string; lrc: string }[]>([]);
const analysis = shallowRef<LyricMvAnalysis>();
const plans = shallowRef<LyricMvPlan[]>([]);
const activePlan = shallowRef<LyricMvPlan>();
const version = shallowRef<LyricMvVersion>();
const previewUrl = ref("");
const exportPath = ref("");
const editingScene = shallowRef<LyricMvScene>();
const editingText = ref("");
const error = ref("");
const status = ref("");
const loading = ref(false), proposing = ref(false), rendering = ref(false), editing = ref(false), exporting = ref(false);
const busy = computed(() => loading.value || proposing.value || rendering.value || editing.value || exporting.value);
let controller: AbortController | undefined;
const lifetime = new AbortController();
onScopeDispose(() => { lifetime.abort(); controller?.abort(); });
watch(busy, value => emit("busy", value), { immediate: true });

// 选段用毫秒对外、用秒给滑块，避免 0.5s 步进浮点漂移。
const range = ref({ startMs: 0, endMs: 12_000 });
const maxStartSeconds = computed(() => Math.max(0, ((analysis.value?.durationMs ?? 0) - 3_000) / 1000));
const rangeStartSeconds = computed(() => range.value.startMs / 1000);
const rangeLengthSeconds = computed(() => (range.value.endMs - range.value.startMs) / 1000);
const lyricsMissing = computed(() => analysis.value?.lyricsStatus === "missing");

function applyRangeStart(value: number | number[]) {
  const start = Math.round(Number(value) * 1000);
  const length = range.value.endMs - range.value.startMs;
  range.value = { startMs: start, endMs: start + length };
}
function applyRangeLength(value: number | number[]) {
  const length = Math.round(Number(value) * 1000);
  range.value = { startMs: range.value.startMs, endMs: range.value.startMs + length };
}

async function run<T>(task: (signal: AbortSignal) => Promise<T>, start: () => void, label: string, done: (value: T) => void) {
  controller?.abort();
  const request = controller = new AbortController();
  start();
  error.value = "";
  status.value = label;
  try {
    const value = await task(request.signal);
    if (!request.signal.aborted) done(value);
  } catch (failure) {
    if (!request.signal.aborted) error.value = failure instanceof Error ? failure.message : translate("操作失败");
  } finally {
    if (!request.signal.aborted) status.value = "";
    loading.value = proposing.value = rendering.value = editing.value = exporting.value = false;
  }
}

// 列出项目里的音频，供选歌；同时把第一个作为默认值。
watch(() => props.directory, async (directory, _, cleanup) => {
  const request = new AbortController();
  cleanup(() => request.abort());
  audioOptions.value = [];
  audioPath.value = "";
  try {
    const files = useWorkspaceFiles(directory);
    const { entries } = await files.list("assets", request.signal);
    const found: { name: string; path: string }[] = [];
    const lrcNames = new Set<string>();
    for (const entry of entries) {
      if (entry.type !== "file") continue;
      if (/\.lrc$/i.test(entry.name)) lrcNames.add(entry.path.replace(/\.lrc$/i, "").toLowerCase());
      else if (/\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i.test(entry.name)) found.push({ name: entry.name, path: entry.path });
    }
    if (!request.signal.aborted) {
      audioOptions.value = found;
      audioPath.value = found[0]?.path ?? "";
      // 同名 .lrc 自动带上，省得用户每次手动指定歌词文件。
      lrcAvailable.value = found.map(item => ({ audio: item.path.toLowerCase().replace(/\.[^.]+$/, ""), lrc: `${item.path.replace(/\.[^.]+$/, "")}.lrc` }))
        .filter(item => lrcNames.has(item.audio));
    }
  } catch { /* assets 目录不存在时保持空列表，由界面提示先上传。 */ }
}, { immediate: true });

// 当前音频若存在同名 LRC 就一起提交，否则按无歌词处理。
const matchedLrc = computed(() => lrcAvailable.value.find(item => item.lrc.startsWith(audioPath.value.replace(/\.[^.]+$/, "")))?.lrc);

// 所有请求共用一个素材对象，防止个别请求漏带歌词来源。
const musicSource = computed(() => ({ directory: props.directory, audioPath: audioPath.value, lrcPath: matchedLrc.value }));

function loadAnalysis() {
  if (!audioPath.value) return;
  void run(
    signal => analyzeLyricMvSong(musicSource.value, undefined, { signal }),
    () => { loading.value = true; plans.value = []; version.value = undefined; previewUrl.value = ""; },
    translate("正在分析歌曲…"),
    value => {
      analysis.value = value;
      range.value = { startMs: value.range.startMs, endMs: value.range.endMs };
    },
  );
}

function loadPlans() {
  if (!analysis.value) return;
  void run(
    signal => proposeLyricMvPlans(musicSource.value, range.value, undefined, 0, { signal }),
    () => { proposing.value = true; version.value = undefined; },
    translate("正在生成方案…"),
    value => { plans.value = value.plans; activePlan.value = value.plans[0]; },
  );
}

function renderPreview() {
  const plan = activePlan.value;
  if (!plan) return;
  void run(
    signal => renderLyricMvPreview(musicSource.value, range.value, { style: plan.style, treatment: plan.treatment }, { signal }),
    () => { rendering.value = true; exportPath.value = ""; },
    translate("正在渲染预览…"),
    value => { version.value = value; void loadPreviewUrl(value.output); },
  );
}

// 预览产物是项目内相对路径，经工作区取到可播放 URL。
async function loadPreviewUrl(path: string) {
  try {
    const handle = useWorkspaceFiles(props.directory).acquireUrl(path, "video/mp4");
    previewUrl.value = await handle.url;
  } catch { previewUrl.value = ""; }
}

function startEdit(scene: LyricMvScene) {
  editingScene.value = scene;
  editingText.value = scene.text;
}

function submitEdit() {
  const scene = editingScene.value, current = version.value;
  if (!scene || !current) return;
  void run(
    signal => editLyricMvScene(props.directory, current.versionId, scene.id, editingText.value, { signal }),
    () => { editing.value = true; },
    translate("正在保存并重新预览…"),
    value => { version.value = value; editingScene.value = undefined; void loadPreviewUrl(value.output); },
  );
}

function exportSelection() {
  const current = version.value;
  if (!current) return;
  void run(
    signal => exportLyricMvSelection(props.directory, current.versionId, { signal }),
    () => { exporting.value = true; },
    translate("正在导出完整选段…"),
    value => {
      exportPath.value = value.output;
      ElMessage.success(translate("已导出完整选段"));
    },
  );
}
</script>

<style scoped lang="scss">
.lyricMvEditor {
  display: flex;
  flex-direction: column;
  width: min(520px, calc(100vw - 32px));
  max-height: calc(100vh - 120px);
  color: var(--el-text-color-primary);
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color);
  border-radius: var(--ui-radius-large);

  .editorHead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 14px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    h3 { margin: 0; font-size: 14px; font-weight: 600; }
  }

  .editorBody { display: flex; flex-direction: column; gap: 14px; padding: 14px; overflow-y: auto; }
  .step { display: flex; flex-direction: column; gap: 8px; }
  .step h4 { margin: 0; color: var(--el-text-color-regular); font-size: 12.5px; font-weight: 600; }

  .audioRow, .rangeRow, .editRow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .audioSelect { flex: 1; min-width: 160px; }
  .rangeValue { color: var(--el-text-color-regular); font-size: 12px; font-variant-numeric: tabular-nums; }

  .badge {
    padding: 1px 6px;
    color: var(--color-accent);
    font-size: 11px;
    background: var(--el-color-primary-light-9);
    border-radius: var(--ui-radius-small);
  }

  .hint { margin: 0; color: var(--el-text-color-placeholder); font-size: 11.5px; line-height: 1.6; }
  .error { margin: 0; color: var(--el-color-danger); font-size: 12px; overflow-wrap: anywhere; }

  .planGrid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .planCard {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 9px 10px;
    color: inherit;
    font: inherit;
    text-align: start;
    background: var(--el-fill-color-lighter);
    border: 1px solid transparent;
    border-radius: var(--ui-radius);
    cursor: pointer;

    &:hover:not(:disabled) { border-color: var(--el-border-color); }
    &.on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
    strong { font-size: 12.5px; }
  }

  .planStyle { color: var(--el-text-color-placeholder); font-size: 11px; }
  .planDesc { color: var(--el-text-color-regular); font-size: 11.5px; line-height: 1.5; }
  .planLyric { color: var(--el-text-color-secondary); font-size: 11.5px; font-style: normal; }

  .previewVideo { width: 100%; max-height: 300px; background: #000; border-radius: var(--ui-radius); }
  .sceneList { display: flex; flex-direction: column; gap: 2px; max-height: 180px; overflow-y: auto; }
  .sceneRow {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 3px 6px;
    border-radius: var(--ui-radius-small);

    &.on { background: var(--el-fill-color); }
  }

  .sceneTime { flex: 0 0 auto; color: var(--el-text-color-placeholder); font-size: 11px; font-variant-numeric: tabular-nums; }
  .sceneText {
    flex: 1;
    min-width: 0;
    padding: 2px 0;
    color: inherit;
    font: inherit;
    font-size: 12px;
    text-align: start;
    background: transparent;
    border: 0;
    cursor: pointer;

    &:hover:not(:disabled) { color: var(--el-color-primary); }
  }
}
</style>