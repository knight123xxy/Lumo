<template>
  <div class="homeAccount" :class="{ collapsed }">
    <el-dropdown class="accountDropdown" :trigger="['hover', 'click']" :hideTimeout="180" placement="top-start" popperClass="homeAccountMenu" @command="handleCommand" @visibleChange="(opened: boolean) => { if (opened) refreshBalance(); }">
      <button class="accountTrigger" type="button" :aria-label="loggedIn ? '账号与算力' : '更多'" aria-haspopup="menu">
        <icon-user-circle :size="20" aria-hidden="true" />
        <span v-if="loggedIn" class="accountInfo">
          <span class="accountName">{{ shortAccountName }}</span>
          <span v-if="showBalance" class="accountBalance" :title="`${translate('可用算力')} ${compactBalance || '—'}`">
            <span class="balanceLabel">{{ translate('可用算力') }}</span>
            <span class="balanceValue">{{ compactBalance || '—' }}</span>
          </span>
        </span>
        <span v-else class="moreLabel">{{ translate('更多') }}</span>
      </button>
      <template #dropdown>
        <div class="accountPanel">
          <header class="accountHead">
            <span class="headAvatar" aria-hidden="true"><icon-user-circle :size="30" /></span>
            <span class="headText">
              <span class="headName">{{ accountName }}</span>
              <span v-if="!publicWeb && mobileConnection.mode === 'remote' && mobileConnection.online === true" class="headDevice">
                {{ mobileConnectionLabel }}<template v-if="mobileConnection.name"> · {{ mobileConnection.name }}</template>
              </span>
            </span>
          </header>
          <!-- 341 §五：可用算力做成一块抬起的卡片，这是花钱产品最该显眼的信息。 -->
          <section v-if="loggedIn && showBalance" class="computeCard" aria-label="可用算力">
            <span class="computeLabel">{{ translate('可用算力') }}</span>
            <strong class="computeValue">{{ compactBalance || '—' }}</strong>
            <p v-if="balanceError" class="computeNote errorText">{{ balanceError }}</p>
            <div v-else-if="usagePercent !== undefined" class="usageRow">
              <span class="usageText">{{ translate('今日已用') }} {{ formatAmount(todayUsed) }}</span>
              <span class="usageTrack" aria-hidden="true"><span class="usageFill" :style="{ width: `${usagePercent}%` }" /></span>
            </div>
          </section>
          <el-dropdown-menu class="accountMenu">
            <el-dropdown-item class="accountMenuItem" :icon="IconSunMoon" command="appearance">{{ translate('外观') }}</el-dropdown-item>
            <el-dropdown-item class="accountMenuItem" :icon="IconLanguage" command="language">{{ translate('语言') }}</el-dropdown-item>
            <el-dropdown-item class="accountMenuItem" :icon="IconUserCircle" command="account">{{ desktopAccount || (publicWeb && currentUser?.role === 'user') ? translate('账户与算力') : translate('账号') }}</el-dropdown-item>
            <el-dropdown-item v-if="desktopAccount || (publicWeb && currentUser?.role === 'user')" class="accountMenuItem" :icon="IconCreditCard" command="redeem" :disabled="redeeming || loggingOut">{{ translate('兑换充值卡') }}</el-dropdown-item>
            <el-dropdown-item class="accountMenuItem" :icon="IconSettings" command="settings">{{ translate('设置') }}</el-dropdown-item>
            <el-dropdown-item class="accountMenuItem" :icon="IconHelpCircle" command="help">{{ translate('帮助') }}</el-dropdown-item>
          </el-dropdown-menu>
          <!-- 341 §五：登出用红色放在弹出层底部，危险操作远离主路径。 -->
          <button v-if="loggedIn" class="accountLogout" type="button" :disabled="loggingOut || redeeming" @click="handleCommand('logout')">
            <component :is="IconLogout" :size="15" aria-hidden="true" />
            {{ translate('登出账号') }}
          </button>
        </div>
      </template>
    </el-dropdown>
    <button v-if="hasDesktopUpdate" class="updateButton" type="button" :title="translate('有新版本可用')" :aria-label="translate('有新版本可用')" @click="emit('openUpdate')">
      <icon-download :size="16" aria-hidden="true" />
      <span class="updateDot" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconCreditCard, IconDownload, IconHelpCircle, IconLanguage, IconLogout, IconSettings, IconSunMoon, IconUserCircle } from "@tabler/icons-vue";
import { locale, translate } from "@lumo/i18n/vue";
import type { Login, PreviewData } from "@lumo/server/channel";
import http from "@/lib/http";
import { desktopAccountUser, desktopAccountRequest } from "@/lib/lumoAccountService";
import { multiTenantEnabled, settings, lumoAccountToken } from "@/stores/settings";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { userAccount } from "@/stores/userAccount";
import { hasDesktopUpdate } from "@/stores/desktopUpdate";
import { accountLoggedIn, logoutAccount } from "@/lib/accountSession";
import { mobileConnection, mobileConnectionLabel } from "@/lib/mobile";

defineProps<{ collapsed: boolean }>();
const emit = defineEmits<{ openSettings: [panelId?: string]; openAccount: []; openUpdate: [] }>();
const desktopAccount = desktopAccountUser;
const loggedIn = computed(() => accountLoggedIn());
const accountName = computed(() => (publicWeb.value ? currentUser.value?.userName : desktopAccount.value?.userName ?? (settings.value.lumoAccount as Partial<Login> | null)?.info?.userName) || translate("未登录"));
const shortAccountName = computed(() => {
  const name = accountName.value;
  const prefix = name.includes("@") ? name.split("@")[0] || name : name;
  const characters = Array.from(prefix);
  return characters.length > 10 ? `${characters.slice(0, 10).join("")}…` : prefix;
});
const showBalance = computed(() => loggedIn.value && (publicWeb.value ? currentUser.value?.role === "user" : !!desktopAccount.value || !multiTenantEnabled.value));
const { redeeming, redeemCard } = userAccount;
const lumoPreview = ref<PreviewData>();
const desktopBalanceError = ref("");
const moneyFormat = computed(() => new Intl.NumberFormat(locale.value, { style: "currency", currency: "CNY", minimumFractionDigits: 0, maximumFractionDigits: 2 }));
const compactBalance = computed(() => availableAmount.value === undefined ? "" : moneyFormat.value.format(availableAmount.value));
const balanceError = computed(() => publicWeb.value || desktopAccount.value ? userAccount.balanceError.value : desktopBalanceError.value);
// 可用算力统一取数值，卡片与常驻条共用一份，避免「格式化字符串」和「用量百分比」各算一次。
const availableAmount = computed(() => {
  if (publicWeb.value || desktopAccount.value) {
    const wallet = userAccount.balance.value?.wallets.find(item => item.currency === "CNY");
    return wallet ? Number(wallet.available) : undefined;
  }
  return lumoPreview.value?.totalPoints;
});
// ACT: 用量指示按 341 §五 二选一，这里取「今日已用」。多租户余额快照只带最近 20 笔流水，
// 今日流水超过 20 笔时会低估计量；本地算力汇账号走 daily 汇总，是准确值。
const todayUsed = computed(() => {
  if (publicWeb.value || desktopAccount.value) {
    const transactions = userAccount.balance.value?.transactions;
    if (!transactions) return undefined;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return transactions
      .filter(item => item.kind === "model" && item.status === "settled" && item.createdAt >= start.getTime())
      .reduce((total, item) => total + Number(item.amount), 0);
  }
  const daily = lumoPreview.value?.daily;
  if (!daily?.length) return undefined;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return (daily.find(item => item.date === today) ?? daily[daily.length - 1])?.total;
});
const usagePercent = computed(() => {
  const used = todayUsed.value;
  const available = availableAmount.value;
  if (used === undefined || available === undefined || used + available <= 0) return undefined;
  return Math.min(100, Math.round((used / (used + available)) * 100));
});
const loggingOut = ref(false);
let controller: AbortController | undefined;

function formatAmount(value?: number) {
  return typeof value === "number" && Number.isFinite(value) ? moneyFormat.value.format(value) : "—";
}

async function refreshBalance() {
  controller?.abort();
  if (!showBalance.value || document.hidden) return;
  if (publicWeb.value || desktopAccount.value) return userAccount.refreshBalance();
  if (!lumoAccountToken.value) return;
  const request = new AbortController();
  controller = request;
  desktopBalanceError.value = "";
  try {
    const token = lumoAccountToken.value;
    const result = await http<PreviewData>({ method: "GET", url: "/api/channel/account/getPreviewData", signal: request.signal, headers: { Authorization: `Bearer ${token}` } });
    if (!request.signal.aborted && lumoAccountToken.value === token) lumoPreview.value = result;
  } catch (error) {
    if (!request.signal.aborted) desktopBalanceError.value = error instanceof Error ? error.message : translate("加载余额失败，请刷新重试");
  }
}

async function handleCommand(command: string) {
  // ACT(task-103)：账户菜单补「设置」入口——外部资源/模型等提示都写「设置 → …」，此前菜单里没有设置项。
  if (command === "settings") {
    emit("openSettings");
    return;
  }
  if (command === "appearance" || command === "language" || command === "help") {
    emit("openSettings", command === "appearance" ? "appearance" : command === "language" ? "general" : "about");
    return;
  }
  if (command === "account") emit("openAccount");
  if (command === "redeem") {
    const accountId = (desktopAccount.value ?? currentUser.value)?.id;
    if (!(desktopAccount.value || (publicWeb.value && currentUser.value?.role === "user")) || redeeming.value || loggingOut.value) return;
    await ElMessageBox.prompt(translate("输入充值卡密"), translate("兑换充值卡"), {
      inputType: "password", inputPattern: /^\s*[a-f0-9]{32}\s*$/i,
      inputErrorMessage: translate("请输入有效的充值卡密"),
      confirmButtonText: translate("兑换"), cancelButtonText: translate("取消"),
      beforeClose: async (action, instance, done) => {
        if (instance.confirmButtonLoading) return;
        if (action !== "confirm" || (desktopAccount.value ?? currentUser.value)?.id !== accountId || !showBalance.value) { done(); return; }
        instance.confirmButtonLoading = true;
        try {
          if (await redeemCard(instance.inputValue.trim())) {
            ElMessage.success(translate("充值卡已兑换"));
            done();
          }
        } catch (error) {
          ElMessage.error(error instanceof Error ? error.message : translate("兑换失败，请重试"));
        } finally { instance.confirmButtonLoading = false; }
      },
    }).catch(() => null);
    return;
  }
  if (command !== "logout" || loggingOut.value || redeeming.value) return;
  try {
    await ElMessageBox.confirm(translate("登出后需要重新登录才能使用账号相关功能。"), translate("登出账号"),
      { type: "warning", confirmButtonText: translate("登出"), cancelButtonText: translate("取消"), confirmButtonClass: "el-button--danger" });
  } catch {
    return;
  }
  loggingOut.value = true;
  try {
    await logoutAccount();
    ElMessage.success(translate("已退出登录"));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("退出登录失败"));
  } finally {
    loggingOut.value = false;
  }
}

watch([publicWeb, currentUser, desktopAccount, lumoAccountToken, multiTenantEnabled, locale], () => {
  controller?.abort();
  lumoPreview.value = undefined;
  desktopBalanceError.value = "";
  void refreshBalance();
}, { immediate: true, flush: "sync" });
window.addEventListener("focus", refreshBalance);
document.addEventListener("visibilitychange", refreshBalance);
onBeforeUnmount(() => {
  controller?.abort();
  window.removeEventListener("focus", refreshBalance);
  document.removeEventListener("visibilitychange", refreshBalance);
});
</script>

<style lang="scss" scoped>
.homeAccount {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;

  .accountDropdown { flex: 1; min-width: 0; }

  .accountTrigger {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
    min-height: 40px;
    padding: 8px;
    border: 0;
    border-radius: var(--ui-radius);
    background: transparent;
    color: var(--el-text-color-primary);
    font: inherit;
    font-size: var(--fs-body-sm);
    text-align: start;
    cursor: pointer;

    > svg { flex-shrink: 0; }
    .accountInfo {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      justify-content: center;
      flex: 1;
      min-width: 0;
      gap: 1px;

      .accountName, .accountBalance { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .accountName { min-width: 0; font-weight: 500; }
      // 341 §七：可用算力是花钱产品最该显眼的信息，左下角不再是一个无单位的小数字。
      .accountBalance {
        display: inline-flex;
        gap: 4px;
        align-items: baseline;
        color: var(--el-text-color-secondary);
        font-size: var(--fs-caption);
        font-variant-numeric: tabular-nums;
        .balanceLabel { font-size: var(--fs-caption-2); }
        .balanceValue { color: var(--el-text-color-regular); font-weight: 500; }
      }
    }
    .moreLabel { color: var(--el-text-color-regular); font-size: var(--fs-body); }
    &:hover { background: var(--el-fill-color-light); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  }

  .updateButton {
    position: relative;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: var(--ui-radius);
    background: var(--el-color-primary-light-9);
    color: var(--el-color-primary);
    cursor: pointer;

    &:hover { background: var(--el-color-primary-light-8); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    .updateDot { position: absolute; inset-block-start: 5px; inset-inline-end: 5px; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
  }

  &.collapsed {
    flex-direction: column;
    .accountDropdown { width: 100%; }
    .accountTrigger {
      justify-content: center;
      min-height: 42px;
      padding: 0;
      .accountInfo, .moreLabel { display: none; }
    }
  }
}
</style>

<style lang="scss">
.homeAccountMenu {
  min-width: 248px;
  max-width: calc(100vw - 24px);

  .accountPanel {
    display: flex;
    flex-direction: column;
    padding: 8px;
  }

  .accountHead {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 6px 8px 10px;

    .headAvatar { display: grid; flex-shrink: 0; place-items: center; color: var(--el-text-color-secondary); }
    .headText { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
    .headName { color: var(--el-text-color-primary); font-size: var(--fs-body); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .headDevice { color: var(--el-text-color-secondary); font-size: var(--fs-caption); }
  }

  .computeCard {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px 14px;
    // 338 C1 §四 / 341 §五：抬起卡片用阴影脱离层 + 细边框，不用色块。
    background: var(--el-bg-color-overlay);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-1);

    .computeLabel { color: var(--el-text-color-secondary); font-size: var(--fs-caption); }
    .computeValue { color: var(--el-text-color-primary); font-size: var(--fs-title); font-weight: 600; font-variant-numeric: tabular-nums; }
    .computeNote { margin: 4px 0 0; font-size: var(--fs-caption-2); }
    .errorText { color: var(--el-color-danger); }

    .usageRow {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-top: 8px;

      .usageText { flex-shrink: 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption-2); font-variant-numeric: tabular-nums; }
      .usageTrack { flex: 1; height: 6px; overflow: hidden; background: var(--el-fill-color); border-radius: var(--radius-full); }
      .usageFill { display: block; height: 100%; background: var(--color-brand); border-radius: var(--radius-full); }
    }
  }

  .accountMenu {
    padding: 4px 0;

    .accountMenuItem {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 40px;
      padding: 8px 12px;
      border-radius: var(--radius-lg);
      font-size: var(--fs-body);

      > .el-icon { margin-right: 0; }
    }
  }

  // 341 §五：红色登出固定底部，与菜单项用分隔线分开。
  .accountLogout {
    display: flex;
    gap: 6px;
    align-items: center;
    width: calc(100% - 8px);
    margin: 4px 4px 2px;
    padding: 9px 10px;
    color: var(--el-color-danger);
    font: inherit;
    font-size: var(--fs-body-sm);
    background: transparent;
    border: 0;
    border-top: 1px solid var(--color-divider);
    border-radius: var(--radius-lg);
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--el-color-danger-light-9); }
    &:disabled { cursor: default; opacity: .6; }
    &:focus-visible { outline: 2px solid var(--el-color-danger); outline-offset: 2px; }
  }
}
</style>
