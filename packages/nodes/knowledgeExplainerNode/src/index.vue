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
      <video v-if="displayUrl" ref="previewPlayer" :key="displayUrl" @loadedmetadata="seekReviewFrame" class="nodeVideo nodrag nopan nowheel" :src="displayUrl" controls playsinline @pointerdown.stop @mousedown.stop />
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
            <span class="sectionTitle">画幅</span>
            <el-select v-model="ratioDraft" size="small" :disabled="busy" aria-label="画幅">
              <el-option label="横屏 16:9" value="16:9" />
              <el-option label="竖屏 9:16" value="9:16" />
            </el-select>
          </div>
          <div class="section">
            <span class="sectionTitle">时长</span>
            <el-input-number v-model="durationSeconds" :min="15" :max="180" :step="5" :disabled="busy" size="small" />
            <el-button size="small" type="primary" :loading="saving" :disabled="busy || (!project?.plan && !directorTopic.trim())" @click="savePlan">保存画幅与时长</el-button>
          </div>
          <p v-if="planChangeWarning" class="warnText" role="status">{{ planChangeWarning }}</p>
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
              <div class="section">
                <span class="sectionTitle">看点（建议）</span>
                <el-input v-model="segmentDrafts[segment.id]" :maxlength="200" :disabled="busy" :aria-label="`${segment.id} 的一句看点`" placeholder="这一段观众看什么、为什么值得看" />
                <el-button size="small" :disabled="busy || (segmentDrafts[segment.id] ?? '') === (segment.point ?? '')" @click="run('保存看点', () => saveSegmentPoint(segment.id))">{{ '保存看点' }}</el-button>
              </div>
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
        <details class="nodrag">
          <summary>视觉导演</summary>
          <el-button size="small" :disabled="busy || !project?.contentPlan?.selectedDirectionId || !project.script.length" @click="run('读取视觉方案', () => loadVisualDirections())">查看视觉方案</el-button>
          <div v-if="visualOptions?.proposalRevision === project?.proposalRevision" class="directionGrid">
            <button v-for="direction in visualOptions?.directions" :key="direction.id" type="button" class="directionCard nodrag" :disabled="busy" @click="run('保存视觉方案', () => selectVisualDirection(direction.id, visualOptions!.proposalRevision))">
              <strong>{{ direction.title }}</strong>
              <span>{{ direction.subject }} · {{ direction.action }}</span>
            </button>
          </div>
          <div v-if="visualOptions?.stylePacks?.length" class="section catalog">
            <span class="sectionTitle">风格实现 {{ visualOptions.stylePacks.length }}</span>
            <button v-for="id in visualOptions.stylePacks" :key="id" type="button" class="styleChip nodrag" :aria-pressed="stylePackId === id" :disabled="busy" @click="selectStylePack(id)">{{ id }}</button>
            <span v-if="stylePackId" class="sectionValue">已选风格实现 {{ stylePackId }}</span>
          </div>
          <div v-if="visualOptions?.evaTemplates?.length" class="section catalog">
            <span class="sectionTitle">动效模板 {{ visualOptions.evaTemplates.length }}</span>
            <button v-for="id in visualOptions.evaTemplates" :key="id" type="button" class="styleChip nodrag" :aria-pressed="evaTemplateId === id" :disabled="busy" @click="selectEvaTemplate(id)">{{ id }}</button>
            <span v-if="evaTemplateId" class="sectionValue">镜头场景里引用 {{ evaTemplateId }}（版本 1）</span>
          </div>
          <details v-if="visualOptions?.transitionBlocks?.length" class="catalog">
            <summary>效果块 {{ visualOptions.transitionBlocks.length }}</summary>
            <p class="sectionValue">已接块可直接在镜头场景里用 <code>transition:&lt;块名&gt;</code> 引用。</p>
            <div class="blockChips">
              <button v-for="id in visualOptions.transitionBlocks.slice(0, 24)" :key="id" type="button" class="styleChip nodrag" :disabled="busy" @click="selectTransitionBlock(id)">{{ id.replace('transition:', '') }}</button>
            </div>
            <p v-if="visualOptions.transitionBlocks.length > 24" class="sectionValue">其余 {{ visualOptions.transitionBlocks.length - 24 }} 个可用 Agent 查询</p>
          </details>
          <ul v-if="gapShots.length">
            <li v-for="shot in gapShots" :key="shot.id">
              <strong>{{ shotLabel(shot) }}</strong>
              <p>需要 {{ shot.sceneSpec?.capabilityGap?.wanted }}</p>
              <p>现有能力 {{ shot.sceneSpec?.capabilityGap?.available }}</p>
              <p>替代方案 {{ shot.sceneSpec?.capabilityGap?.fallback }}</p>
            </li>
          </ul>
        </details>
        <div class="directorChain" role="status" aria-label="导演链路">
          <span v-for="stage in directorChain" :key="stage.id" class="chainChip" :data-done="stage.done">{{ stage.label }} · {{ stage.state }}</span>
        </div>
        <p class="stepHint" role="status">{{ '下一步：' + nextStep }}</p>
        <div class="section">
          <span class="sectionTitle">{{ '方案' }}</span>
          <span class="sectionValue">{{ confirmed ? '已确认' : '待确认' }}</span>
          <el-button size="small" type="primary" :disabled="busy || !project?.shots?.length || confirmed" @click="confirmProposal">{{ '确认方案' }}</el-button>
        </div>
        <details v-if="project?.script.length" class="voiceDirector nodrag">
          <summary>配音</summary>
          <el-button size="small" :loading="loadingVoices" :disabled="busy" @click="loadVoices">读取可用音色</el-button>
          <el-select v-model="voiceId" size="small" aria-label="配音音色" :disabled="busy || !voiceGroups.length" placeholder="选择音色">
            <el-option-group v-for="group in voiceGroups" :key="group.label" :label="group.label">
              <el-option v-for="item in group.items" :key="item.voice" :label="item.title" :value="item.voice" />
            </el-option-group>
          </el-select>
          <el-button size="small" :loading="previewing" :disabled="busy || !voiceId" @click="previewVoice">试听</el-button>
          <el-button size="small" type="primary" :loading="narrating" :disabled="busy || !voiceId || !project?.script.length" @click="synthesizeVoice">按句合成配音</el-button>
          <el-button size="small" :loading="fitting" :disabled="busy || !voiceId || !project?.shots.length || !confirmed" @click="fitNarration">按镜头配音并对齐时长</el-button>
          <audio v-if="voicePreviewSrc" :src="voicePreviewSrc" controls aria-label="音色试听" />
          <p v-if="voiceHint" role="status">{{ voiceHint }}</p>
          <p v-if="voiceError" role="alert">{{ voiceError }}</p>
          <p v-if="voiceFitSummary" :class="voiceOverflow ? 'warnText' : 'sectionValue'" role="status">{{ voiceFitSummary }}</p>
          <p v-if="fitResult" role="status">{{ fitResult }}</p>
          <ul v-if="voiceLines.length" class="voiceLines">
            <li v-for="line in voiceLines" :key="line.lineId">
              {{ line.lineId }} · {{ line.durationMs ? `${(line.durationMs / 1000).toFixed(2)} 秒` : '未完成' }}
              <small v-if="line.cached"> · 复用缓存</small>
              <small v-if="line.error"> · {{ line.error }}</small>
            </li>
          </ul>
          <div class="section">
            <span class="sectionTitle">字幕时间微调</span>
            <span class="sectionValue">OpenFilm 里不能改字幕起止，改这里后重发草稿</span>
          </div>
          <ul v-if="cueOffsetRows.length" class="voiceLines voiceFit">
            <li v-for="row in cueOffsetRows" :key="row.shotId">
              镜头 {{ row.shotId }} · 起 {{ row.startSeconds >= 0 ? '+' : '' }}{{ row.startSeconds.toFixed(1) }}s · 长 {{ row.durationSeconds >= 0 ? '+' : '' }}{{ row.durationSeconds.toFixed(1) }}s
              <el-button size="small" :disabled="busy" @click="shiftCue(row.shotId, 'startSeconds', -0.1)">{{ '起 -0.1' }}</el-button>
              <el-button size="small" :disabled="busy" @click="shiftCue(row.shotId, 'startSeconds', 0.1)">{{ '起 +0.1' }}</el-button>
              <el-button size="small" :disabled="busy" @click="shiftCue(row.shotId, 'durationSeconds', -0.1)">{{ '长 -0.1' }}</el-button>
              <el-button size="small" :disabled="busy" @click="shiftCue(row.shotId, 'durationSeconds', 0.1)">{{ '长 +0.1' }}</el-button>
            </li>
          </ul>
          <ul v-if="voiceFit.length" class="voiceLines voiceFit">
            <li v-for="item in voiceFit" :key="item.shotId" :class="{ overflow: item.overMs > 0 }">
              镜头 {{ item.shotId }} · 可用 {{ (item.shotMs / 1000).toFixed(1) }} 秒 ← 配音
              {{ item.voiceMs ? `${(item.voiceMs / 1000).toFixed(2)} 秒` : '未合成' }}
              <strong v-if="item.overMs > 0"> · 超出 {{ (item.overMs / 1000).toFixed(2) }} 秒，会挤到下一镜</strong>
            </li>
          </ul>
        </details>
        <details v-if="project?.script.length" class="scriptReview nodrag">
          <summary>查看口语脚本</summary>
          <p v-for="line in project.script" :key="line.id">{{ line.narration }}</p>
        </details>
        <div class="section">
          <span class="sectionTitle">{{ '样片' }}</span>
          <span class="sectionValue">{{ sampleText }}</span>
          <el-button size="small" :loading="sampling" :disabled="busy || !canSample" @click="makeSample">生成样片</el-button>
          <el-button v-if="project?.sample.output" size="small" @click="selectedShotId = ''; reviewLocation = undefined; showSample = true">播放样片</el-button>
          <el-button size="small" :disabled="busy || !canConfirmSample" @click="confirmSample">{{ '确认样片' }}</el-button>
        </div>
        <div v-if="reviewShots.length" class="shotReview" aria-label="样片镜头">
          <button v-for="shot in reviewShots" :key="shot.id" class="shotButton nodrag" type="button" :aria-pressed="selectedShotId === shot.id" @click="selectedShotId = shot.id; selectedLayerId = ''; reviewLocation = undefined; showSample = false">
            {{ shotLabel(shot) }} · {{ shotStatus(shot.id) }}
          </button>
          <p v-if="invalidatedShots.length" role="status">待重新预览的镜头：{{ invalidatedShots.join('、') }}</p>
          <template v-if="selectedShot">
            <el-select v-if="editableLayers.length && !reviewLocation" v-model="selectedLayerId" aria-label="要修改的图层" placeholder="选择文字图层" :disabled="busy" size="small">
              <el-option v-for="layer in editableLayers" :key="layer.id" :value="layer.id" :label="layer.id" />
            </el-select>
            <template v-if="selectedLayer && canEditSelectedShot">
              <el-input v-model="layerDraft" aria-label="图层文字" :maxlength="1000" :disabled="busy" />
              <el-button size="small" :disabled="busy || layerDraft === selectedLayer.content" @click="saveSelectedLayer">保存图层文字</el-button>
            </template>
            <el-button v-if="appendShotDraft && !reviewLocation" size="small" :disabled="busy" @click="editSelectedShot">用对话修改此镜头</el-button>
            <details>
              <summary>镜头细节</summary>
              <p>{{ selectedShot.visual }}</p>
              <p v-if="selectedShot.text">{{ selectedShot.text }}</p>
              <div class="section">
                <span class="sectionTitle">声音给了什么</span>
                <el-input v-model="shotDeltaDraft.soundGiven" :maxlength="300" :disabled="busy" aria-label="声音给了什么" placeholder="这一镜之前，声音已经交代了什么" />
              </div>
              <div class="section">
                <span class="sectionTitle">画面新增什么</span>
                <el-input v-model="shotDeltaDraft.visualAdd" :maxlength="300" :disabled="busy" aria-label="画面新增什么" placeholder="本镜画面必须补上的新信息" />
              </div>
              <el-button size="small" :disabled="busy || !shotDeltaDirty" @click="saveShotDelta">{{ '保存画面增量' }}</el-button>
            </details>
          </template>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '制作' }}</span>
          <span class="sectionValue">{{ progressText }}</span>
          <el-button size="small" :loading="rendering" :disabled="busy || !confirmed || !pendingInvalidated.length" @click="rerenderInvalidated">{{ '重渲改动镜' + (pendingInvalidated.length ? `（${pendingInvalidated.length}）` : '') }}</el-button>
          <el-button size="small" :loading="rendering" :disabled="busy || !canResumeShots || allShotsReady" @click="resumeShots">{{ '制作其余镜头' }}</el-button>
        </div>
        <div class="section">
          <span class="sectionTitle">{{ '成片' }}</span>
          <span class="sectionValue">{{ filmText }}</span>
          <el-button size="small" type="primary" :loading="exporting" :disabled="busy || locking || !canExport" @click="exportFilm">{{ '导出整片' }}</el-button>
          <el-button size="small" :loading="locking" :disabled="busy || locking || !canLock" @click="lockFilm">{{ lockTarget?.kind === 'export' ? '锁定整片' : '锁定已确认样片' }}</el-button>
          <span v-if="project?.lock" class="sectionValue">{{ lockText }}</span>
          <p v-if="project?.lockStale" class="warnText" role="status">锁画之后草稿有改动，请重新看完新版本再锁画。</p>
        </div>
        <details v-if="reviewVersions.length || reviewedVersion" class="nodrag">
          <summary>制作审片</summary>
          <el-button v-for="version in reviewVersions" :key="version.id" size="small" :disabled="busy" @click="run('读取审片报告', () => loadReview(version.id))">{{ version.label }}</el-button>
          <template v-if="reviewedVersion">
            <p>来源版本 {{ reviewedVersion.versionId }}</p>
            <el-button v-if="!reviewedVersion.review" size="small" :loading="reviewing" :disabled="busy" @click="run('正在程序审片', () => runProgramReview(reviewedVersion!.versionId))">运行程序审片</el-button>
            <p v-if="reviewLocation" role="status">镜头 {{ reviewLocation.shotId }} · 第 {{ reviewLocation.frame }} 帧{{ reviewLocation.layerId ? ` · 图层 ${reviewLocation.layerId}` : '' }}</p>
            <el-button v-if="reviewLocation && appendShotDraft" size="small" :disabled="busy || !canEditSelectedShot" @click="editSelectedShot">用对话修改审片镜头</el-button>
            <p v-if="reviewLocation && !canEditSelectedShot">来源镜头与当前方案不同。请返回当前预览并重新选择镜头后修改。</p>
            <template v-if="reviewedVersion.review">
              <p>AI 审片 · {{ reviewedVersion.review.judgement.evidence }}</p>
              <details v-for="shot in reviewedVersion.review.shots" :key="shot.sceneId">
                <summary>镜头 {{ shot.sceneId }} · 帧 {{ shot.fromFrame }}–{{ shot.toFrame - 1 }}</summary>
                <p v-for="check in shot.checks" :key="check.code">{{ checkLabels[check.code] ?? check.code }} · {{ checkStatuses[check.status] }} · {{ check.evidence }}</p>
                <article v-for="(finding, index) in shot.findings" :key="index">
                  <strong>{{ finding.kind === 'auto' ? '程序发现' : 'AI 建议' }} · {{ finding.issue }}</strong>
                  <p>{{ finding.evidence }}</p>
                  <p>{{ finding.suggestion }}</p>
                  <el-button size="small" :disabled="busy" @click="run('定位审片画面', async () => locateReviewFinding(shot.sceneId, finding))">查看帧 {{ finding.frames[0] }}–{{ finding.frames[1] - 1 }}{{ finding.layerId ? ` · 图层 ${finding.layerId}` : '' }}</el-button>
                </article>
              </details>
            </template>
            <p v-else>该版本暂无审片报告</p>
            <el-button v-if="reviewLocation" size="small" @click="reviewLocation = undefined">返回当前预览</el-button>
          </template>
        </details>
        <p v-if="error" class="errorText" role="alert">{{ error }}</p>
      </el-card>
    </template>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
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
type Finding = { kind: 'auto' | 'judgement'; frames: [number, number]; layerId?: string; issue: string; evidence: string; suggestion: string };
type ReviewVersion = {
  versionId: string; output: string;
  renderPlan: { video: { sceneId: string; sceneRevision: string; fromFrame: number; toFrame: number }[] };
  review?: { fps: number; judgement: { evidence: string }; shots: { sceneId: string; fromFrame: number; toFrame: number; findings: Finding[];
    checks: { code: string; status: keyof typeof checkStatuses; evidence: string }[] }[] };
};
type VisualOptions = { proposalRevision: string; directions: { id: string; title: string; subject: string; action: string }[];
  stylePacks?: string[]; transitionBlocks?: string[]; evaTemplates?: string[] };
const checkStatuses = { passed: '通过', finding: '发现问题', unverified: '未能验证', error: '检查失败' };
const checkLabels: Record<string, string> = { numberMismatch: '数字一致性', subtitleSafeArea: '字幕安全区', unreadableText: '文字对比度', emptyFrame: '空帧', avDrift: '音画偏差', missingGlyph: '缺字' };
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
    segments?: { id: string; infoGoal: string; budgetChars: number; lineIds: string[]; point?: string }[];
  };
  script: { id: string; narration: string; factIds: string[] }[];
  shots: { id: string; lineIds: string[]; startMs: number; endMs: number; visual: string; text?: string; soundGiven?: string; visualAdd?: string;
    data: Record<string, string | number | boolean>;
    sceneSpec?: { capabilityGap?: { wanted: string; available: string; fallback: string }; layers: { id: string; kind: string; content: string }[] } }[];
  renders: Render[];
  activeRenders?: Render[];
  stages: Record<"sample" | "film", Stage>;
  sample: { shotIds: string[]; output?: string; confirmedAt?: string; renderPlan?: { versionId: string } };
  export: { output?: string; exportedAt?: string; renderPlan?: { versionId: string } };
  lock?: { versionId: string; proposalRevision: string; lockedAt: string };
  lockStale?: boolean;
};
type StylePreset = { id: string; name: string; colors: { value: string }[]; preview: { eyebrow: string; title: string; caption: string } };
const directionSchema = z.strictObject({ styleId: z.string().min(1), title: z.string().trim().min(1).max(120), summary: z.string().trim().min(1).max(500) });
const directionListSchema = z.array(directionSchema).min(1).max(3);
const nodeState = computed(() => node.data as typeof node.data & { explainerDirections?: unknown; filmVersionId?: string; reviewedFilmVersionId?: string });
const directions = computed(() => {
  const saved = directionListSchema.safeParse(nodeState.value.explainerDirections);
  return saved.success ? saved.data.filter(direction => presetFor(direction.styleId)) : [];
});
const appendShotDraft = inject<(text: string) => void>("explainShotDraft");
const selectedShotId = ref("");
const invalidatedShots = ref<string[]>([]);
const showSample = ref(false);
const project = shallowRef<Project>();
const reviewShots = computed(() => project.value?.shots ?? []);
const selectedShot = computed(() => reviewShots.value.find(shot => shot.id === selectedShotId.value));
const selectedLayerId = ref("");
const editableLayers = computed(() => selectedShot.value?.sceneSpec?.layers.filter(layer => ["text", "annotation"].includes(layer.kind)) ?? []);
const selectedLayer = computed(() => editableLayers.value.find(layer => layer.id === selectedLayerId.value));
const layerDraft = ref("");
watch(selectedLayer, layer => { layerDraft.value = layer?.content ?? ""; });

function shotLabel(shot: Project["shots"][number]) {
  return `镜头 ${reviewShots.value.indexOf(shot) + 1} · ${shot.startMs / 1000}–${shot.endMs / 1000} 秒`;
}

function editSelectedShot() {
  const shot = selectedShot.value;
  const current = project.value;
  if (!shot || !current || busy.value || !canEditSelectedShot.value) return;
  const location = reviewLocation.value;
  const source = location ? `，来源版本 ${location.versionId}，成片第 ${location.frame} 帧${location.layerId ? `，图层 ${location.layerId}` : ""}` : "";
  appendShotDraft?.(`修改知识讲解的${shotLabel(shot)}（镜头 ID ${shot.id}，方案版本 ${current.proposalRevision}，节点 ${node.id}${source}）。我的修改要求：`);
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

type VoiceModel = { providerId: string; modelId: string; label: string; type: string; voices?: { title: string; voice: string; group?: string }[] };
const voiceModels = shallowRef<VoiceModel[]>([]);
const voiceProviderId = ref("");
const voiceModelId = ref("");
const voiceId = ref("");
const voiceLines = shallowRef<{ lineId: string; path?: string; durationMs?: number; cached: boolean; error?: string }[]>([]);
const loadingVoices = ref(false);
const previewing = ref(false);
const narrating = ref(false);
const voiceHint = ref("");
const voiceError = ref("");
// ACT: 试听是用户主动点击后的一次性读取，直接生成 Blob URL，不依赖节点预览就绪态。
const voicePreviewSrc = ref("");
async function setVoicePreviewSource(path: string) {
  const bytes = await files.getWorkspaceFiles().read(path);
  if (voicePreviewSrc.value) URL.revokeObjectURL(voicePreviewSrc.value);
  voicePreviewSrc.value = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
}
const activeVoiceModel = computed(() => voiceModels.value.find(model => model.providerId === voiceProviderId.value && model.modelId === voiceModelId.value));
const voiceGroups = computed(() => {
  const groups = new Map<string, { label: string; items: { title: string; voice: string }[] }>();
  for (const item of activeVoiceModel.value?.voices ?? []) {
    const label = item.group || "其他音色";
    const group = groups.get(label) ?? { label, items: [] };
    group.items.push({ title: item.title, voice: item.voice });
    groups.set(label, group);
  }
  return [...groups.values()];
});

async function loadVoices() {
  if (busy.value || loadingVoices.value) return;
  loadingVoices.value = true;
  voiceError.value = "";
  try {
    const response = await fetch("/api/ai/media/models", { headers: { "x-lumo-workspace": "1" } });
    const payload = await response.json() as { code: number; data?: VoiceModel[]; message?: string };
    if (!response.ok || payload.code !== 200 || !payload.data) throw new Error(payload.message || `请求失败（${response.status}）`);
    voiceModels.value = payload.data.filter(model => model.type === "audio" && model.voices?.length);
    const model = voiceModels.value[0];
    if (!model) throw new Error("没有可用的语音模型，请先在设置里配置语音供应商");
    voiceProviderId.value = model.providerId;
    voiceModelId.value = model.modelId;
    const saved = await request<{ project: { voice?: string } | null }>("voiceSettingsGet", {});
    voiceId.value = saved.project?.voice ?? model.voices?.[0]?.voice ?? "";
    voiceHint.value = `已读取 ${voiceGroups.value.length} 组音色`;
  } catch (cause) {
    voiceError.value = cause instanceof Error ? cause.message : "读取音色失败";
  } finally { loadingVoices.value = false; }
}

async function previewVoice() {
  if (busy.value || previewing.value || !voiceId.value) return;
  previewing.value = true;
  voiceError.value = "";
  try {
    const result = await request<{ voices: { voice: string; path?: string; durationMs?: number; cached: boolean; error?: string }[] }>(
      "voicePreview", { providerId: voiceProviderId.value, modelId: voiceModelId.value, voices: [voiceId.value] });
    const picked = result.voices[0];
    if (picked?.error || !picked?.path) throw new Error(picked?.error || "试听未返回音频");
    await setVoicePreviewSource(picked.path);
    voiceHint.value = `${picked.durationMs ? (picked.durationMs / 1000).toFixed(2) + " 秒" : "已生成"}${picked.cached ? " · 复用缓存" : ""}`;
  } catch (cause) {
    voiceError.value = cause instanceof Error ? cause.message : "试听失败";
  } finally { previewing.value = false; }
}

// ACT: 配音按句合成，镜头按时间轴排——配音比镜头长时不会自动裁，音画会整体错位；
// 这里按镜头把「可用时长 / 配音时长 / 超出多少」算出来，并提供按镜头重配 + 自动裁剪。
const fitting = ref(false);
const fitResult = ref("");
const voiceFit = computed(() => {
  const durations = new Map(voiceLines.value.map(line => [line.lineId, line.durationMs ?? 0]));
  return (project.value?.shots ?? []).map(shot => {
    const voiceMs = shot.lineIds.reduce((sum, id) => sum + (durations.get(id) ?? 0), 0);
    const shotMs = shot.endMs - shot.startMs;
    return { shotId: shot.id, shotMs, voiceMs, overMs: voiceMs ? Math.max(0, voiceMs - shotMs) : 0 };
  });
});
const voiceTotalMs = computed(() => voiceFit.value.reduce((sum, item) => sum + item.voiceMs, 0));
const voiceOverflow = computed(() => voiceFit.value.some(item => item.overMs > 0)
  || (voiceTotalMs.value > 0 && voiceTotalMs.value > (project.value?.plan?.durationMs ?? 0)));
const voiceFitSummary = computed(() => {
  if (!voiceLines.value.length) return "";
  const total = voiceTotalMs.value / 1000, film = (project.value?.plan?.durationMs ?? 0) / 1000;
  const over = voiceFit.value.filter(item => item.overMs > 0).map(item => `${item.shotId} 超 ${(item.overMs / 1000).toFixed(2)}s`);
  const head = `配音合计 ${total.toFixed(2)} 秒 / 成片 ${film.toFixed(1)} 秒`;
  return over.length ? `${head}；${over.join("、")}` : `${head}，每镜都放得下`;
});

async function fitNarration() {
  if (busy.value || fitting.value || !voiceId.value || !project.value?.shots.length) return;
  fitting.value = true;
  fitResult.value = "";
  voiceError.value = "";
  try {
    await request("voiceSettingsSave", { project: { voice: voiceId.value } });
    const result = await request<{ shots: { shotId: string; durationMs: number; targetMs: number; trimmed: boolean }[]; trimmedCount: number }>("narrateFit", {
      providerId: voiceProviderId.value, modelId: voiceModelId.value, voice: voiceId.value });
    await refresh();
    const shortest = result.shots.length;
    fitResult.value = result.trimmedCount
      ? `${shortest} 镜配音完成，其中 ${result.trimmedCount} 镜超长已裁到镜头时长（末尾淡出）`
      : `${shortest} 镜配音完成，都在镜头时长内`;
  } catch (cause) {
    voiceError.value = cause instanceof Error ? cause.message : "配音失败";
  } finally { fitting.value = false; }
}

// 字幕时间微调：OpenFilm 的字幕检查器只能改文字和样式，起止时间只能在草稿层修正。
// 偏移量存在工程里（filmWorkflow/openFilmCues.json），生成草稿时叠加，重发草稿即生效。
const cueOffsets = ref<Record<string, { startSeconds: number; durationSeconds: number }>>({});
const cueOffsetRows = computed(() => (project.value?.shots ?? []).map(shot => ({
  shotId: shot.id,
  startSeconds: cueOffsets.value[shot.id]?.startSeconds ?? 0,
  durationSeconds: cueOffsets.value[shot.id]?.durationSeconds ?? 0,
})));

async function loadCueOffsets() {
  try {
    const data = await request<{ offsets: Record<string, { startSeconds: number; durationSeconds: number }> }>("openFilmCueOffsetsRead", {});
    cueOffsets.value = data.offsets ?? {};
  } catch { cueOffsets.value = {}; }
}

async function shiftCue(shotId: string, field: "startSeconds" | "durationSeconds", delta: number) {
  if (busy.value) return;
  const current = cueOffsets.value[shotId] ?? { startSeconds: 0, durationSeconds: 0 };
  const next = {
    ...cueOffsets.value,
    [shotId]: { ...current, [field]: Math.round((current[field] + delta) * 10) / 10 },
  };
  cueOffsets.value = next;
  try {
    const saved = await request<{ offsets: Record<string, { startSeconds: number; durationSeconds: number }> }>("openFilmCueOffsets", { offsets: next });
    cueOffsets.value = saved.offsets;
    voiceHint.value = "字幕偏移已保存：重新点「把画布成片发送到 OpenFilm」后生效";
  } catch (cause) {
    voiceError.value = cause instanceof Error ? cause.message : "保存字幕偏移失败";
  }
}

async function synthesizeVoice() {
  if (busy.value || narrating.value || !voiceId.value || !project.value?.script.length) return;
  narrating.value = true;
  voiceError.value = "";
  try {
    await request("voiceSettingsSave", { project: { voice: voiceId.value } });
    const lines = project.value.script.map(line => ({ id: line.id, text: line.narration }));
    const result = await request<{ lines: typeof voiceLines.value }>("voiceScript", {
      providerId: voiceProviderId.value, modelId: voiceModelId.value, lines });
    voiceLines.value = result.lines;
    const failed = result.lines.filter(line => line.error).length;
    voiceHint.value = failed ? `${result.lines.length - failed}/${result.lines.length} 句完成，其余可重试` : `${result.lines.length} 句全部完成`;
  } catch (cause) {
    voiceError.value = cause instanceof Error ? cause.message : "配音失败";
  } finally { narrating.value = false; }
}

const reviewing = ref(false);
const busy = computed(() => directing.value || saving.value || drafting.value || sampling.value || rendering.value || exporting.value || reviewing.value || fitting.value);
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
const directorChain = computed(() => {
  const current = project.value;
  const reviewedShots = reviewedVersion.value?.review?.shots ?? [];
  const checks = reviewedShots.reduce((sum, shot) => sum + (shot.checks?.length ?? 0), 0);
  return [
    {
      id: "content",
      label: "内容导演",
      done: !!current?.contentPlan?.selectedDirectionId && !!current?.script?.length,
      state: !current?.contentPlan?.directions?.length ? "未生成" : !current.contentPlan.selectedDirectionId ? "待选讲法"
        : !current?.script?.length ? "待出脚本" : `${current.script.length} 句脚本`,
    },
    {
      id: "visual",
      label: "视觉导演",
      done: !!current?.shots?.length && !!current.shots[0]?.sceneSpec,
      state: !current?.shots?.length ? "未出分镜" : !current.shots[0]?.sceneSpec ? "待选视觉方案"
        : gapShots.value.length ? `${gapShots.value.length} 处缺口` : "分镜已定",
    },
    {
      id: "review",
      label: "制作审片",
      done: !!reviewedVersion.value?.review,
      state: !reviewedVersion.value ? "无审片版本" : !reviewedVersion.value.review ? "待跑审片" : `${reviewedShots.length} 镜 · ${checks} 项`,
    },
  ];
});

const ratioDraft = ref<"16:9" | "9:16">("16:9");
watch(() => project.value?.plan?.ratio, ratio => { if (ratio) ratioDraft.value = ratio; }, { immediate: true });
// 改画幅或时长会让已渲染镜头与样片失效，这里提前说清楚，避免用户以为丢东西。
const planChangeWarning = computed(() => {
  const plan = project.value?.plan;
  if (!plan) return "";
  const ratioChanged = plan.ratio !== ratioDraft.value;
  const durationChanged = plan.durationMs !== durationSeconds.value * 1000;
  if (!ratioChanged && !durationChanged) return "";
  if (!project.value?.shots.length) return "";
  return ratioChanged ? "改画幅会让已有分镜的取景与所有已渲染镜头失效，需要重新确认方案并重渲。" : "改时长会重排分镜时长，已渲染镜头与样片会失效。";
});
// ACT: 六步有严格先后（确认方案 → 重渲改动镜 → 样片 → 确认样片 → 锁画 → 导出），
// 原来按钮各自判断、顺序错时只报 409，用户不知道该先做哪一步；这里统一算状态并给出下一步。
const pendingInvalidated = computed(() => invalidatedShots.value.filter(id => project.value?.shots.some(shot => shot.id === id)));
const allShotsReady = computed(() => {
  const shots = project.value?.shots ?? [];
  return shots.length > 0 && shots.every(shot => readyShots.value.includes(shot.id));
});
const canSample = computed(() => confirmed.value && !!project.value?.shots.length && !pendingInvalidated.value.length);
const canConfirmSample = computed(() => canSample.value && !!project.value?.sample.output && project.value.stages.sample !== "confirmed");
const canResumeShots = computed(() => confirmed.value && project.value?.stages.sample === "confirmed");
const canLock = computed(() => !!lockTarget.value && (project.value?.lock?.versionId !== lockTarget.value.versionId || !!project.value?.lockStale));
const canExport = computed(() => {
  const current = project.value;
  const lockedId = current?.lock?.versionId;
  return canResumeShots.value && allShotsReady.value && !pendingInvalidated.value.length && !!lockedId && !current?.lockStale
    && (lockedId === current?.sample.renderPlan?.versionId || lockedId === current?.export.renderPlan?.versionId);
});
const nextStep = computed(() => {
  const current = project.value;
  // 导演阶段先于制作阶段：没选题/没讲法/没分镜时，先别催用户去确认方案。
  if (!current?.plan) return "先保存时长与题目";
  if (!current?.contentPlan?.directions?.length) return "内容导演：生成候选讲法";
  if (!current.contentPlan.selectedDirectionId) return "内容导演：选一个讲法";
  if (!current.script?.length) return "内容导演：用选定讲法生成脚本";
  if (!current?.shots?.length) return "视觉导演：生成分镜";
  if (!current.shots[0]?.sceneSpec) return "视觉导演：查看并选定视觉方案";
  if (gapShots.value.length) return `视觉导演：补齐 ${gapShots.value.length} 处能力缺口`;
  if (!confirmed.value) return "确认方案";
  if (pendingInvalidated.value.length) return `重渲改动镜（${pendingInvalidated.value.join("、")}）`;
  if (!current.sample.output) return "生成样片";
  if (!canResumeShots.value) return "确认样片";
  if (!allShotsReady.value) return "制作其余镜头，让每一镜都有成品";
  if (canExport.value) return current.stages.film === "confirmed" ? "整片已导出" : "导出整片";
  return "审阅当前版本并锁画";
});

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
  computed(() => {
    const output = outputs.value.video;
    return output?.dataType === "VIDEO" && output.value.url ? output.value : undefined;
  }),
  () => { ElMessage.error("知识讲解成片读取失败"); },
);

const reviewPath = computed(() => {
  const current = project.value;
  if (selectedShotId.value) return current?.renders.findLast(render => render.shotId === selectedShotId.value && render.status === "ready")?.output;
  if (showSample.value || !current?.export.output) return current?.sample.output;
});
const reviewUrl = files.useFileUrl(computed(() => reviewPath.value ? { url: reviewPath.value, mimeType: "video/mp4" } : undefined),
  () => { error.value = "样片读取失败"; });
const visualOptions = shallowRef<VisualOptions>();
const gapShots = computed(() => reviewShots.value.filter(shot => shot.sceneSpec?.capabilityGap));
const reviewedVersion = shallowRef<ReviewVersion>();
const reviewLocation = shallowRef<{ versionId: string; shotId: string; frame: number; fps: number; layerId?: string }>();
const previewPlayer = ref<HTMLVideoElement>();
const canEditSelectedShot = computed(() => {
  const shot = selectedShot.value;
  if (!shot) return false;
  const location = reviewLocation.value;
  if (!location) return true;
  const source = reviewedVersion.value?.renderPlan.video.find(scene => scene.sceneId === shot.id);
  const target = project.value?.renderPlan?.video.find(scene => scene.sceneId === shot.id);
  return !!source && source.sceneRevision === target?.sceneRevision;
});
const reviewVersions = computed(() => {
  const sample = project.value?.sample.renderPlan?.versionId;
  const film = project.value?.export.renderPlan?.versionId;
  const locked = project.value?.lock?.versionId;
  const lastReviewed = z.uuid().safeParse(nodeState.value.reviewedFilmVersionId);
  return [
    ...(sample && sample !== film ? [{ id: sample, label: "读取样片审片" }] : []),
    ...(film ? [{ id: film, label: "读取成片审片" }] : []),
    ...(locked && locked !== sample && locked !== film ? [{ id: locked, label: "查看锁画版本" }] : []),
    ...(lastReviewed.success && lastReviewed.data !== sample && lastReviewed.data !== film && lastReviewed.data !== locked
      ? [{ id: lastReviewed.data, label: "查看上次审片版本" }] : []),
  ];
});
const archiveUrl = files.useFileUrl(computed(() => {
  const archive = reviewedVersion.value;
  if (archive && reviewLocation.value?.versionId === archive.versionId) return { url: archive.output, mimeType: "video/mp4" };
}), () => { error.value = "审片来源视频读取失败"; });
const displayUrl = computed(() => reviewLocation.value ? archiveUrl.value : selectedShotId.value || showSample.value || !filmPath.value ? reviewUrl.value : previewUrl.value);

type CatalogState = { stylePackId?: string; transitionBlockId?: string; evaTemplateId?: string };
const catalogState = computed(() => node.data as typeof node.data & CatalogState);
const stylePackId = ref<string>(catalogState.value.stylePackId ?? "");
const evaTemplateId = ref<string>(catalogState.value.evaTemplateId ?? "");

function selectStylePack(id: string) {
  stylePackId.value = id;
  catalogState.value.stylePackId = id;
  ElMessage.success(`已选风格实现 ${id}`);
  return { stylePackId: id };
}

function selectEvaTemplate(componentId: string) {
  catalogState.value.evaTemplateId = componentId;
  ElMessage.success(`已记录动效模板 ${componentId}，镜头场景用它做整页动效`);
  return { evaTemplateId: componentId };
}

nodeTools.register({
  name: "selectExplainerEvaTemplate",
  description: "按用户明确选定的动效模板 ID（eva:<模板>）记录到节点，供镜头场景把整页动效挂在那一镜上。只接受清单里存在的 ID。",
  parameters: z.strictObject({ templateId: z.string().min(1).max(40) }),
  async execute({ templateId }) {
    const options = visualOptions.value ?? await loadVisualDirections();
    if (!(options.evaTemplates ?? []).includes(templateId)) throw new Error(`动效模板 ${templateId} 不在可用清单里`);
    return selectEvaTemplate(templateId);
  },
});

function selectTransitionBlock(componentId: string) {
  catalogState.value.transitionBlockId = componentId;
  ElMessage.success(`已记录效果块 ${componentId.replace("transition:", "")}，可在镜头场景里引用`);
  return { transitionBlockId: componentId };
}

nodeTools.register({
  name: "readExplainerStyleCatalog",
  description: "读取当前项目可用的风格实现与效果块清单（含块名），用于给镜头选风格或挑效果块。",
  parameters: z.strictObject({}),
  async execute(_input, { signal }) {
    const options = await loadVisualDirections(signal);
    return { stylePacks: options.stylePacks ?? [], transitionBlocks: options.transitionBlocks ?? [], evaTemplates: options.evaTemplates ?? [] };
  },
});
nodeTools.register({
  name: "selectExplainerStylePack",
  description: "按用户明确选定的风格实现 ID 记录到节点，供后续镜头与审片对齐。只接受清单里存在的 ID。",
  parameters: z.strictObject({ stylePackId: z.string().min(1).max(80) }),
  async execute({ stylePackId: id }) {
    const options = visualOptions.value ?? await loadVisualDirections();
    if (!(options.stylePacks ?? []).includes(id)) throw new Error(`风格实现 ${id} 不在可用清单里`);
    return selectStylePack(id);
  },
});

async function loadVisualDirections(signal?: AbortSignal) {
  const options = await request<VisualOptions>("visualDirections", {}, signal);
  signal?.throwIfAborted();
  visualOptions.value = options;
  return options;
}

async function selectVisualDirection(styleId: string, proposalRevision: string, signal?: AbortSignal) {
  if (busy.value) throw new Error("节点正在处理");
  drafting.value = true;
  try {
    const draft = await request<{ style: unknown; shots: unknown[]; proposalRevision: string }>("draftShots", { visualDirector: true, styleId }, signal);
    if (draft.proposalRevision !== proposalRevision) throw new Error("方案已更新，请重新查看视觉方案");
    signal?.throwIfAborted();
    const next = await request<Project & { invalidatedShotIds: string[] }>("save", { style: draft.style, shots: draft.shots, expectedProposalRevision: proposalRevision, stages: { shots: "draft" } }, signal);
    applyProject(next);
    visualOptions.value = undefined;
    return { proposalRevision: next.proposalRevision, shotCount: next.shots.length, invalidatedShotIds: next.invalidatedShotIds,
      gaps: next.shots.flatMap(shot => shot.sceneSpec?.capabilityGap ? [{ shotId: shot.id, ...shot.sceneSpec.capabilityGap }] : []) };
  } finally { drafting.value = false; }
}

async function runProgramReview(versionId: string, signal?: AbortSignal) {
  if (busy.value) throw new Error("节点正在处理");
  reviewing.value = true;
  try {
    await requestJob("review", { versionId });
    return await loadReview(versionId, signal);
  } finally { reviewing.value = false; }
}

nodeTools.register({
  name: "readExplainerVisualDirections",
  description: "读取并展示已选讲法的视觉候选，返回方案 ID 与当前方案版本。由用户明确选择方向。",
  parameters: z.strictObject({}),
  execute(_input, { signal }) { return loadVisualDirections(signal); },
});
nodeTools.register({
  name: "selectExplainerVisualDirection",
  description: "按用户明确选择的视觉候选 ID 和读回的方案版本保存分镜草稿，返回各镜能力缺口。请用户审阅后在画布确认方案。",
  parameters: z.strictObject({ styleId: z.string().min(1).max(64), proposalRevision: z.string().regex(/^[a-f0-9]{64}$/) }),
  execute({ styleId, proposalRevision }, { signal }) { return selectVisualDirection(styleId, proposalRevision, signal); },
});
nodeTools.register({
  name: "readExplainerReview",
  description: "按样片或成片的实际版本读取审片报告。只有用户明确要求程序检查时传 runProgramChecks；使用已有报告，避免覆盖 AI 建议。",
  parameters: z.strictObject({ versionId: z.uuid(), runProgramChecks: z.boolean().optional() }),
  async execute({ versionId, runProgramChecks }, { signal }) {
    const archive = await loadReview(versionId, signal);
    if (runProgramChecks && !archive.review) return runProgramReview(versionId, signal);
    return archive;
  },
});
nodeTools.register({
  name: "locateExplainerReviewFinding",
  description: "定位当前已读报告中的指定镜头与发现项。findingIndex 为该镜 findings 数组从 0 起的下标。",
  parameters: z.strictObject({ versionId: z.uuid(), shotId: z.string().min(1).max(64), findingIndex: z.int().nonnegative() }),
  async execute({ versionId, shotId, findingIndex }, { signal }) {
    const archive = await loadReview(versionId, signal);
    const finding = archive.review?.shots.find(shot => shot.sceneId === shotId)?.findings[findingIndex];
    if (!finding) throw new Error("该审片发现项不存在");
    return locateReviewFinding(shotId, finding);
  },
});

async function loadReview(versionId: string, signal?: AbortSignal) {
  const archive = await request<ReviewVersion>("getVersion", { versionId }, signal);
  signal?.throwIfAborted();
  if (archive.versionId !== versionId) throw new Error("审片来源版本不匹配");
  reviewLocation.value = undefined;
  reviewedVersion.value = archive;
  if (archive.review) nodeState.value.reviewedFilmVersionId = archive.versionId;
  return archive;
}

function locateReviewFinding(shotId: string, finding: Finding) {
  const archive = reviewedVersion.value;
  const scene = archive?.renderPlan.video.find(clip => clip.sceneId === shotId);
  const frame = finding.frames[0];
  if (!archive?.review || !scene || frame < scene.fromFrame || finding.frames[1] <= frame || finding.frames[1] > scene.toFrame) {
    throw new Error("审片区间与来源镜头不匹配");
  }
  selectedShotId.value = shotId;
  selectedLayerId.value = finding.layerId ?? "";
  reviewLocation.value = { versionId: archive.versionId, shotId, frame, fps: archive.review.fps, layerId: finding.layerId };
  seekReviewFrame();
  return reviewLocation.value;
}

function seekReviewFrame() {
  const player = previewPlayer.value;
  const location = reviewLocation.value;
  if (location && player?.readyState && archiveUrl.value && player.currentSrc === new URL(archiveUrl.value, document.baseURI).href) {
    player.pause();
    player.currentTime = location.frame / location.fps;
  }
}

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
      if (current.plan || current.script.length || current.shots.length) {
        throw new Error(`当前已有科普方案（方案版本 ${current.proposalRevision.slice(0, 12)}），不能再另起一份。请先调用 readExplainerProject 读取现有题目、资料与脚本并沿用；改画幅/时长/题目用 updateExplainerPlan，改某一镜用 reviseExplainerShot；只有用户明确要整份重做时才回工作台重建。`);
      }
      const next = await request<Project>("save", { ...input, expectedProposalRevision: current.proposalRevision }, signal);
      applyProject(next);
      return { proposalRevision: next.proposalRevision, scriptLines: next.script.length };
    } finally { saving.value = false; }
  },
});

nodeTools.register({
  name: "updateExplainerPlan",
  description: "修改当前科普工程的设定：画幅（16:9 / 9:16）、时长（秒）、题目、角度、受众。全项目只有这一份方案，改设定不是另起一份。改画幅或时长会让已渲染镜头与样片失效；保存后需要重新确认方案并重渲失效镜头。",
  parameters: z.strictObject({
    ratio: z.enum(["16:9", "9:16"]).optional(),
    durationSec: z.number().int().min(15).max(180).optional(),
    title: z.string().trim().min(1).max(300).optional(),
    angle: z.string().trim().min(1).max(500).optional(),
    audience: z.string().trim().min(1).max(200).optional(),
  }),
  async execute(input, { signal }) {
    if (busy.value) throw new Error("节点正在处理，请稍后再改设定");
    if (!input.ratio && !input.durationSec && !input.title && !input.angle && !input.audience) {
      throw new Error("没有要修改的设定：至少给 ratio、durationSec、title、angle、audience 其中一项");
    }
    const current = await request<Project>("get", {}, signal);
    if (!current.plan) throw new Error("还没有方案设定，先调用 saveExplainerOutline 保存题目与时长");
    const plan = {
      ...current.plan,
      ...(input.ratio ? { ratio: input.ratio } : {}),
      ...(input.durationSec ? { durationMs: input.durationSec * 1000 } : {}),
      ...(input.title ? { title: input.title } : {}),
      ...(input.angle ? { angle: input.angle } : {}),
      ...(input.audience ? { audience: input.audience } : {}),
    };
    const next = await request<Project & { invalidatedShotIds: string[] }>("save", { plan, expectedProposalRevision: current.proposalRevision }, signal);
    applyProject(next);
    const invalidated = next.invalidatedShotIds ?? [];
    return {
      ratio: plan.ratio, durationSec: Math.round(plan.durationMs / 1000), title: plan.title,
      invalidatedShotIds: invalidated,
      nextStep: invalidated.length ? "方案已改，需要重新确认方案，并重渲失效镜头后再出样片" : "方案设定已保存，按需重新确认方案",
    };
  },
});

nodeTools.register({
  name: "reviseExplainerShot",
  description: "把用户的自然语言要求落实为指定科普镜头的画面说明、屏显文字、已有配方参数或指定 SceneSpec 文字图层（layerText）。只更新当前方案指定镜头。先读取工程及方案版本，保存后由用户在节点审阅新版方案并重新生成所选镜头的样片。",
  parameters: z.strictObject({
    shotId: z.string().min(1).max(64), proposalRevision: z.string().regex(/^[a-f0-9]{64}$/),
    sourceVersionId: z.uuid().optional(),
    visual: z.string().trim().min(1).max(1000).optional(), text: z.string().trim().max(500).optional(),
    data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    layerText: z.strictObject({ layerId: z.string().min(1).max(64), content: z.string().max(1000) }).optional(),
    soundGiven: z.string().trim().min(1).max(300).optional(), visualAdd: z.string().trim().min(1).max(300).optional(),
  }),
  execute({ shotId, proposalRevision, sourceVersionId, ...changes }, { signal }) {
    return reviseShot(shotId, proposalRevision, sourceVersionId, changes, signal);
  },
});

async function saveSegmentPoint(segmentId: string, signal?: AbortSignal) {
  const current = project.value;
  if (!current?.contentPlan?.segments || busy.value) return;
  const point = (segmentDrafts[segmentId] ?? "").trim();
  saving.value = true;
  try {
    const fresh = await request<Project>("get", {}, signal);
    if (fresh.proposalRevision !== current.proposalRevision) throw new Error("方案已变更，请重新读取后再改");
    // 看点是建议项：留空即清除，不阻断出分镜。
    const segments = fresh.contentPlan!.segments!.map(item => {
      if (item.id !== segmentId) return item;
      const { point: _previous, ...rest } = item;
      return point ? { ...rest, point } : rest;
    });
    // 保存分段必须同时带上脚本：只改内容方案会被服务端当成换讲法并清空已生成脚本。
    const next = await request<Project>("save", { contentPlan: { ...fresh.contentPlan!, segments }, script: fresh.script,
      expectedProposalRevision: fresh.proposalRevision }, signal);
    applyProject(next);
    return { segmentId, point };
  } finally { saving.value = false; }
}

nodeTools.register({
  name: "setExplainerSegmentPoint",
  description: "为内容方案里指定分段写一句看点（325 定为建议项，缺失不阻断出分镜）。保存后方案指纹变化，需重新确认方案。先读取工程拿到 proposalRevision。",
  parameters: z.strictObject({ segmentId: z.string().min(1).max(64), point: z.string().trim().max(200), proposalRevision: z.string().regex(/^[a-f0-9]{64}$/) }),
  async execute({ segmentId, point, proposalRevision }, { signal }) {
    if (project.value?.proposalRevision !== proposalRevision) throw new Error("方案已变更，请重新读取后再改");
    segmentDrafts[segmentId] = point;
    return saveSegmentPoint(segmentId, signal);
  },
});

nodeTools.register({
  name: "lockExplainerFilm",
  description: "仅在用户明确确认已按 1× 看完相应版本后锁画。首次总装可锁定当前已确认样片，也可锁定当前方案的已导出整片。传入用户审阅的版本 ID。",
  parameters: z.strictObject({ versionId: z.uuid() }),
  async execute({ versionId }, { signal }) {
    if (busy.value) throw new Error("节点正在处理");
    locking.value = true;
    try {
      const lock = await request<Project["lock"]>("lock", { versionId }, signal);
      await refresh();
      return lock;
    } finally { locking.value = false; }
  },
});

const segmentDrafts = reactive<Record<string, string>>({});
const shotDeltaDraft = reactive({ soundGiven: "", visualAdd: "" });
const locking = ref(false);
const shotDeltaDirty = computed(() => {
  const shot = selectedShot.value;
  return !!shot && (shotDeltaDraft.soundGiven !== (shot.soundGiven ?? "") || shotDeltaDraft.visualAdd !== (shot.visualAdd ?? ""));
});
const lockTarget = computed(() => {
  const current = project.value;
  if (!current || !confirmed.value) return;
  const exportId = current.export.renderPlan?.versionId;
  if (exportId) return { versionId: exportId, kind: "export" };
  const sampleId = current.sample.renderPlan?.versionId;
  if (sampleId && current.stages.sample === "confirmed") return { versionId: sampleId, kind: "sample" };
});
const lockText = computed(() => project.value?.lock ? `已锁画 · ${new Date(project.value.lock.lockedAt).toLocaleString()}` : "");
watch(selectedShot, shot => {
  shotDeltaDraft.soundGiven = shot?.soundGiven ?? "";
  shotDeltaDraft.visualAdd = shot?.visualAdd ?? "";
}, { immediate: true });
watch(project, value => {
  for (const segment of value?.contentPlan?.segments ?? []) segmentDrafts[segment.id] = segment.point ?? "";
}, { immediate: true });

async function saveShotDelta() {
  const shot = selectedShot.value, current = project.value;
  if (!shot || !current || busy.value || !canEditSelectedShot.value) return;
  await run("保存画面增量", () => reviseShot(shot.id, current.proposalRevision, reviewLocation.value?.versionId, {
    soundGiven: shotDeltaDraft.soundGiven.trim(), visualAdd: shotDeltaDraft.visualAdd.trim(),
  }));
}

async function rerenderInvalidated() {
  const ids = [...pendingInvalidated.value];
  if (!ids.length || busy.value) return;
  rendering.value = true;
  await run("重渲改动镜", async () => {
    for (const shotId of ids) await requestJob("renderShot", { shotId });
    invalidatedShots.value = [];
    await refresh();
  });
  rendering.value = false;
}

async function lockFilm() {
  const versionId = canLock.value ? lockTarget.value?.versionId : undefined;
  if (!versionId || busy.value) return;
  locking.value = true;
  await run("锁画", async () => {
    await request("lock", { versionId });
    await refresh();
  });
  locking.value = false;
}

async function saveSelectedLayer() {
  const shot = selectedShot.value, layer = selectedLayer.value, current = project.value;
  if (!shot || !layer || !current || busy.value || !canEditSelectedShot.value) return;
  const sourceVersionId = reviewLocation.value?.versionId;
  const layerText = { layerId: layer.id, content: layerDraft.value };
  await run("保存图层文字", () => reviseShot(shot.id, current.proposalRevision, sourceVersionId, { layerText }));
}

async function reviseShot(shotId: string, proposalRevision: string, sourceVersionId: string | undefined, changes: {
  visual?: string; text?: string; data?: Project["shots"][number]["data"]; layerText?: { layerId: string; content: string };
  soundGiven?: string; visualAdd?: string;
}, signal?: AbortSignal) {
  if (busy.value) throw new Error("节点正在处理");
  const { layerText, ...rest } = changes;
  // 空字符串表示「这次没有填写」，不要写入镜头，避免触发服务端的必填校验。
  type ShotChange = Partial<Pick<Project["shots"][number], "visual" | "text" | "data" | "soundGiven" | "visualAdd">>;
  const shotChanges = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined && value !== "")) as ShotChange;
  if (!layerText && !Object.keys(shotChanges).length) throw new Error("没有镜头修改内容");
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
    const shots = current.shots.map(shot => {
      if (shot.id !== shotId) return shot;
      const next = { ...shot, ...shotChanges, data: { ...shot.data, ...shotChanges.data } };
      if (!layerText) return next;
      const spec = shot.sceneSpec;
      if (!spec?.layers.some(layer => layer.id === layerText.layerId && ["text", "annotation"].includes(layer.kind))) {
        throw new Error("指定的文字图层不存在");
      }
      return { ...next, sceneSpec: { ...spec, layers: spec.layers.map(layer => layer.id === layerText.layerId ? { ...layer, content: layerText.content } : layer) } };
    });
    const next = await request<Project & { invalidatedShotIds: string[] }>("save", { expectedProposalRevision: proposalRevision, shots }, signal);
    applyProject(next);
    invalidatedShots.value = next.invalidatedShotIds;
    selectedShotId.value = shotId;
    showSample.value = false;
    return { shotId, proposalRevision: next.proposalRevision, invalidatedShotIds: next.invalidatedShotIds };
  } finally { saving.value = false; }
}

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

// ACT: 逐镜渲染 / 内容导演 / AI 审片在 WebKit 里会撞 60 秒单请求上限（表现为 Load failed），
// 所以改走「领任务 → 轮询」，页面只发短请求。
async function requestJob<T>(action: "renderShot" | "draftContent" | "review", payload: object, signal?: AbortSignal): Promise<T> {
  const { jobId } = await request<{ jobId: string }>("jobStart", { action, payload }, signal);
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    signal?.throwIfAborted();
    const state = await request<{ status: string; result?: T; message?: string }>("jobStatus", { jobId }, signal);
    if (state.status === "done") return state.result as T;
    if (state.status === "error") throw new Error(state.message || "任务执行失败");
    if (Date.now() > deadline) throw new Error("任务超时，请重试");
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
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
      ratio: ratioDraft.value,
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
      const result = await requestJob<{ status: "structured" } | DirectorFallback>("draftContent", {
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
    if (!readyShots.value.includes(shotId)) await requestJob("renderShot", { shotId });
    await request("sample", { shotIds: [shotId] });
    const next = await request<Project>("get", {});
    applyProject(next);
    invalidatedShots.value = invalidatedShots.value.filter(id => id !== shotId);
    reviewLocation.value = undefined;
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
    await request("export", {});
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

  // 风格实现与效果块：数量多、名称短，用紧凑 chips 呈现可选范围。
  .directorChain {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-block: 8px 4px;

    .chainChip {
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 12px;
      color: var(--el-text-color-regular);
      background: var(--el-fill-color-lighter);
      border: 1px solid var(--el-border-color-lighter);
    }
    .chainChip[data-done="true"] {
      color: var(--el-color-success);
      border-color: var(--el-color-success-light-5);
      background: var(--el-color-success-light-9);
    }
  }

  .catalog {
    margin-block: 8px;
    .styleChip { margin: 0 6px 6px 0; padding: 4px 10px; border-radius: 999px; font-size: 12px;
      border: 1px solid var(--el-border-color); background: var(--el-fill-color-lighter); cursor: pointer;
      color: var(--el-text-color-regular); }
    .styleChip:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
    .styleChip[aria-pressed="true"] { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9);
      color: var(--el-color-primary); }
    .blockChips { display: flex; flex-wrap: wrap; }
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