<template>
  <div class="appStorePanel">
    <article v-if="detailRoute" class="caseDetail">
      <router-link class="caseBack" to="/home"><icon-chevron-left :size="16" aria-hidden="true" />{{ translate('返回案例列表') }}</router-link>
      <template v-if="lyricMvRoute">
        <header class="caseHeader">
          <h1>{{ translate('上传歌曲，做一支歌词 MV') }}</h1>
          <p>{{ translate('从歌曲出发，在画布上制作可编辑的歌词 MV。') }}</p>
        </header>
        <div class="caseLayout">
          <section class="caseMedia" :aria-label="translate('观看成片')">
            <video src="/cases/lyricMv.mp4" poster="/cases/lyricMv.jpg"
              controls playsinline preload="metadata" :aria-label="translate('歌词 MV 样片')" />
          </section>
          <section class="caseRequirements" :aria-label="translate('制作要求')">
            <dl>
              <div><dt>{{ translate('所需素材') }}</dt><dd>{{ translate('一首歌曲。歌词或 LRC 文件可选。') }}</dd></div>
              <div><dt>{{ translate('题材与风格') }}</dt><dd>{{ translate('短段歌词 MV · 代码动效画面') }}</dd></div>
              <div><dt>{{ translate('可替换内容') }}</dt><dd>{{ translate('歌曲与选段、歌词、视觉风格与单场景文字') }}</dd></div>
            </dl>
            <div class="promoActions">
              <el-button type="primary" :disabled="disabled" @click="emit('startLyricMv')">{{ translate('应用') }}</el-button>
            </div>
          </section>
        </div>
      <dl class="caseProvenance">
          <div><dt>{{ translate('实际输出') }}</dt><dd>{{ translate('短段代码动效 MP4，可重开并继续编辑') }}</dd></div>
          <div><dt>{{ translate('素材出处') }}</dt><dd>{{ translate('纸偶剧场全曲 MV 的副歌段落') }}</dd></div>
          <div><dt>{{ translate('使用许可') }}</dt><dd>{{ translate('仅用于应用内展示，对外发布前需复核音源与歌词授权') }}</dd></div>
        </dl>
      </template>
      <template v-else-if="detailCase">
        <header class="caseHeader">
          <h1>{{ detailCase.name }}</h1>
          <p>{{ detailCase.summary }}</p>
        </header>
        <div class="caseLayout">
          <section class="caseMedia" :aria-label="translate('观看成片')">
            <video :key="casePreview" :src="casePreview" :poster="casePoster(detailCase.id)" :class="{ portrait: currentCase }"
              controls playsinline preload="metadata" :aria-label="translate('观看成片')" />
            <div v-if="currentCase?.id === 'vertical-beat'" class="caseThemes" role="group" :aria-label="translate('视觉主题')">
              <el-button :aria-pressed="!selectedTheme" @click="selectedTheme = undefined">{{ translate('原始样片') }}</el-button>
              <el-button v-for="theme in caseThemes" :key="theme.id" :aria-pressed="selectedTheme === theme.id"
                @click="selectedTheme = theme.id">{{ theme.name }}</el-button>
            </div>
          </section>
          <section class="caseRequirements" :aria-label="translate('制作要求')">
            <dl>
              <div><dt>{{ translate('题材与风格') }}</dt><dd>{{ detailCase.subject }} · {{ detailCase.style }}</dd></div>
              <div><dt>{{ translate('所需素材') }}</dt><dd>{{ detailCase.materials }}</dd></div>
              <div><dt>{{ translate('可替换内容') }}</dt><dd>{{ translate(replaceable[detailCase.id]) }}</dd></div>
              <div><dt>{{ translate('交付物') }}</dt><dd>{{ translate(deliverables[detailCase.id]) }}</dd></div>
            </dl>
            <template v-if="detailCase.id === productPromoCase.id">
              <p>{{ translate('样片由开场动效、功能录屏和结果展示组成。你可以先填写以下内容，也可以进入工作台后再补。') }}</p>
              <div class="promoFields">
                <label for="promoTitle">{{ translate('产品名（选填）') }}</label>
                <el-input id="promoTitle" v-model="promoTitle" :maxlength="100" :disabled="disabled" />
                <label for="promoSellingPoint">{{ translate('核心卖点（选填）') }}</label>
                <el-input id="promoSellingPoint" v-model="promoSellingPoint" :maxlength="200" :disabled="disabled" />
                <label for="promoRecording">{{ translate('录屏（选填）') }}</label>
                <input id="promoRecording" type="file" accept=".mp4,.mov,.webm,.m4v" :disabled="disabled" @change="selectPromoRecording" />
              </div>
              <div class="promoActions">
                <el-button type="primary" :disabled="disabled" @click="startPromo('canvas')">{{ translate('用同款制作') }}</el-button>
                <el-button :disabled="disabled" @click="startPromo('edit')">{{ translate('已有录屏，先剪一版') }}</el-button>
                <el-button text :disabled="disabled" @click="startPromo('example')">{{ translate('用示例素材试做') }}</el-button>
              </div>
            </template>
            <el-button v-else type="primary" :disabled="disabled" @click="startCase">{{ translate('用同款制作') }}</el-button>
          </section>
        </div>
        <dl class="caseProvenance">
          <div><dt>{{ translate('实际输出') }}</dt><dd>{{ detailCase.provenance.output }}</dd></div>
          <div><dt>{{ translate('适配版本') }}</dt><dd>{{ detailCase.provenance.version }}</dd></div>
          <div><dt>{{ translate('素材出处') }}</dt><dd>{{ detailCase.provenance.source }}</dd></div>
          <div><dt>{{ translate('使用许可') }}</dt><dd>{{ detailCase.provenance.license }}</dd></div>
        </dl>
      </template>
      <template v-else-if="currentPipeline">
        <router-link class="caseBack" to="/home"><icon-chevron-left :size="16" aria-hidden="true" />{{ translate('返回案例列表') }}</router-link>
        <header class="caseHeader">
          <h1>{{ currentPipeline.name }}</h1>
          <p>{{ currentPipeline.summary }}</p>
        </header>
        <div class="caseLayout">
          <section class="caseMedia" :aria-label="translate('创作流水线')">
            <video :key="pipelineCovers[currentPipeline.slug]" :src="pipelineCovers[currentPipeline.slug]"
              autoplay loop muted playsinline :aria-label="translate('创作流水线')" />
          </section>
          <section class="caseRequirements" :aria-label="translate('创作要求')">
            <dl>
              <div><dt>{{ translate('流程阶段') }}</dt><dd>{{ currentPipeline.stages.length }} {{ translate('个阶段') }}</dd></div>
              <div><dt>{{ translate('适合题材') }}</dt><dd>{{ currentPipeline.summary }}</dd></div>
            </dl>
            <el-button type="primary" :disabled="disabled" @click="startPipelineDetail">{{ translate('用同款制作') }}</el-button>
          </section>
        </div>
        <section class="pipelineStages" :aria-label="translate('阶段')">
          <h2>{{ translate('阶段') }} <em>{{ currentPipeline.stages.length }}</em></h2>
          <ol>
            <li v-for="(stage, index) in currentPipeline.stages" :key="stage.name">
              <span class="stageIndex">{{ String(index + 1).padStart(2, '0') }}</span>
              <div><strong>{{ stage.name }}</strong><p>{{ stage.detail }}</p></div>
            </li>
          </ol>
        </section>
      </template>
      <p v-else>{{ translate('未找到案例') }}</p>
    </article>
    <template v-else>
    <p v-if="marketOffline" class="marketOffline">{{ translate('离线，展示随包内容') }}</p>
    <section class="storeSection" aria-labelledby="videoCodingTitle">
      <div class="sectionHeader"><h2 id="videoCodingTitle">Video Coding</h2></div>
      <div class="caseGrid">
        <router-link class="caseCard" :to="{ name: 'marketCase', params: { caseId: 'lyricMv' } }">
          <div class="caseCardText">
            <div class="caseCardHeading"><strong>{{ translate('上传歌曲，做一支歌词 MV') }}</strong></div>
            <p>{{ translate('一首歌曲。歌词或 LRC 文件可选。') }}</p>
          </div>
        </router-link>
      </div>
    </section>
    <section v-for="group in caseGroups" :key="group.title" class="storeSection">
      <div class="sectionHeader"><h2>{{ translate(group.title) }}</h2></div>
      <div class="caseGrid">
        <router-link v-for="item in group.items" :key="item.id" class="caseCard" :to="{ name: 'marketCase', params: { caseId: item.id } }">
          <div class="caseCover"><img :src="casePoster(item.id)" alt="" decoding="async" /></div>
          <div class="caseCardText">
            <div class="caseCardHeading"><strong>{{ item.id === productPromoCase.id && item.name === productPromoCase.name ? translate('用产品录屏做一条动效宣传片') : item.name }}</strong><span v-if="item.id === productPromoCase.id">Video Coding</span><span v-else-if="item.id === 'vertical-beat'">{{ translate('模板') }}</span></div>
            <p>{{ item.summary }}</p>
          </div>
        </router-link>
      </div>
    </section>

    <section class="storeSection" aria-labelledby="pipelineTitle">
      <div class="sectionHeader">
        <h2 id="pipelineTitle">{{ translate('创作流水线') }}</h2>
        <button class="viewAll" type="button" @click="expandedPipelines = !expandedPipelines">
          {{ expandedPipelines ? translate('收起') : translate('查看全部') }}<icon-chevron-right :size="15" aria-hidden="true" />
        </button>
      </div>
      <div class="appList">
        <router-link v-for="pipeline in visiblePipelines" :key="pipeline.slug" class="appRow" :class="{ disabled }"
          :aria-disabled="disabled || undefined" :tabindex="disabled ? -1 : undefined"
          :to="disabled ? '' : { name: 'pipelineDetail', params: { pipelineSlug: pipeline.slug } }">
          <span class="appIcon"><img :src="pipelineCovers[pipeline.slug]" :alt="pipeline.name" loading="lazy" decoding="async" /></span>
          <span class="appText">
            <strong>{{ pipeline.name }}</strong>
            <span class="appDesc">{{ pipeline.summary }}</span>
          </span>
          <icon-chevron-right class="appChevron" :size="17" aria-hidden="true" />
        </router-link>
      </div>
    </section>

    <section class="storeSection" aria-labelledby="installedTitle">
      <div class="sectionHeader">
        <h2 id="installedTitle">{{ translate('我的技能') }}</h2>
        <button class="viewAll" type="button" @click="emit('manage')">{{ translate('管理插件') }}<icon-chevron-right :size="15" aria-hidden="true" /></button>
      </div>
      <p v-if="errorText" class="skillsError" role="alert">{{ errorText }}</p>
      <div v-if="skills.length" class="appList">
        <div v-for="skill in skills" :key="skill.name" class="appRow skillRow">
          <span class="appIcon"><icon-puzzle :size="20" aria-hidden="true" /></span>
          <span class="appText">
            <strong>{{ skill.displayName || skill.name }}<span v-if="skill.builtin" class="skillBadge">{{ translate('内置') }}</span><span v-if="!skill.enabled" class="skillBadge muted">{{ translate('已停用') }}</span></strong>
            <span class="appDesc">{{ skill.description || (skill.version ? `v${skill.version}` : translate('已安装技能')) }}</span>
          </span>
          <span class="skillActions">
            <el-switch :model-value="skill.enabled" size="small" :loading="busy(skill.name)" :disabled="busy(skill.name) || loading"
              :aria-label="translate(skill.enabled ? '停用技能' : '启用技能')" @update:model-value="value => void toggle(skill, Boolean(value))" />
            <el-button v-if="!skill.builtin" size="small" text type="danger" :loading="busy(skill.name)" :disabled="busy(skill.name) || loading"
              @click="remove(skill)">{{ translate('卸载') }}</el-button>
          </span>
        </div>
      </div>
      <p v-else-if="!loading" class="skillsEmpty">{{ translate('还没有安装技能包') }}</p>
      <p v-if="loading" class="skillsEmpty" role="status">{{ translate('正在读取技能…') }}</p>
    </section>


    </template>
    <el-dialog v-model="dialogVisible" :title="activePipeline ? `${translate('开始创作')} · ${activePipeline.name}` : translate('开始创作')" width="min(520px, calc(100vw - 32px))">
      <div class="startForm">
        <p v-if="activePipeline" class="startSummary">{{ activePipeline.summary }}</p>
        <label class="formLabel" for="pipelineTopic">{{ translate('这条片子的主题或素材说明') }}</label>
        <el-input id="pipelineTopic" v-model="topic" type="textarea" :autosize="{ minRows: 3, maxRows: 6 }" :maxlength="500" :placeholder="translate('例如：给一款降噪耳机做 60 秒产品片，主打通勤场景')" />
        <p class="startHint">{{ translate('会新建一个空项目，把这些要求交给 Agent 继续推进。') }}</p>
      </div>
      <template #footer>
        <el-button @click="dialogVisible = false">{{ translate('取消') }}</el-button>
        <el-button type="primary" :disabled="!topic.trim()" @click="start">{{ translate('新建项目并开始') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconChevronLeft, IconChevronRight, IconPuzzle } from "@tabler/icons-vue";
import http from "@/lib/http";
import { pipelineCatalog, type Pipeline } from "./pipelineCatalog";
import { useRoute } from "vue-router";
import { caseThemes, productPromoCase, projectCase, templateCatalog, type CaseThemeId, type TemplateStructure } from "@lumo/server/templateCatalog";
import { loadMarketCatalog, type MarketCase } from "@/lib/marketCatalog";

type InstalledSkill = { name: string; displayName: string; description: string; builtin: boolean; enabled: boolean; version: string };

const props = defineProps<{ disabled: boolean; active: boolean }>();
const emit = defineEmits<{
  start: [request: { name: string; summary: string; category: string; topic: string }];
  manage: [];
  openTemplate: [item: TemplateStructure, theme?: CaseThemeId];
  copyProjectCase: [];
  startLyricMv: [];
  createProductPromo: [request: { target: "canvas" | "edit" | "example"; title: string; sellingPoint: string; recording?: File }];
}>();

const route = useRoute();
// ACT: 阶段 1 清单远程化。远程失败时回退到上次缓存，再退到随包快照并标注离线。
const marketCases = ref<MarketCase[]>([]);
const marketOffline = ref(false);
const catalogCases = computed<MarketCase[]>(() => marketCases.value.length
  ? marketCases.value
  : [...templateCatalog, projectCase, productPromoCase].map(item => ({ ...item, listed: true }) as MarketCase));

async function loadCatalog() {
  const result = await loadMarketCatalog();
  marketCases.value = result.cases.filter(item => item.listed);
  marketOffline.value = result.offline;
}

const caseRoute = computed(() => route.name === "marketCase");
const lyricMvRoute = computed(() => caseRoute.value && route.params.caseId === "lyricMv");
// ACT: 创作流水线也走下级路由，与案例详情共用一套详情版式，不再弹窗。
const pipelineRoute = computed(() => route.name === "pipelineDetail");
const detailRoute = computed(() => caseRoute.value || pipelineRoute.value);
const currentPipeline = computed(() => pipelineCatalog.find(item => item.slug === route.params.pipelineSlug));
const currentCase = computed(() => catalogCases.value.find((item): item is Extract<MarketCase, TemplateStructure> =>
  item.id === route.params.caseId && (item.id !== "lumoPromo" && item.id !== "productPromo")));
const currentProjectCase = computed(() => catalogCases.value.find((item): item is Extract<MarketCase, { preview: string }> =>
  item.id === route.params.caseId && (item.id === "lumoPromo" || item.id === "productPromo")));
const detailCase = computed(() => currentCase.value ?? currentProjectCase.value);
const selectedTheme = ref<CaseThemeId>();
const casePreview = computed(() => currentProjectCase.value?.preview ?? `/cases/${selectedTheme.value ?? currentCase.value?.id}.mp4`);
const promoTitle = ref("");
const promoSellingPoint = ref("");
const promoRecording = ref<File>();
watch(() => route.params.caseId, () => {
  selectedTheme.value = undefined;
  promoTitle.value = "";
  promoSellingPoint.value = "";
  promoRecording.value = undefined;
});

function selectPromoRecording(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  promoRecording.value = undefined;
  if (!file) return;
  if (!file.size || !/\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
    input.value = "";
    ElMessage.error(translate("请选择有效的 MP4、MOV、WebM 或 M4V 录屏"));
    return;
  }
  promoRecording.value = file;
}

function startPromo(target: "canvas" | "edit" | "example") {
  emit("createProductPromo", { target, title: promoTitle.value.trim(), sellingPoint: promoSellingPoint.value.trim(), recording: promoRecording.value });
}

// ACT: 分组按清单内容筛，运营改上下架后列表随之变化，不需要发版。
const caseGroups = computed(() => [
  { title: "产品宣传", items: catalogCases.value.filter(item => ["productPromo", "lumoPromo", "product-three", "vertical-beat"].includes(item.id)) },
  { title: "知识讲解", items: catalogCases.value.filter(item => item.id === "knowledge-qa") },
  { title: "数据播报", items: catalogCases.value.filter(item => item.id === "data-brief") },
]);
const replaceable = {
  productPromo: "标题、副标题、结尾文案、操作录屏和结果录屏",
  lumoPromo: "时间线里的录屏、片头片尾和节奏音轨",
  "vertical-beat": "标题、文案、录屏、结果素材与视觉主题",
  "product-three": "卖点文案、产品录屏、结果素材与视觉主题",
  "knowledge-qa": "提问、解答文案、示例素材与视觉主题",
  "data-brief": "数据文案、图表素材、结论与视觉主题",
};
const deliverables = {
  productPromo: "可重开的画布动效工程及可发送到剪辑的 MP4",
  lumoPromo: "含示例素材的独立可编辑剪辑工程",
  "vertical-beat": "竖屏 MP4 及当前项目中的剪辑片段",
  "product-three": "竖屏 MP4 及当前项目中的剪辑片段",
  "knowledge-qa": "竖屏 MP4 及当前项目中的剪辑片段",
  "data-brief": "竖屏 MP4 及当前项目中的剪辑片段",
};
function casePoster(id: string) {
  return `/cases/${id.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())}.jpg`;
}
function startCase() {
  if (currentCase.value) emit("openTemplate", currentCase.value, selectedTheme.value);
  else if (currentProjectCase.value?.id === projectCase.id) emit("copyProjectCase");
}

// 流水线封面图（gpt-image 预生成，存于 public/covers/），按 slug 映射。
const pipelineCovers: Record<string, string> = {
  "animated-explainer": "/covers/animated-explainer.png",
  "animation": "/covers/animation.png",
  "avatar-spokesperson": "/covers/avatar-spokesperson.png",
  "character-animation": "/covers/character-animation.png",
  "cinematic": "/covers/cinematic.png",
  "clip-factory": "/covers/clip-factory.png",
  "hybrid": "/covers/hybrid.png",
  "localization-dub": "/covers/localization-dub.png",
  "podcast-repurpose": "/covers/podcast-repurpose.png",
  "screen-demo": "/covers/screen-demo.png",
  "talking-head": "/covers/talking-head.png",
};

const expandedPipelines = ref(false);
const visiblePipelines = computed(() => expandedPipelines.value ? pipelineCatalog : pipelineCatalog.slice(0, 6));

const skills = ref<InstalledSkill[]>([]);
const loading = ref(false);
const pending = ref<Set<string>>(new Set());
const errorText = ref("");
const dialogVisible = ref(false);
const activePipeline = ref<Pipeline | null>(null);
const topic = ref("");
let loaded = false;

const busy = (name: string) => pending.value.has(name);
function mark(name: string, on: boolean) {
  const next = new Set(pending.value);
  if (on) next.add(name); else next.delete(name);
  pending.value = next;
}
const describe = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

async function toggle(skill: InstalledSkill, enabled: boolean) {
  if (busy(skill.name) || skill.enabled === enabled) return;
  mark(skill.name, true);
  try {
    await http({ method: "PUT", url: "/api/skills/setEnabled", data: { name: skill.name, enabled } });
    skill.enabled = enabled;
    ElMessage.success(enabled ? translate("已启用") : translate("已停用"));
  } catch (error) {
    ElMessage.error(describe(error, translate("操作失败")));
  } finally {
    mark(skill.name, false);
  }
}

async function remove(skill: InstalledSkill) {
  if (busy(skill.name)) return;
  const label = skill.displayName || skill.name;
  try {
    await ElMessageBox.confirm(
      translate("卸载") + `「${label}」？` + translate("卸载后需要重新安装才能使用。"),
      translate("卸载技能包"),
      { type: "warning", confirmButtonText: translate("卸载"), cancelButtonText: translate("取消") },
    );
  } catch {
    return;
  }
  mark(skill.name, true);
  try {
    await http({ method: "DELETE", url: "/api/skills/uninstall", data: { name: skill.name } });
    skills.value = skills.value.filter(item => item.name !== skill.name);
    ElMessage.success(translate("技能已卸载"));
  } catch (error) {
    ElMessage.error(describe(error, translate("卸载失败")));
  } finally {
    mark(skill.name, false);
  }
}

async function loadSkills() {
  if (loaded || loading.value) return;
  loading.value = true;
  errorText.value = "";
  try {
    skills.value = await http<InstalledSkill[]>({ method: "GET", url: "/api/skills/get" });
    loaded = true;
  } catch (error) {
    errorText.value = error instanceof Error && error.message ? error.message : translate("读取技能失败");
  } finally {
    loading.value = false;
  }
}

function startPipelineDetail() {
  const pipeline = currentPipeline.value;
  if (!pipeline) return;
  open(pipeline);
}

function open(pipeline: Pipeline) {
  activePipeline.value = pipeline;
  topic.value = "";
  dialogVisible.value = true;
}

function start() {
  const pipeline = activePipeline.value;
  const value = topic.value.trim();
  if (!pipeline || !value) return;
  dialogVisible.value = false;
  emit("start", { name: pipeline.name, summary: pipeline.summary, category: pipeline.category, topic: value });
}

watch(() => props.active, active => { if (active) { void loadSkills(); void loadCatalog(); } }, { immediate: true });
</script>

<style lang="scss" scoped>
.appStorePanel {
  --storeIconBg: #111111;
  display: flex;
  flex-direction: column;
  gap: clamp(36px, 5vh, 56px);
  max-width: 1240px;
  margin: 0 auto;
  padding: 8px 0 56px;

  .storeSection { display: flex; flex-direction: column; gap: 16px; }

  .sectionHeader {
    display: flex;
    gap: 16px;
    align-items: center;
    justify-content: space-between;

    h2 {
      margin: 0;
      color: var(--color-text);
      font-size: clamp(20px, 2vw, 25px);
      font-weight: 700;
      letter-spacing: -0.02em;
    }
  }

  .viewAll {
    display: inline-flex;
    flex-shrink: 0;
    gap: 2px;
    align-items: center;
    padding: 4px 2px;
    color: var(--color-text-3);
    font: inherit;
    font-size: 13px;
    background: transparent;
    border: 0;
    cursor: pointer;
    transition: color .15s ease;

    &:hover { color: var(--color-text); }
    &:focus-visible { outline: 2px solid var(--color-border-2); outline-offset: 2px; border-radius: 6px; }
    &:dir(rtl) svg { transform: scaleX(-1); }
  }

  .caseGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 232px), 1fr));
    gap: 16px;
  }

  .caseCard {
    max-width: 420px;
    min-width: 0;
    overflow: hidden;
    color: inherit;
    text-decoration: none;
    background: var(--el-bg-color-overlay);
    border: 1px solid var(--el-border-color-light);
    border-radius: 14px;

    &:hover, &:focus-visible { border-color: var(--el-color-primary); }
    .caseCover { aspect-ratio: 16 / 9; background: #15161a; }
    img { display: block; width: 100%; height: 100%; object-fit: contain; }
    .caseCardText { padding: 12px 14px 14px; }
    .caseCardHeading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 10px; }
    .caseCardHeading span { color: var(--el-text-color-secondary); font-size: 12px; }
    p { margin: 6px 0 0; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.5; }
  }

  // ---------- 列表 ----------
  .appList {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px 40px;

    @media (max-width: 900px) { grid-template-columns: minmax(0, 1fr); gap: 2px; }
  }

  .appRow {
    display: flex;
    gap: 14px;
    align-items: center;
    padding: 13px 12px;
    color: inherit;
    font: inherit;
    text-align: start;
    text-decoration: none;
    background: transparent;
    border: 0;
    border-radius: 12px;
    cursor: pointer;
    transition: background-color .15s ease;

    &:hover:not(.disabled) { background: var(--color-panel-2); }
    &:focus-visible { outline: 2px solid var(--color-border-2); outline-offset: 2px; }
    &.disabled { cursor: wait; opacity: .55; pointer-events: none; }

    .appIcon {
      display: grid;
      flex-shrink: 0;
      place-items: center;
      width: 48px;
      height: 48px;
      overflow: hidden;
      color: #fff;
      background: var(--storeIconBg);
      border-radius: 12px;

      img {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
    }

    .appText {
      display: flex;
      flex: 1;
      flex-direction: column;
      gap: 4px;
      min-width: 0;

      strong {
        display: flex;
        gap: 6px;
        align-items: center;
        overflow: hidden;
        color: var(--color-text);
        font-size: 15px;
        font-weight: 600;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
    }

    .appDesc {
      overflow: hidden;
      color: var(--color-text-3);
      font-size: 13px;
      line-height: 1.5;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .appChevron { flex-shrink: 0; color: var(--color-text-3); }
  }

  .skillRow { cursor: default; }
  .skillActions { display: flex; flex-shrink: 0; gap: 8px; align-items: center; }

  .skillBadge {
    padding: 1px 7px;
    color: var(--color-text-2);
    font-size: 11px;
    font-weight: 500;
    background: var(--color-panel-2);
    border-radius: 999px;

    &.muted { color: var(--color-text-3); }
  }

  .skillsEmpty { padding: 16px 0; color: var(--color-text-3); font-size: 13px; }
  .skillsError { margin: 0; color: var(--el-color-danger); font-size: 13px; }

  .startForm {
    display: grid;
    gap: 8px;

    .startSummary { margin: 0 0 4px; color: var(--color-text-2); font-size: 13px; line-height: 1.7; }
    .formLabel { margin-top: 4px; color: var(--color-text-2); font-size: 13px; }
    .startHint { margin: 4px 0 0; color: var(--color-text-3); font-size: 12px; }
  }
}

:global(html.dark) .appStorePanel { --storeIconBg: #1f1f1f; }

.marketOffline {
  margin: 0 0 4px;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
  background: var(--color-panel-2);
}

.caseDetail {
  display: grid;
  gap: 20px;
  min-width: 0;
  padding-block: 12px 24px;
  container-type: inline-size;

  .caseBack { display: inline-flex; align-items: center; gap: 4px; color: var(--el-color-primary); justify-self: start; }
  h1, p, dl, dd { margin: 0; }
  h1 { font-size: clamp(24px, 3vw, 36px); }
  p { margin-top: 6px; color: var(--el-text-color-secondary); }
  .caseLayout { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(0, 1fr); gap: 24px; align-items: start; }
  .caseMedia {
    min-width: 0;
    video { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: #15161a; border-radius: 12px; }
    video.portrait { aspect-ratio: 9 / 16; width: min(100%, 35vh); margin-inline: auto; }
    .caseThemes { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; .el-button { margin: 0; } }
    .caseThemes [aria-pressed="true"] { color: var(--el-color-primary); border-color: var(--el-color-primary); }
  }
  .caseRequirements {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    min-width: 0;
    padding: 16px;
    border: 1px solid var(--color-border);
    border-radius: var(--ui-radius-large);
    background: var(--color-panel);

    .promoFields {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 8px;
      input[type="file"] { width: 100%; font: inherit; }
      input[type="file"]::file-selector-button {
        margin-inline-end: 8px;
        padding: 6px 10px;
        color: var(--color-text);
        background: var(--color-panel-2);
        border: 1px solid var(--color-border);
        border-radius: var(--ui-radius);
        font: inherit;
        cursor: pointer;
      }
    }

    .promoActions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      .el-button { margin: 0; max-width: 100%; height: auto; min-height: 32px; white-space: normal; }
    }
  }
  dl { display: grid; gap: 12px; overflow-wrap: anywhere; }
  dt { font-weight: 600; }
  dd { margin-top: 3px; color: var(--el-text-color-secondary); line-height: 1.5; }
  .caseProvenance { grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--el-border-color-light); padding-top: 16px; }

  // ACT: 流水线详情复用案例详情版式，阶段列表单独排。
  .pipelineStages {
    display: grid;
    gap: 12px;
    padding-top: 16px;
    border-top: 1px solid var(--el-border-color-light);

    h2 { margin: 0; font-size: 16px; em { font-style: normal; color: var(--el-text-color-secondary); font-weight: 400; } }
    ol { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
    li { display: flex; gap: 12px; align-items: flex-start; }
    .stageIndex { flex: 0 0 auto; color: var(--el-color-primary); font-variant-numeric: tabular-nums; font-weight: 600; }
    strong { display: block; font-weight: 600; }
    p { margin-top: 4px; color: var(--el-text-color-secondary); line-height: 1.5; }
  }

  @container (max-width: 640px) {
    .caseLayout, .caseProvenance { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  }
}

</style>
