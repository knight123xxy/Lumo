<template>
  <el-card class="researchCard" shadow="never" @keydown.stop @keyup.stop>
    <div class="researchHeader">
      <icon-file-search :size="18" />
      <span class="researchTitle">{{ title }}</span>
      <el-tag size="small" :type="saved ? 'success' : skipped ? 'info' : 'warning'">{{ statusText }}</el-tag>
    </div>
    <p class="researchHint">保存前请核对来源与事实卡。标为「已核实」的数字必须是亲自看过原文的；没核对的会保留待核实状态。</p>

    <section v-if="sources.length" class="researchBlock">
      <h4>来源 {{ sources.length }}</h4>
      <ul class="sourceList">
        <li v-for="source in sources" :key="source.id">
          <span class="sourceTitle">{{ source.title }}</span>
          <span v-if="source.publisher" class="sourcePublisher">{{ source.publisher }}</span>
          <a v-if="source.url" :href="source.url" target="_blank" rel="noreferrer noopener">{{ source.url }}</a>
        </li>
      </ul>
    </section>

    <section v-if="facts.length" class="researchBlock">
      <h4>事实卡 {{ facts.length }}</h4>
      <ul class="factList">
        <li v-for="fact in facts" :key="fact.id">
          <p class="factClaim">{{ fact.claim }}</p>
          <p v-for="(number, index) in fact.numbers" :key="index" class="factNumber">
            <el-tag size="small" :type="statusType(number.status)">{{ statusLabel(number.status) }}</el-tag>
            <strong>{{ number.value }}{{ number.unit || "" }}</strong>
            <span v-if="number.condition" class="factCondition">{{ number.condition }}</span>
          </p>
        </li>
      </ul>
    </section>

    <template v-if="waiting">
      <div class="researchActions">
        <el-button type="primary" :loading="submitting" :disabled="!ready" @click="submit(false)">保存资料</el-button>
        <el-button :disabled="!ready || submitting" @click="submit(true)">跳过</el-button>
      </div>
    </template>
    <p v-else-if="saved" class="researchDone">已保存到工程。</p>
    <p v-else-if="skipped" class="researchDone">已跳过，本次没有写入工程。</p>
  </el-card>
</template>

<script lang="ts">
import { ElCard, ElTag, ElButton } from "element-plus";
import "element-plus/es/components/base/style/css";
import "element-plus/es/components/card/style/css";
import "element-plus/es/components/tag/style/css";
import "element-plus/es/components/button/style/css";
</script>

<script setup lang="ts">
import { computed, ref } from "vue";
import axios from "axios";
import { ElMessage } from "element-plus";
import { IconFileSearch } from "@tabler/icons-vue";
import type { ToolCall } from "@lumo/tools-scaffold/runtime";

const props = defineProps<{ tool: ToolCall; directory?: string; toolSessionId?: string }>();
type ResearchSource = { id: string; title: string; url?: string; publisher?: string };
type ResearchNumber = { value: string; unit?: string; condition?: string; status?: string };
type ResearchFact = { id: string; claim: string; numbers?: ResearchNumber[] };

const submitting = ref(false);
const submittedAnswer = ref("");
const submittedSkipped = ref(false);
const title = computed(() => props.tool.question?.title || "审核科普资料");
const sources = computed<ResearchSource[]>(() => {
  const value = (props.tool.args as { sources?: ResearchSource[] } | undefined)?.sources;
  return Array.isArray(value) ? value.filter(source => source && typeof source.title === "string") : [];
});
const facts = computed<ResearchFact[]>(() => {
  const value = (props.tool.args as { facts?: ResearchFact[] } | undefined)?.facts;
  return Array.isArray(value) ? value.filter(fact => fact && typeof fact.claim === "string") : [];
});
const toolResult = computed(() => {
  if (props.tool.status !== "success" || !props.tool.result) return;
  try { return JSON.parse(props.tool.result) as { skipped?: boolean; sources?: unknown[]; facts?: unknown[] }; }
  catch { return; }
});
const skipped = computed(() => submittedSkipped.value || toolResult.value?.skipped === true);
const saved = computed(() => props.tool.status === "success" && !skipped.value);
const waiting = computed(() => props.tool.status === "running" && !!props.tool.question?.callId && !saved.value && !skipped.value);
const ready = computed(() => Boolean(props.toolSessionId || props.directory));
const statusText = computed(() => (saved.value ? "已保存" : skipped.value ? "已跳过" : props.tool.status === "interrupted" ? "已停止" : waiting.value ? "等待确认" : "记录"));
const labels: Record<string, string> = { verified: "已核实", attributed: "有出处", pending: "待核实", disputed: "有争议", unverified: "未核实" };
const statusLabel = (status?: string) => labels[status ?? ""] ?? "未标注";
const statusType = (status?: string) => (status === "verified" ? "success" : status === "attributed" ? "primary" : status === "disputed" ? "danger" : "info");

async function submit(skip: boolean) {
  const callId = props.tool.question?.callId;
  if (!waiting.value || submitting.value || !ready.value || !callId) return;
  submitting.value = true;
  try {
    const response = await axios.post(props.toolSessionId ? "/api/singleAgent/answer" : "/api/agent/answer", {
      ...(props.toolSessionId ? { sessionId: props.toolSessionId } : { directory: props.directory }),
      callId,
      ...(skip ? { skipped: true } : { values: { approved: true } }),
    }, { headers: { "x-lumo-workspace": "1" } });
    if (response.data.code !== 200) throw new Error(response.data.message || "提交失败");
    submittedSkipped.value = response.data.data.skipped === true;
    submittedAnswer.value = response.data.data.answer ?? "";
  } catch (error) {
    ElMessage.error(axios.isAxiosError(error) ? error.response?.data?.message || "提交失败" : error instanceof Error ? error.message : "提交失败");
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.researchCard {
  .researchHeader {
    display: flex;
    align-items: center;
    gap: 8px;
    .researchTitle { font-weight: 600; }
  }
  .researchHint { margin: 8px 0 12px; color: var(--el-text-color-secondary); font-size: 13px; }
  .researchBlock {
    margin-bottom: 12px;
    h4 { margin: 0 0 6px; font-size: 13px; color: var(--el-text-color-secondary); }
  }
  ul { margin: 0; padding-inline-start: 18px; }
  li { margin-bottom: 6px; font-size: 13px; line-height: 1.6; }
  .sourceTitle { font-weight: 600; margin-inline-end: 6px; }
  .sourcePublisher { color: var(--el-text-color-secondary); margin-inline-end: 6px; }
  a { display: block; color: var(--el-color-primary); word-break: break-all; }
  .factClaim { margin: 0 0 4px; }
  .factNumber { margin: 0; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .factCondition { color: var(--el-text-color-secondary); font-size: 12px; }
  .researchActions { display: flex; gap: 8px; margin-top: 12px; }
  .researchDone { margin: 8px 0 0; color: var(--el-text-color-secondary); font-size: 13px; }
}
</style>
