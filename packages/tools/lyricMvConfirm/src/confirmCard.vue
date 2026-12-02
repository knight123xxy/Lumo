<template>
  <el-card class="lyricMvConfirmation" shadow="never" @keydown.stop @keyup.stop>
    <strong>{{ tool.question?.title ?? '请确认' }}</strong>
    <p v-if="tool.question?.question">{{ tool.question.question }}</p>
    <div v-if="waiting" class="confirmationActions">
      <el-button type="primary" :loading="submitting" :disabled="!canSubmit" @click="submit(false)">{{ actionLabel }}</el-button>
      <el-button :disabled="!canSubmit || submitting" @click="submit(true)">取消</el-button>
    </div>
    <p v-else-if="tool.status === 'error'" role="alert">{{ tool.result || '操作失败' }}</p>
    <p v-else-if="decision === 'cancelled' || declined">已取消</p>
    <p v-else-if="tool.status === 'success'">已完成</p>
    <p v-else-if="tool.status === 'interrupted'">已停止</p>
    <p v-else-if="decision === 'approved'" role="status">已确认，正在处理…</p>
  </el-card>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import axios from "axios";
import { ElButton, ElCard, ElMessage } from "element-plus";
import "element-plus/es/components/base/style/css";
import "element-plus/es/components/card/style/css";
import "element-plus/es/components/button/style/css";
import type { ToolCall } from "@lumo/tools-scaffold/runtime";

const props = defineProps<{ tool: ToolCall; directory?: string; toolSessionId?: string }>();
const submitting = ref(false);
const decision = ref<"approved" | "cancelled">();
const waiting = computed(() => props.tool.status === "running" && !!props.tool.question?.callId && !decision.value);
const canSubmit = computed(() => !!(props.toolSessionId || props.directory));
const actionLabel = computed(() => {
  if (props.tool.name === "editLyricMvScene") return "确认修改";
  if (props.tool.name === "exportLyricMvSelection") return "确认导出";
  return "确认生成";
});
const declined = computed(() => {
  if (props.tool.status !== "success" || !props.tool.result) return false;
  try { return JSON.parse(props.tool.result)?.reason === "userDeclined"; }
  catch { return false; }
});
watch(() => props.tool.question?.callId, () => { decision.value = undefined; submitting.value = false; });

async function submit(cancel: boolean) {
  const callId = props.tool.question?.callId;
  if (!callId || !waiting.value || !canSubmit.value || submitting.value) return;
  submitting.value = true;
  try {
    const response = await axios.post(props.toolSessionId ? "/api/singleAgent/answer" : "/api/agent/answer", {
      ...(props.toolSessionId ? { sessionId: props.toolSessionId } : { directory: props.directory }),
      callId,
      ...(cancel ? { skipped: true } : { values: { approved: true } }),
    }, { headers: { "x-lumo-workspace": "1" } });
    if (response.data.code !== 200) throw new Error(response.data.message || "确认提交失败");
    if (props.tool.question?.callId === callId) decision.value = cancel ? "cancelled" : "approved";
  } catch (error) {
    const message = axios.isAxiosError(error) ? error.response?.data?.message : undefined;
    if (props.tool.question?.callId === callId) ElMessage.error(message || (error instanceof Error ? error.message : "确认提交失败"));
  } finally {
    if (props.tool.question?.callId === callId) submitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.lyricMvConfirmation {
  p { white-space: pre-wrap; overflow-wrap: anywhere; }
  .confirmationActions { display: flex; gap: 8px; margin-top: 12px; }
  .confirmationActions .el-button { margin: 0; }
}
</style>
