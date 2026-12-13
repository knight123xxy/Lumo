<template>
  <dl class="billingDetails" :aria-label="translate('账目明细')">
    <div class="detailItem"><dt>{{ translate('模型') }}</dt><dd>{{ modelName }}</dd></div>
    <div class="detailItem"><dt>{{ translate('类型') }}</dt><dd>{{ typeLabel }}</dd></div>
    <div class="detailItem"><dt>{{ translate('单价') }}</dt><dd>{{ unitPriceText }}</dd></div>
    <div class="detailItem"><dt>{{ translate('用量') }}</dt><dd>{{ usageText }}</dd></div>
    <div class="detailItem">
      <dt>{{ translate('金额') }}</dt>
      <dd>
        <span class="mono">{{ amountText }}</span>
        <button class="copyButton" type="button" :aria-label="translate('复制金额')" :title="translate('复制金额')" @click.stop="copyText(amountText, translate('金额已复制'))">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3 10.5V3.5A1.5 1.5 0 0 1 4.5 2h6" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
        </button>
      </dd>
    </div>
    <div class="detailItem"><dt>{{ translate('状态') }}</dt><dd>{{ statusLabel }}</dd></div>
    <div class="detailItem wide">
      <dt>{{ translate('请求 ID') }}</dt>
      <dd>
        <span class="mono ellipsis" :title="transaction.id">{{ transaction.id }}</span>
        <button class="copyButton" type="button" :aria-label="translate('复制请求 ID')" :title="translate('复制请求 ID')" @click.stop="copyText(transaction.id, translate('请求 ID 已复制'))">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3 10.5V3.5A1.5 1.5 0 0 1 4.5 2h6" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
        </button>
      </dd>
    </div>
    <div class="detailItem"><dt>{{ translate('时间') }}</dt><dd class="mono">{{ timeText }}</dd></div>
    <template v-if="details.type === 'video'">
      <div class="detailItem"><dt>{{ translate('时长') }}</dt><dd>{{ durationText }}</dd></div>
      <div class="detailItem"><dt>{{ translate('分辨率') }}</dt><dd>{{ details.resolution || "—" }}</dd></div>
    </template>
    <template v-if="details.type === 'image'">
      <div class="detailItem"><dt>{{ translate('张数') }}</dt><dd>{{ imageCountText }}</dd></div>
      <div class="detailItem"><dt>{{ translate('分辨率') }}</dt><dd>{{ details.resolution || "—" }}</dd></div>
      <div class="detailItem"><dt>{{ translate('比例') }}</dt><dd>{{ details.ratio || "—" }}</dd></div>
    </template>
    <div v-if="transaction.note" class="detailItem wide"><dt>{{ translate('说明') }}</dt><dd>{{ transaction.note }}</dd></div>
  </dl>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElMessage } from "element-plus";
import "element-plus/es/components/message/style/css";
import { locale, translate } from "@lumo/i18n/vue";
import type { BillingTransaction, BillingTransactionPrice } from "@lumo/multi-tenant-billing/config";

const props = defineProps<{ transaction: BillingTransaction }>();
const details = computed(() => props.transaction.details ?? {});
const usage = computed(() => props.transaction.usage ?? {});
const typeLabels: Record<string, string> = { text: "文本", image: "图片", video: "视频", audio: "语音" };

const modelName = computed(() => details.value.label || props.transaction.label || "—");
const typeLabel = computed(() => {
  const type = details.value.type;
  if (type && typeLabels[type]) return translate(typeLabels[type]!);
  return props.transaction.kind === "credit" ? translate("充值") : translate("模型调用");
});
const statusLabel = computed(() => props.transaction.status === "reserved" ? translate("已预占")
  : props.transaction.status === "released" ? translate("已释放") : translate("已结算"));
// 金额按币种格式化（¥0.0117）；无法解析的旧值原样带币种显示。
const amountText = computed(() => {
  const value = Number(props.transaction.amount);
  if (!Number.isFinite(value)) return `${props.transaction.amount} ${props.transaction.currency}`;
  return new Intl.NumberFormat(locale.value, {
    style: "currency", currency: props.transaction.currency, maximumFractionDigits: 6,
  }).format(value);
});
const timeText = computed(() => {
  const date = new Date(props.transaction.createdAt);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale.value, {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(date);
});
// 单价：按三种计费模式展开；旧账单没有 salePrice 时显示「—」。
const unitPriceText = computed(() => {
  const price = details.value.salePrice as BillingTransactionPrice | undefined;
  if (!price) return "—";
  if (price.mode === "perMillionTokens") {
    return `${translate("输入")} ${price.input} · ${translate("输出")} ${price.output}（${price.currency} / ${translate("百万 tokens")}）`;
  }
  if (price.mode === "perRequest") return `${price.amount} ${price.currency} / ${translate("次")}`;
  return `${price.amount} ${price.currency} / ${translate("秒")}`;
});
const usageText = computed(() => {
  const numberFormat = new Intl.NumberFormat(locale.value);
  const parts: string[] = [];
  if (typeof usage.value.input === "number") parts.push(`${translate("输入")} ${numberFormat.format(usage.value.input)} tokens`);
  if (typeof usage.value.output === "number") parts.push(`${translate("输出")} ${numberFormat.format(usage.value.output)} tokens`);
  if (typeof usage.value.cacheRead === "number") parts.push(`${translate("读缓存")} ${numberFormat.format(usage.value.cacheRead)} tokens`);
  if (typeof usage.value.cacheWrite === "number") parts.push(`${translate("写缓存")} ${numberFormat.format(usage.value.cacheWrite)} tokens`);
  if (typeof usage.value.requests === "number") parts.push(`${numberFormat.format(usage.value.requests)} ${translate("次")}`);
  if (typeof usage.value.seconds === "number") parts.push(`${usage.value.seconds}s`);
  return parts.length ? parts.join(" · ") : "—";
});
const durationText = computed(() => typeof usage.value.seconds === "number" ? `${usage.value.seconds}s` : "—");
const imageCountText = computed(() => {
  // 只认真实张数（usage.imageCount 回传进 details）；requests 是 API 调用次数，不能当张数用。
  const count = details.value.imageCount;
  return typeof count === "number" ? `${count} ${translate("张")}` : "—";
});

async function copyText(text: string, message: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    ElMessage.success(message);
  } catch {
    ElMessage.error(translate("复制失败，请手动选择文本"));
  }
}
</script>

<style scoped lang="scss">
.billingDetails {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 24px;
  margin: 0;
  padding: 12px 14px;
  background: var(--el-fill-color-light, #f5f7fa);
  border-radius: 8px;

  .detailItem {
    display: flex;
    gap: 8px;
    align-items: baseline;
    min-width: 0;

    &.wide { grid-column: 1 / -1; }
  }

  dt {
    flex: 0 0 64px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 18px;
  }

  dd {
    display: flex;
    flex: 1;
    gap: 6px;
    align-items: center;
    min-width: 0;
    margin: 0;
    color: var(--el-text-color-primary);
    font-size: 12px;
    line-height: 18px;
    overflow-wrap: anywhere;
  }

  .mono { font-variant-numeric: tabular-nums; }
  .ellipsis { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }

  .copyButton {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 20px;
    height: 20px;
    padding: 0;
    color: var(--el-text-color-secondary);
    background: transparent;
    border: 0;
    border-radius: 4px;
    cursor: pointer;

    &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color, #eef0f4); }
    &:focus-visible { outline: 1.5px solid var(--el-color-primary); outline-offset: 1px; }
  }

  @media (max-width: 520px) {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
