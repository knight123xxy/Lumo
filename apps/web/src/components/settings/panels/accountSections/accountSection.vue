<template>
  <div ref="shellRoot" class="accountSection"
    :class="{ sectionProfile: !fallbackFull && section === 'profile', sectionBilling: !fallbackFull && section === 'billing', sectionRedeem: !fallbackFull && section === 'redeem' }">
    <!-- 用量：包内 account 组件没有用量区块，这里只用现有余额快照做展示计算，不新增数据源、不改数据流。
         不依赖 official——本地模式下同样出数字卡（无余额数据时为空态）。 -->
    <section v-if="section === 'usage'" class="usageView" :aria-busy="balanceLoading">
        <el-alert v-if="balanceError" :title="balanceError" type="error" :closable="false" showIcon />
        <div class="usageCards">
          <section v-for="card in usageCards" :key="card.label" class="usageCard">
            <span class="usageCardLabel">{{ card.label }}</span>
            <strong class="usageCardValue">{{ card.value }}</strong>
          </section>
        </div>
        <section class="usageTrend" aria-labelledby="usageTrendTitle">
          <header class="trendHeader">
            <h3 id="usageTrendTitle">{{ translate('最近 7 天消耗') }}</h3>
            <span class="trendNote">{{ translate('按最近 20 笔流水统计') }}</span>
          </header>
          <ol class="trendBars">
            <li v-for="day in weekly" :key="day.key" :title="`${day.key} ${moneyFormat.format(day.amount)}`">
              <span class="barTrack"><span class="barFill" :style="{ height: `${barHeight(day.amount)}%` }" /></span>
              <span class="barLabel">{{ day.label }}</span>
            </li>
          </ol>
          <p v-if="!hasUsage" class="usageEmpty">{{ translate('暂无用量数据，发生一次模型调用后这里会显示消耗。') }}</p>
        </section>
    </section>
    <template v-else-if="official">
      <!-- 账单/兑换只对普通消费账号有意义，管理员账号给一句空态而不是空白面板。 -->
      <p v-if="section !== 'profile' && !isConsumer" class="sectionEmpty">
        {{ translate('当前账号类型没有账单或兑换记录。') }}
      </p>
      <!-- 个人资料 / 账单记录 / 兑换充值：薄壳转调包内组件，只用 CSS 指定显示哪个区块，不改包结构。 -->
      <userAccountView v-else :key="identity?.id"
        :request="desktopAccountUser ? desktopAccountRequest : http"
        :userName="identity?.userName ?? ''" :role="identity?.role" :active="visible !== false"
        :balance="balance" :balancePage="balancePage" :balanceLoading="balanceLoading"
        :balanceError="balanceError" :redeeming="redeeming"
        :refreshBalance="refreshBalance" :redeemCard="redeemCard"
        @loggedOut="emit('loggedOut')" />
    </template>
    <!-- 本地模式（未启用多租户账号服务）：复用本地账号面板，用 initialTab 指到对应标签。 -->
    <localAccountView v-else :visible="visible" :initialTab="localTab" />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from "vue";
import { locale, translate } from "@lumo/i18n/vue";
import { desktopAccountUser, desktopAccountRequest } from "@/lib/lumoAccountService";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { userAccount as accountState } from "@/stores/userAccount";
import http from "@/lib/http";

type SectionId = "profile" | "usage" | "billing" | "redeem";
const props = withDefaults(defineProps<{ section: SectionId; visible?: boolean; official?: boolean }>(), { visible: true, official: false });
const emit = defineEmits<{ loggedOut: [] }>();

const userAccountView = defineAsyncComponent(() => import("@lumo/multi-tenant-user-web/account"));
const localAccountView = defineAsyncComponent(() => import("../account/index.vue"));

const identity = computed(() => desktopAccountUser.value ?? currentUser.value);
// ACT: 薄壳靠包内 class 做区块显隐；包升级改了 class 时整页会变空白，
// 这里兜底检测——目标区块找不到就回退为显示完整包组件（宁可多显示，不能空白）。
const shellRoot = ref<HTMLElement>();
const fallbackFull = ref(false);
const knownBlocks = [".identityRow", ".billingSection", ".accountActions", ".transactions", ".redeemForm"];
const keepAnchors: Record<SectionId, string> = { profile: ".identityRow", usage: "", billing: ".transactions", redeem: ".redeemForm" };
async function detectBlocks() {
  await nextTick();
  const root = shellRoot.value;
  if (!root || !official.value || props.section === "usage") { fallbackFull.value = false; return; }
  const hasKnownBlock = knownBlocks.some(selector => root.querySelector(selector));
  const keepAnchor = keepAnchors[props.section];
  const keepVisible = !keepAnchor || Boolean(root.querySelector(keepAnchor));
  fallbackFull.value = !hasKnownBlock || !keepVisible;
}
onMounted(() => void detectBlocks());
watch(() => [props.section, official.value, props.visible, balanceLoading.value] as const, () => void detectBlocks(), { flush: "post" });
const isConsumer = computed(() => identity.value?.role === "user");
const official = computed(() => props.official || Boolean(publicWeb.value) || Boolean(desktopAccountUser.value));
// 本地面板没有独立用量/账单 tab 的区分，按语义映射到最接近的标签。
const localTab = computed(() => props.section === "billing" ? "taskRecords" : props.section === "redeem" ? "wallet" : "overview");
const { balance, balancePage, balanceLoading, balanceError, redeeming, refreshBalance, redeemCard } = accountState;

watch(() => [props.visible, props.section] as const, ([visible, section]) => {
  if (visible && section === "usage") void refreshBalance();
}, { immediate: true });

const moneyFormat = computed(() => new Intl.NumberFormat(locale.value, { style: "currency", currency: "CNY", maximumFractionDigits: 2 }));
const pad = (value: number) => String(value).padStart(2, "0");
function dayKey(timestamp: number) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function lastDays(count: number) {
  const keys: string[] = [];
  for (let index = count - 1; index >= 0; index--) keys.push(dayKey(Date.now() - index * 86400000));
  return keys;
}
const settledModelTransactions = computed(() => (balance.value?.transactions ?? [])
  .filter(item => item.kind === "model" && item.status === "settled"));
const spendByDay = computed(() => {
  const map = new Map<string, number>();
  for (const item of settledModelTransactions.value) {
    const key = dayKey(item.createdAt);
    map.set(key, (map.get(key) ?? 0) + Number(item.amount));
  }
  return map;
});
const hasUsage = computed(() => settledModelTransactions.value.length > 0);
const todayKey = dayKey(Date.now());
const sumDays = (count: number) => lastDays(count).reduce((total, key) => total + (spendByDay.value.get(key) ?? 0), 0);
const weekly = computed(() => lastDays(7).map(key => ({ key, label: key.slice(5), amount: spendByDay.value.get(key) ?? 0 })));
const weekPeak = computed(() => Math.max(1, ...weekly.value.map(item => item.amount)));
const usageCards = computed(() => [
  { label: translate("今日消耗"), value: moneyFormat.value.format(spendByDay.value.get(todayKey) ?? 0) },
  { label: translate("近 7 天"), value: moneyFormat.value.format(sumDays(7)) },
  { label: translate("近 30 天"), value: moneyFormat.value.format(sumDays(30)) },
  { label: translate("单日峰值"), value: moneyFormat.value.format(Math.max(0, ...spendByDay.value.values())) },
  { label: translate("活跃天数"), value: String(spendByDay.value.size) },
]);
function barHeight(amount: number) {
  return Math.max(2, Math.round((amount / weekPeak.value) * 100));
}
</script>

<style scoped lang="scss">
// 薄壳只做区块取舍：只显示本面板需要的部分，包内组件的文案、表格、格式化保持不变。
// profile：只留身份行（登出在导航底部，不再重复）
.accountSection.sectionProfile {
  :deep(.billingSection),
  :deep(.accountActions) { display: none; }
}

// billing：只留余额头 + 流水表
.accountSection.sectionBilling {
  :deep(.identityRow),
  :deep(.redeemForm),
  :deep(.walletList),
  :deep(.accountActions) { display: none; }
}

// redeem：只留余额头 + 兑换卡密 + 钱包余额
.accountSection.sectionRedeem {
  :deep(.identityRow),
  :deep(.transactions),
  :deep(.accountActions) { display: none; }
}

.sectionEmpty {
  margin: 0;
  padding: 24px 0;
  color: var(--color-text-3);
  font-size: var(--fs-body-sm);
}

.usageView {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.usageCards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;

  .usageCard {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 14px 16px;
    background: var(--color-bg-panel);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
  }

  .usageCardLabel { color: var(--color-text-3); font-size: var(--fs-caption); }
  .usageCardValue { color: var(--color-text-1); font-size: var(--fs-title); font-weight: 600; font-variant-numeric: tabular-nums; }
}

.usageTrend {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  background: var(--color-bg-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);

  .trendHeader {
    display: flex;
    gap: 12px;
    align-items: baseline;
    justify-content: space-between;

    h3 { margin: 0; color: var(--color-text-1); font-size: var(--fs-body-strong); font-weight: 600; }
    .trendNote { color: var(--color-text-3); font-size: var(--fs-caption); }
  }

  .trendBars {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 8px;
    align-items: end;
    height: 140px;
    padding: 0;
    margin: 0;
    list-style: none;

    li { display: flex; flex-direction: column; gap: 6px; align-items: center; height: 100%; justify-content: flex-end; }

    .barTrack {
      display: flex;
      align-items: flex-end;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--color-bg-hover);
      border-radius: var(--radius-sm);
    }

    .barFill { display: block; width: 100%; background: var(--color-brand); border-radius: var(--radius-sm); }
    .barLabel { color: var(--color-text-3); font-size: var(--fs-caption-2); font-variant-numeric: tabular-nums; }
  }

  .usageEmpty { margin: 0; color: var(--color-text-3); font-size: var(--fs-body-sm); }
}
</style>
