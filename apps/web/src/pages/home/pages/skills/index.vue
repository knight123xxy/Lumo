<template>
  <div class="appStorePanel">
    <article v-if="caseRoute" class="caseDetail">
      <router-link class="caseBack" to="/home"><icon-chevron-left :size="16" aria-hidden="true" />{{ translate('返回案例列表') }}</router-link>
      <template v-if="detailCase">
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
            <el-button type="primary" :disabled="disabled" @click="startCase">{{ translate('用同款制作') }}</el-button>
          </section>
        </div>
        <dl class="caseProvenance">
          <div><dt>{{ translate('实际输出') }}</dt><dd>{{ detailCase.provenance.output }}</dd></div>
          <div><dt>{{ translate('适配版本') }}</dt><dd>{{ detailCase.provenance.version }}</dd></div>
          <div><dt>{{ translate('素材出处') }}</dt><dd>{{ detailCase.provenance.source }}</dd></div>
          <div><dt>{{ translate('使用许可') }}</dt><dd>{{ detailCase.provenance.license }}</dd></div>
        </dl>
      </template>
      <p v-else>{{ translate('未找到案例') }}</p>
    </article>
    <template v-else>
    <section v-for="group in caseGroups" :key="group.title" class="storeSection">
      <div class="sectionHeader"><h2>{{ translate(group.title) }}</h2></div>
      <div class="caseGrid">
        <router-link v-for="item in group.items" :key="item.id" class="caseCard" :to="{ name: 'marketCase', params: { caseId: item.id } }">
          <div class="caseCover"><img :src="casePoster(item.id)" alt="" decoding="async" /></div>
          <div class="caseCardText">
            <div class="caseCardHeading"><strong>{{ item.name }}</strong><span v-if="item.id === 'vertical-beat'">{{ translate('模板') }}</span></div>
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
        <button v-for="pipeline in visiblePipelines" :key="pipeline.slug" class="appRow" type="button" :disabled="disabled" @click="openDetail({ kind: 'pipeline', pipeline })">
          <span class="appIcon"><img :src="pipelineCovers[pipeline.slug]" :alt="pipeline.name" loading="lazy" decoding="async" /></span>
          <span class="appText">
            <strong>{{ pipeline.name }}</strong>
            <span class="appDesc">{{ pipeline.summary }}</span>
          </span>
          <icon-chevron-right class="appChevron" :size="17" aria-hidden="true" />
        </button>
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
    <el-dialog v-model="detailVisible" class="appDetailDialog" width="min(760px, calc(100vw - 32px))" alignCenter appendToBody :showClose="false">
      <div v-if="detail" class="detailPanel">
        <div class="detailHero" :class="{ image: detail.cover.endsWith('.png') }">
          <video v-if="detail.cover.endsWith('.mp4')" :src="detail.cover" autoplay loop muted playsinline />
          <img v-else :src="detail.cover" :alt="detail.name" />
          <button class="detailClose" type="button" :aria-label="translate('关闭')" @click="detailVisible = false">
            <icon-x :size="18" aria-hidden="true" />
          </button>
        </div>
        <div class="detailBody">
          <span class="detailBadge">{{ translate('创作流水线') }}</span>
          <h2>{{ detail.name }}</h2>
          <p class="detailSummary">{{ detail.summary }}</p>
          <div v-if="detail.stages?.length" class="detailStages">
            <h3>{{ translate('阶段') }} <em>{{ detail.stages.length }}</em></h3>
            <ol>
              <li v-for="(stage, index) in detail.stages" :key="stage.name">
                <span class="stageIndex">{{ String(index + 1).padStart(2, '0') }}</span>
                <div><strong>{{ stage.name }}</strong><p>{{ stage.detail }}</p></div>
              </li>
            </ol>
          </div>
          <div class="detailActions">
            <el-button @click="detailVisible = false">{{ translate('返回') }}</el-button>
            <el-button type="primary" :disabled="disabled" @click="startFromDetail">
              {{ translate('开始创作') }}
            </el-button>
          </div>
        </div>
      </div>
    </el-dialog>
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
import { IconChevronLeft, IconChevronRight, IconPuzzle, IconX } from "@tabler/icons-vue";
import http from "@/lib/http";
import { pipelineCatalog, type Pipeline } from "./pipelineCatalog";
import { useRoute } from "vue-router";
import { caseThemes, productPromoCase, projectCase, templateCatalog, type CaseThemeId, type TemplateStructure } from "@lumo/server/templateCatalog";

type InstalledSkill = { name: string; displayName: string; description: string; builtin: boolean; enabled: boolean; version: string };

const props = defineProps<{ disabled: boolean; active: boolean }>();
const emit = defineEmits<{
  start: [request: { name: string; summary: string; category: string; topic: string }];
  manage: [];
  openTemplate: [item: TemplateStructure, theme?: CaseThemeId];
  copyProjectCase: [];
  createProductPromo: [];
}>();

const route = useRoute();
const caseRoute = computed(() => route.name === "marketCase");
const currentCase = computed(() => templateCatalog.find(item => item.id === route.params.caseId));
const currentProjectCase = computed(() => [productPromoCase, projectCase].find(item => item.id === route.params.caseId));
const detailCase = computed(() => currentCase.value ?? currentProjectCase.value);
const selectedTheme = ref<CaseThemeId>();
const casePreview = computed(() => currentProjectCase.value?.preview ?? `/cases/${selectedTheme.value ?? currentCase.value?.id}.mp4`);
watch(() => route.params.caseId, () => { selectedTheme.value = undefined; });

const caseGroups = [
  { title: "产品宣传", items: [productPromoCase, projectCase, ...templateCatalog.filter(item => item.id === "product-three" || item.id === "vertical-beat")] },
  { title: "知识讲解", items: templateCatalog.filter(item => item.id === "knowledge-qa") },
  { title: "数据播报", items: templateCatalog.filter(item => item.id === "data-brief") },
];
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
  else if (currentProjectCase.value?.id === productPromoCase.id) emit("createProductPromo");
  else if (currentProjectCase.value) emit("copyProjectCase");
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

type Detail = {
  kind: "pipeline";
  name: string;
  summary: string;
  cover: string;
  stages?: { name: string; detail: string }[];
  pipeline?: Pipeline;
};
const detailVisible = ref(false);
const detail = ref<Detail | null>(null);

function openDetail({ pipeline }: { kind: "pipeline"; pipeline: Pipeline }) {
  detail.value = { kind: "pipeline", name: pipeline.name, summary: pipeline.summary, cover: pipelineCovers[pipeline.slug] ?? "", stages: pipeline.stages, pipeline };
  detailVisible.value = true;
}

function startFromDetail() {
  const pipeline = detail.value?.pipeline;
  if (!pipeline) return;
  detailVisible.value = false;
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

watch(() => props.active, active => { if (active) void loadSkills(); }, { immediate: true });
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
    background: transparent;
    border: 0;
    border-radius: 12px;
    cursor: pointer;
    transition: background-color .15s ease;

    &:hover:not(:disabled) { background: var(--color-panel-2); }
    &:focus-visible { outline: 2px solid var(--color-border-2); outline-offset: 2px; }
    &:disabled { cursor: wait; opacity: .55; }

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

:global(.appDetailDialog) {
  border-radius: 18px;
  overflow: hidden;
}

:global(.appDetailDialog .el-dialog__header) { display: none; }

:global(.appDetailDialog .el-dialog__body) { padding: 0; }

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
  .caseRequirements { display: grid; gap: 18px; padding: 18px; border: 1px solid var(--el-border-color-light); border-radius: 12px; background: var(--el-bg-color-overlay); }
  dl { display: grid; gap: 12px; overflow-wrap: anywhere; }
  dt { font-weight: 600; }
  dd { margin-top: 3px; color: var(--el-text-color-secondary); line-height: 1.5; }
  .caseProvenance { grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--el-border-color-light); padding-top: 16px; }

  @container (max-width: 640px) {
    .caseLayout, .caseProvenance { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  }
}

.detailPanel {
  display: flex;
  flex-direction: column;

  .detailHero {
    position: relative;
    aspect-ratio: 16 / 7;
    overflow: hidden;
    background: #0d0d0d;

    video, img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    &.image img { object-fit: cover; }

    .detailClose {
      position: absolute;
      inset-block-start: 12px;
      inset-inline-end: 12px;
      display: grid;
      place-items: center;
      width: 30px;
      height: 30px;
      padding: 0;
      color: #fff;
      background: rgb(0 0 0 / 45%);
      border: 0;
      border-radius: 50%;
      cursor: pointer;

      &:hover { background: rgb(0 0 0 / 65%); }
    }
  }

  .detailBody {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 20px 24px 22px;

    .detailBadge {
      align-self: flex-start;
      padding: 2px 8px;
      color: var(--color-text-3);
      font-size: 11px;
      background: var(--color-panel-2);
      border-radius: 6px;
    }

    h2 {
      margin: 0;
      color: var(--color-text);
      font-size: 21px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }

    .detailSummary {
      margin: 0;
      color: var(--color-text-2);
      font-size: 13.5px;
      line-height: 1.7;
    }

    .detailStages {
      margin-top: 6px;

      h3 {
        margin: 0 0 10px;
        color: var(--color-text-2);
        font-size: 13px;
        font-weight: 600;

        em { color: var(--color-text-3); font-style: normal; font-weight: 400; }
      }

      ol {
        display: flex;
        flex-direction: column;
        gap: 2px;
        margin: 0;
        padding: 0;
        max-height: 260px;
        overflow-y: auto;
        list-style: none;
      }

      li {
        display: flex;
        gap: 12px;
        align-items: flex-start;
        padding: 9px 10px;
        border-radius: 10px;

        &:hover { background: var(--color-panel-2); }

        .stageIndex {
          flex-shrink: 0;
          width: 22px;
          color: var(--color-text-3);
          font-size: 12px;
          font-variant-numeric: tabular-nums;
        }

        strong { display: block; color: var(--color-text); font-size: 13.5px; font-weight: 600; }
        p { margin: 2px 0 0; color: var(--color-text-3); font-size: 12.5px; line-height: 1.6; }
      }
    }

    .detailActions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
      margin-top: 12px;
    }
  }
}
</style>
