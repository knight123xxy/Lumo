<template>
  <div class="accountSection">
    <!-- 用量：包内组件没有用量区块，只用现有余额快照做展示计算，不新增数据源、不改数据流。 -->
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
        <p v-if="!hasUsage" class="emptyText">{{ translate('暂无用量数据，发生一次模型调用后这里会显示消耗。') }}</p>
      </section>
    </section>

    <!-- 账单记录：只放余额总览 + 交易流水 + 分页（薄壳自渲染，读同一个 userAccount store）。 -->
    <section v-else-if="section === 'billing'" class="billingView" :aria-busy="balanceLoading">
      <p v-if="!isConsumer" class="emptyText">{{ translate('当前账号类型没有账单记录。') }}</p>
      <template v-else>
        <section class="sectionCard" aria-labelledby="billingBalanceTitle">
          <header class="sectionHead">
            <h3 id="billingBalanceTitle">{{ translate('余额总览') }}</h3>
            <el-button size="small" :loading="balanceLoading" :disabled="redeeming || balanceLoading" @click="refreshBalance()">{{ translate('刷新') }}</el-button>
          </header>
          <el-alert v-if="balanceError" :title="balanceError" type="error" :closable="false" showIcon />
          <dl v-if="cnyWallet" class="balanceGrid">
            <div><dt>{{ translate('余额') }}</dt><dd>{{ money(cnyWallet.balance) }}</dd></div>
            <div><dt>{{ translate('已预占') }}</dt><dd>{{ money(cnyWallet.reserved) }}</dd></div>
            <div><dt>{{ translate('可用余额') }}</dt><dd>{{ money(cnyWallet.available) }}</dd></div>
          </dl>
          <el-skeleton v-else-if="balanceLoading" :rows="2" animated />
        </section>

        <section class="sectionCard" aria-labelledby="billingListTitle">
          <h3 id="billingListTitle">{{ translate('交易流水') }}</h3>
          <p v-if="!transactions.length" class="emptyText">{{ translate('暂无账单数据') }}</p>
          <p v-if="!transactions.length" class="emptyHint">{{ translate('你在本地模式下使用自己的算力汇 Key 生成，这些不会计入 Lumo 账单；切换到官方模型后，消费会显示在这里。') }}</p>
          <div v-else class="tableScroll">
            <table>
              <thead><tr>
                <th scope="col">{{ translate('时间') }}</th>
                <th scope="col">{{ translate('类型') }}</th>
                <th scope="col" class="amountCell">{{ translate('金额') }}</th>
                <th scope="col">{{ translate('状态') }}</th>
                <th scope="col">{{ translate('说明') }}</th>
              </tr></thead>
              <tbody>
                <template v-for="item in transactions" :key="item.id">
                  <tr class="billingRow" :class="{ expanded: expandedIds.has(item.id) }"
                    role="button" tabindex="0" :aria-expanded="expandedIds.has(item.id)"
                    :aria-label="translate(expandedIds.has(item.id) ? '收起明细' : '展开明细')"
                    @click="toggleDetails(item.id)" @keydown.enter.prevent="toggleDetails(item.id)" @keydown.space.prevent="toggleDetails(item.id)">
                    <td class="timeCell"><span class="rowChevron" aria-hidden="true">{{ expandedIds.has(item.id) ? "▾" : "▸" }}</span>{{ formatTime(item.createdAt) }}</td>
                    <td>{{ item.kind === "credit" ? translate("增加余额") : translate("模型调用") }}</td>
                    <td class="amountCell">{{ formatAmount(item) }}</td>
                    <td>{{ statusLabel(item.status) }}</td>
                    <td class="noteCell">{{ item.label || item.note }}</td>
                  </tr>
                  <tr v-if="expandedIds.has(item.id)" class="detailsRow">
                    <td colspan="5"><billingDetails :transaction="item" /></td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <div v-if="transactions.length" class="pagination">
            <el-button size="small" :disabled="balanceLoading || balancePage <= 1" @click="refreshBalance(balancePage - 1)">{{ translate('上一页') }}</el-button>
            <span class="pageText" aria-live="polite">{{ balancePage }}</span>
            <el-button size="small" :disabled="balanceLoading || !balance?.hasMore" @click="refreshBalance(balancePage + 1)">{{ translate('下一页') }}</el-button>
          </div>
        </section>
      </template>
    </section>

    <!-- 充值记录：只放卡密兑换 + 充值入口 + 钱包来源（不出现流水表）。 -->
    <section v-else-if="section === 'redeem'" class="redeemView" :aria-busy="balanceLoading">
      <p v-if="!isConsumer" class="emptyText">{{ translate('当前账号类型不支持卡密充值。') }}</p>
      <template v-else>
        <section class="sectionCard" aria-labelledby="redeemWalletTitle">
          <h3 id="redeemWalletTitle">{{ translate('钱包来源') }}</h3>
          <el-alert v-if="balanceError" :title="balanceError" type="error" :closable="false" showIcon />
          <dl v-if="cnyWallet" class="balanceGrid compact">
            <div><dt>{{ translate('可用余额') }}</dt><dd class="walletAvailable">{{ money(cnyWallet.available) }}</dd></div>
          </dl>
          <el-skeleton v-else-if="balanceLoading" :rows="1" animated />
        </section>

        <section class="sectionCard" aria-labelledby="redeemCardTitle">
          <h3 id="redeemCardTitle">{{ translate('充值卡密') }}</h3>
          <form class="redeemForm" @submit.prevent="submitRedeem">
            <label for="settingsRedeemCode">{{ translate('输入充值卡密') }}</label>
            <div class="redeemFields">
              <el-input id="settingsRedeemCode" v-model="redeemCode" type="password" autocomplete="off" :maxlength="128" :disabled="redeemBusy" :aria-label="translate('输入充值卡密')" />
              <el-button nativeType="submit" :loading="redeemBusy" :disabled="redeemBusy || !redeemCode.trim()">{{ translate('兑换') }}</el-button>
            </div>
            <el-alert v-if="redeemError" :title="redeemError" type="error" :closable="false" showIcon />
            <p class="hintText">{{ translate('卡密由管理员或算力汇发放；兑换后金额直接进钱包，可在「账单记录」里查流水。') }}</p>
          </form>
        </section>

        <section v-if="computePortalUrl" class="sectionCard" aria-labelledby="redeemPortalTitle">
          <h3 id="redeemPortalTitle">{{ translate('充值入口') }}</h3>
          <p class="hintText">{{ translate('需要大额充值时，可前往算力汇充值后再回到这里查看余额。') }}</p>
          <el-button tag="a" :href="computePortalUrl" target="_blank" rel="noopener noreferrer">{{ translate('前往算力汇充值') }}</el-button>
        </section>
      </template>
    </section>

    <!-- 本地模式（未启用多租户账号服务）：复用本地账号面板，用 initialTab 指到对应标签。 -->
    <localAccountView v-else :visible="visible" :initialTab="localTab" />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { locale, translate } from "@lumo/i18n/vue";
import { desktopAccountUser } from "@/lib/lumoAccountService";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { userAccount as accountState } from "@/stores/userAccount";
import billingDetails from "@lumo/multi-tenant-user-web/billingDetails";

type SectionId = "profile" | "usage" | "billing" | "redeem";
const props = withDefaults(defineProps<{ section: SectionId; visible?: boolean; official?: boolean }>(), { visible: true, official: false });

const localAccountView = defineAsyncComponent(() => import("../account/index.vue"));
const identity = computed(() => desktopAccountUser.value ?? currentUser.value);
// task-62：账单行点击展开明细（再点收起）；只记录展开的 id，展开一行不影响其它行。
const expandedIds = ref(new Set<string>());
function toggleDetails(id: string) {
  const next = new Set(expandedIds.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  expandedIds.value = next;
}
const isConsumer = computed(() => identity.value?.role === "user");
const official = computed(() => props.official || Boolean(publicWeb.value) || Boolean(desktopAccountUser.value));
// 本地面板没有独立用量/账单 tab 的区分，按语义映射到最接近的标签。
const localTab = computed(() => props.section === "billing" ? "taskRecords" : props.section === "redeem" ? "wallet" : "overview");
const computePortalUrl = (import.meta.env.VITE_COMPUTE_PORTAL_URL as string | undefined)?.trim() || "https://api.ideamine.cn/";
const { balance, balancePage, balanceLoading, balanceError, redeeming, refreshBalance, redeemCard } = accountState;

// 官方账号进入用量/账单/充值时刷新余额快照；本地模式由本地面板自己加载。
watch(() => [props.visible, props.section, official.value] as const, ([visible, section, isOfficial]) => {
  if (visible && isOfficial && (section === "usage" || section === "billing" || section === "redeem")) void refreshBalance();
}, { immediate: true });

const moneyFormat = computed(() => new Intl.NumberFormat(locale.value, { style: "currency", currency: "CNY", maximumFractionDigits: 2 }));
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
const cnyWallet = computed(() => balance.value?.wallets.find(item => item.currency === "CNY"));
const transactions = computed(() => balance.value?.transactions ?? []);

function money(value?: string | number) {
  const amount = Number(value ?? 0);
  return moneyFormat.value.format(Number.isFinite(amount) ? amount : 0);
}
function formatTime(value: number) {
  const date = new Date(value);
  return value > 0 && Number.isFinite(date.getTime()) ? timeFormat.value.format(date) : translate("未记录");
}
function statusLabel(status: "reserved" | "settled" | "released") {
  return status === "reserved" ? translate("已预占") : status === "released" ? translate("已释放") : translate("已结算");
}
function formatAmount(item: { kind: "credit" | "model"; status: "reserved" | "settled" | "released"; amount: string; currency: string }) {
  if (item.status === "reserved") return translate("待结算");
  const sign = item.kind === "credit" ? "+" : item.status === "settled" && !/^0(?:\.0+)?$/.test(item.amount) ? "-" : "";
  return `${sign}${item.amount} ${item.currency}`;
}

// 卡密兑换：复用同一个 userAccount store 的 redeemCard，兑换成功后刷新余额快照。
const redeemCode = ref("");
const redeemBusy = ref(false);
const redeemError = ref("");
async function submitRedeem() {
  const code = redeemCode.value.trim();
  if (!code || redeemBusy.value) return;
  redeemBusy.value = true;
  redeemError.value = "";
  try {
    if (await redeemCard(code)) {
      ElMessage.success(translate("充值卡已兑换"));
      redeemCode.value = "";
    }
  } catch (error) {
    redeemError.value = error instanceof Error ? error.message : translate("兑换失败，请重试");
  } finally {
    redeemBusy.value = false;
  }
}

// ---- 用量（沿用 v6.1 的数字卡 + 7 天趋势；只用现有余额快照做展示计算） ----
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
const settledModelTransactions = computed(() => transactions.value.filter(item => item.kind === "model" && item.status === "settled"));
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
  { label: translate("今日消耗"), value: money(spendByDay.value.get(todayKey) ?? 0) },
  { label: translate("近 7 天"), value: money(sumDays(7)) },
  { label: translate("近 30 天"), value: money(sumDays(30)) },
  { label: translate("单日峰值"), value: money(Math.max(0, ...spendByDay.value.values())) },
  { label: translate("活跃天数"), value: String(spendByDay.value.size) },
]);
function barHeight(amount: number) {
  return Math.max(2, Math.round((amount / weekPeak.value) * 100));
}
</script>

<style scoped lang="scss">
.accountSection {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.sectionCard {
  padding: 16px;
  background: var(--color-bg-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);

  h3 { margin: 0 0 12px; color: var(--color-text-1); font-size: var(--fs-body-strong); font-weight: 600; }
}

.sectionHead {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;

  h3 { margin: 0; }
}

.balanceGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 12px;
  margin: 0;

  &.compact { grid-template-columns: minmax(140px, 220px); }

  div { display: flex; flex-direction: column; gap: 4px; }
  dt { color: var(--color-text-3); font-size: var(--fs-caption); }
  dd { margin: 0; color: var(--color-text-1); font-size: var(--fs-title-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
  .walletAvailable { color: var(--color-brand-active); }
}

.tableScroll {
  overflow-x: auto;

  table { width: 100%; border-collapse: collapse; }

  th, td {
    padding: 8px 10px;
    text-align: start;
    border-bottom: 1px solid var(--color-divider);
    font-size: var(--fs-body-sm);
    white-space: nowrap;
  }

  th { color: var(--color-text-3); font-size: var(--fs-caption); font-weight: 500; }
  .billingRow {
    cursor: pointer;

    &:hover, &.expanded { background: var(--color-bg-hover); }
    &:focus-visible { outline: 1.5px solid var(--el-color-primary); outline-offset: -2px; }
    .rowChevron { display: inline-block; width: 14px; color: var(--color-text-3); }
  }
  .detailsRow > td { padding: 0 0 10px; background: var(--color-bg-panel); }
  td { color: var(--color-text-1); }
  .timeCell, .amountCell { font-variant-numeric: tabular-nums; }
  .amountCell { text-align: end; }
  .noteCell { max-width: 320px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
}

.pagination {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  margin-top: 12px;

  .pageText { color: var(--color-text-2); font-size: var(--fs-body-sm); font-variant-numeric: tabular-nums; }
}

.redeemForm {
  display: flex;
  flex-direction: column;
  gap: 10px;

  label { color: var(--color-text-2); font-size: var(--fs-body-sm); }
}

.redeemFields {
  display: flex;
  gap: 8px;
  align-items: center;

  .el-input { flex: 1 1 200px; min-width: 0; }
}

.emptyHint {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--el-text-color-secondary);
}
.emptyText { margin: 0; color: var(--color-text-3); font-size: var(--fs-body-sm); }
.hintText { margin: 4px 0 0; color: var(--color-text-3); font-size: var(--fs-caption); line-height: 1.6; }

// ---- 用量视图（沿用 v6.1） ----
.usageView { display: flex; flex-direction: column; gap: 16px; }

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
}
</style>
