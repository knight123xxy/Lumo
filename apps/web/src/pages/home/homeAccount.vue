<template>
  <div class="homeAccount" :class="{ collapsed }">
    <el-dropdown class="accountDropdown" trigger="click" placement="top-start" popperClass="homeAccountMenu" @command="handleCommand" @visibleChange="(opened: boolean) => { if (opened) refreshBalance(); }">
      <button class="accountTrigger" type="button" :aria-label="loggedIn ? '账号与余额' : '更多'" :title="loggedIn ? accountName : '更多'" aria-haspopup="menu">
        <icon-user-circle :size="20" aria-hidden="true" />
        <span v-if="loggedIn" class="accountInfo">
          <span class="accountName">{{ accountName }}</span>
          <span v-if="showBalance" class="accountBalance" :title="balanceError || balanceText"><span>{{ publicWeb || desktopAccount ? translate('可用余额') : '余额' }}</span><span>{{ balanceText || '—' }}</span></span>
        </span>
        <span v-if="!loggedIn" class="moreLabel">更多</span>
        <icon-chevron-down v-if="loggedIn" class="accountChevron" :size="14" aria-hidden="true" />
      </button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-if="publicWeb && loggedIn" class="accountMenuItem" :icon="IconUserCircle" command="account">{{ currentUser?.role === 'user' ? translate('账号与余额') : translate('账号') }}</el-dropdown-item>
          <el-dropdown-item class="accountMenuItem" :icon="IconSettings" command="settings">设置</el-dropdown-item>
          <el-dropdown-item v-if="!publicWeb" class="accountMenuItem" :class="{ connected: deviceHubEnabled || mobileConnection.online === true }" command="deviceLink" :icon="deviceHubEnabled || mobileConnection.mode === 'remote' ? IconDeviceDesktop : IconQrcode">
            <span>{{ mobileConnectionLabel }}</span>
          </el-dropdown-item>
          <el-dropdown-item class="accountMenuItem" :icon="IconBrandGithub" command="github">Github</el-dropdown-item>
          <el-dropdown-item v-if="publicWeb && currentUser?.role === 'user'" class="accountMenuItem" command="redeem" :disabled="redeeming || loggingOut">{{ translate('兑换充值卡') }}</el-dropdown-item>
          <el-dropdown-item v-if="loggedIn && !desktopAccount" class="accountMenuItem" :icon="IconLogout" command="logout" :disabled="loggingOut || redeeming">退出登录</el-dropdown-item>
          <el-dropdown-item v-if="!publicWeb && !loggedIn" class="accountMenuItem" :icon="IconUserCircle" command="account">{{ translate('账号') }}</el-dropdown-item>
          <el-dropdown-item v-if="!publicWeb && lumoAccountServiceUrl" class="accountMenuItem" :icon="desktopAccount ? IconUserCircle : IconLogin" command="accountService">{{ desktopAccount ? translate('账号与积分') : translate('登录或注册') }}</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <el-badge class="updateBadge" isDot :hidden="!hasDesktopUpdate">
      <el-button class="updateButton" type="primary" plain size="small" :icon="IconDownload" :title="hasDesktopUpdate ? '发现新版本' : '检查更新'" aria-label="检查更新" @click="emit('openUpdate')"><span class="updateLabel">新版</span></el-button>
    </el-badge>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconBrandGithub, IconDeviceDesktop, IconDownload, IconLogin, IconLogout, IconQrcode, IconSettings, IconUserCircle } from "@tabler/icons-vue";
import { locale, translate } from "@lumo/i18n/vue";
import type { Login, PreviewData } from "@lumo/server/channel";
import http from "@/lib/http";
import { lumoAccountServiceUrl, lumoAccountSummary, openLumoAccountService } from "@/lib/lumoAccountService";
import { multiTenantEnabled, saveSettings, settings, lumoAccountToken } from "@/stores/settings";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { userAccount } from "@/stores/userAccount";
import { hasDesktopUpdate } from "@/stores/desktopUpdate";
import { deviceHubEnabled, mobileConnection, mobileConnectionLabel } from "@/lib/mobile";

defineProps<{ collapsed: boolean }>();
const emit = defineEmits<{ openSettings: []; openAccount: []; openUpdate: []; openDeviceLink: [] }>();
const desktopAccount = computed(() => !publicWeb.value ? lumoAccountSummary.value : null);
const loggedIn = computed(() => publicWeb.value ? !!currentUser.value : !!(desktopAccount.value || lumoAccountToken.value));
const accountName = computed(() => (publicWeb.value ? currentUser.value?.userName : desktopAccount.value?.userName ?? (settings.value.lumoAccount as Partial<Login> | null)?.info?.userName) || translate("未登录"));
const showBalance = computed(() => loggedIn.value && (publicWeb.value ? currentUser.value?.role === "user" : !!desktopAccount.value || !multiTenantEnabled.value));
const { redeeming, redeemCard } = userAccount;
const desktopBalanceText = ref("");
const desktopBalanceError = ref("");
const balanceText = computed(() => publicWeb.value
  ? userAccount.balance.value?.wallets.map(wallet => `${wallet.available} ${wallet.currency}`).join(" / ") ?? ""
  : desktopAccount.value ? desktopAccount.value.wallets.map(wallet => `${wallet.available} ${wallet.currency}`).join(" / ") : desktopBalanceText.value);
const balanceError = computed(() => publicWeb.value ? userAccount.balanceError.value : desktopAccount.value ? "" : desktopBalanceError.value);
const loggingOut = ref(false);
const moneyFormat = computed(() => new Intl.NumberFormat(locale.value, { style: "currency", currency: "CNY", minimumFractionDigits: 0, maximumFractionDigits: 2 }));
let controller: AbortController | undefined;

async function refreshBalance() {
  controller?.abort();
  if (!showBalance.value || document.hidden) return;
  if (publicWeb.value) return userAccount.refreshBalance();
  if (desktopAccount.value || !lumoAccountToken.value) return;
  const request = new AbortController();
  controller = request;
  desktopBalanceError.value = "";
  try {
    const token = lumoAccountToken.value;
    const result = await http<PreviewData>({ method: "GET", url: "/api/channel/account/getPreviewData", signal: request.signal, headers: { Authorization: `Bearer ${token}` } });
    if (!request.signal.aborted && lumoAccountToken.value === token) desktopBalanceText.value = moneyFormat.value.format(result.totalPoints);
  } catch (error) {
    if (!request.signal.aborted) desktopBalanceError.value = error instanceof Error ? error.message : translate("加载余额失败，请刷新重试");
  }
}

async function handleCommand(command: string) {
  if (command === "settings") emit("openSettings");
  if (command === "account") emit("openAccount");
  if (command === "accountService" && !publicWeb.value) openLumoAccountService();
  if (command === "deviceLink") emit("openDeviceLink");
  if (command === "github") window.open("https://github.com/knight123xxy/Lumo", "_blank", "noopener,noreferrer");
  if (command === "redeem") {
    const accountId = currentUser.value?.id;
    if (!publicWeb.value || currentUser.value?.role !== "user" || redeeming.value || loggingOut.value) return;
    await ElMessageBox.prompt(translate("输入充值卡密"), translate("兑换充值卡"), {
      inputType: "password", inputPattern: /^\s*[a-f0-9]{32}\s*$/i,
      inputErrorMessage: translate("请输入有效的充值卡密"),
      confirmButtonText: translate("兑换"), cancelButtonText: translate("取消"),
      beforeClose: async (action, instance, done) => {
        if (instance.confirmButtonLoading) return;
        if (action !== "confirm" || currentUser.value?.id !== accountId || !showBalance.value || !publicWeb.value) { done(); return; }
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
  loggingOut.value = true;
  try {
    if (publicWeb.value) {
      await http({ method: "POST", url: "/api/multiTenant/user/logout" });
      window.location.reload();
    } else {
      const token = lumoAccountToken.value;
      const saved = await saveSettings(() => lumoAccountToken.value === token ? { lumoAccount: null } : undefined);
      if (saved) ElMessage.success("已退出登录");
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("退出登录失败"));
  } finally {
    loggingOut.value = false;
  }
}

watch([publicWeb, currentUser, lumoAccountToken, multiTenantEnabled, locale], () => {
  controller?.abort();
  desktopBalanceText.value = "";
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
  gap: 10px;
  min-width: 0;

  .accountDropdown { flex: 1; min-width: 0; }

  .accountTrigger {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
    min-height: 48px;
    padding: 8px;
    border: 0;
    border-radius: var(--ui-radius);
    background: transparent;
    color: var(--el-text-color-primary);
    font: inherit;
    font-size: 13px;
    text-align: start;
    cursor: pointer;

    .accountInfo {
      display: grid;
      flex: 1;
      min-width: 0;
      gap: 4px;

      .accountName { min-width: 0; overflow: hidden; font-size: 14px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
      .accountBalance { display: flex; align-items: baseline; gap: 6px; min-width: 0; color: var(--el-text-color-secondary); font-size: 12px; font-variant-numeric: tabular-nums; span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }
    }
    .accountChevron { flex-shrink: 0; color: var(--el-text-color-secondary); }
    .moreLabel { color: var(--el-text-color-regular); font-size: 14px; }
    &:hover { background: var(--el-fill-color-light); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
  }

  .updateBadge {
    flex-shrink: 0;

    .updateButton { min-height: 32px; margin: 0; padding-inline: 8px; }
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
    .updateLabel { display: none; }
    .updateBadge .updateButton { width: 42px; min-height: 36px; padding: 0; :deep(.el-icon + span) { margin-left: 0; } }
  }

  @media (max-width: 900px) {
    flex-direction: column;

    .accountDropdown { width: 100%; }
    .accountTrigger {
      justify-content: center;
      min-height: 42px;
      padding: 0;
      .accountInfo, .moreLabel { display: none; }
    }
    .updateLabel { display: none; }
    .updateBadge .updateButton { width: 42px; min-height: 36px; padding: 0; :deep(.el-icon + span) { margin-left: 0; } }
  }
}
</style>

<style lang="scss">
.homeAccountMenu {
  min-width: 216px;
  max-width: calc(100vw - 24px);

  .el-dropdown-menu { padding: 6px; }

  .accountMenuItem {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 42px;
    padding: 8px 12px;
    border-radius: var(--ui-radius);
    font-size: 14px;

    > .el-icon { margin-right: 0; }
    &.connected { color: var(--el-color-success); }
  }
}
</style>
