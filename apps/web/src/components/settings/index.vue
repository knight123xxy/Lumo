<template>
  <el-dialog v-model="visible" width="min(1120px, calc(100vw - 96px))" alignCenter appendToBody :showClose="false" :aria-label="translate('设置')" class="lumo-settings" modalClass="lumo-settings-overlay">
    <!-- 342/v6.2：TapNow 式两块——不设独立顶栏，「设置」标题放在左导航顶部，关闭 × 浮在右上角。 -->
    <div class="settings">
      <nav class="settingsNav" :aria-label="translate('设置分类')">
        <h1 class="settingsTitle">{{ translate('设置') }}</h1>
        <div class="navGroups">
          <div v-for="group in panelGroups" :key="group.label" class="settingsGroup" role="group" :aria-label="translate(group.label)">
            <span class="groupName" aria-hidden="true">{{ translate(group.label) }}</span>
            <button v-for="item in group.panels" :key="item.id" class="settingsItem" type="button"
              :aria-current="activePanel.id === item.id ? 'page' : undefined"
              :aria-label="item.id === 'about' && hasDesktopUpdate ? `${translate(item.label)}，${translate('有新版本可用')}` : undefined"
              @click="activePanel = item">
              <component :is="item.icon" :size="16" aria-hidden="true" />
              <span>{{ translate(item.label) }}</span>
              <span v-if="item.id === 'about' && hasDesktopUpdate" class="updateDot" aria-hidden="true" />
            </button>
          </div>
        </div>
        <!-- 341 §三：版本与「检查更新」固定在导航底部，更新是高频动作，不再两层才到。 -->
        <footer class="navFooter">
          <div v-if="identityName" class="navIdentity">
            <span class="navIdentityAvatar" aria-hidden="true">{{ identityInitial }}</span>
            <span class="navIdentityName" :title="identityName">{{ identityName }}</span>
          </div>
          <div class="navVersion">
            <span class="versionText">{{ currentVersion ? `v${currentVersion}` : translate('版本未知') }}</span>
            <button v-if="isLocalDesktop" class="checkUpdate" type="button" :disabled="checkingUpdate" @click="checkUpdate">
              <icon-refresh :size="13" :class="{ spinning: checkingUpdate }" aria-hidden="true" />
              {{ translate(checkingUpdate ? '正在检查' : '检查更新') }}
            </button>
            <span v-if="hasDesktopUpdate" class="updateDot" aria-hidden="true" />
          </div>
          <button v-if="loggedIn" class="navLogout" type="button" :disabled="loggingOut" @click="confirmLogout">
            <icon-logout :size="15" aria-hidden="true" />
            {{ translate('登出账号') }}
          </button>
        </footer>
      </nav>
      <button class="settingsClose" type="button" :aria-label="translate('关闭')" :title="translate('关闭')" @click="closeSettings">
        <icon-x :size="18" aria-hidden="true" />
      </button>
      <section class="content" :aria-label="translate(activePanel.label)">
        <header class="panelHeader">
          <h2 class="panelTitle">{{ translate(activePanel.label) }}</h2>
          <!-- 341 §一：每个面板一句说明，用户不用猜这个面板管什么。 -->
          <p class="panelDescription">{{ translate(activePanel.description) }}</p>
        </header>
        <div class="panelContent">
            <keep-alive include="personalization">
              <component
                :is="activePanel.component"
                v-bind="panelBindings(activePanel)"
                @loggedOut="loggedOut" />
            </keep-alive>
        </div>
      </section>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@lumo/i18n/vue";
import { computed, defineAsyncComponent, shallowRef, ref, watch, type Component } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconSettings, IconPhotoVideo, IconBuildingStore, IconInfoCircle, IconCode, IconPlugConnected, IconUserCog, IconDevices, IconNetwork, IconUserCircle, IconSunMoon, IconChartBar, IconReceipt, IconWallet, IconDownload } from "@tabler/icons-vue";
import { hasDesktopUpdate, runDesktopUpdate, desktopUpdateSnapshot } from "@/stores/desktopUpdate";
import { multiTenantEnabled } from "@/stores/settings";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { desktopAccountUser } from "@/lib/lumoAccountService";
import { accountLoggedIn, logoutAccount } from "@/lib/accountSession";
import { isLocalDesktop, isMobile } from "@/lib/platform";

// 348 D1/D2：多租户与代理分销不做。面板组件保留在 panels/multiTenant/ 内，
// 但设置导航永不列出；需要时按 archive/308-full-features@32fecc5 取回注册与入口。
const retiredPanelIds: string[] = ["multiTenant"];

// task-14：账号能力判定——只有官方账号（多租户 Web / 桌面账号）才有拆分条件；
// 本地模式（未启用账号服务）没有独立区块可拆，账号组只留一个「账号」面板。
const officialAccount = computed(() => publicWeb.value || Boolean(desktopAccountUser.value));

// task-9：官方账号相关按 TapNow 拆成 资料 / 用量 / 账单记录 / 兑换充值 四项，
// 四项都走同一个薄壳组件（section 指定区块），既不改包内 account 结构，也不改数据流。
type SettingsPanel = {
  id: string;
  label: string;
  description: string;
  icon: Component;
  component: Component;
  props?: Record<string, unknown>;
};
const accountSection = () => defineAsyncComponent(() => import("./panels/accountSections/accountSection.vue"));
const allSettingsPanels: SettingsPanel[] = [

  { id: "account", label: "账号", description: "登录、余额、充值与账单都在这一页。", icon: IconUserCircle, component: accountSection(), props: { section: "profile" } },
  { id: "usage", label: "用量", description: "今天的消耗、单日峰值与最近七天走势。", icon: IconChartBar, component: accountSection(), props: { section: "usage" } },
  { id: "billing", label: "账单记录", description: "余额总览与每一笔流水。", icon: IconReceipt, component: accountSection(), props: { section: "billing" } },
  { id: "redeem", label: "充值记录", description: "用卡密充值，并查看钱包来源。", icon: IconWallet, component: accountSection(), props: { section: "redeem" } },
  { id: "appearance", label: "外观", description: "选主题与文字大小，改动立即生效。", icon: IconSunMoon, component: defineAsyncComponent(() => import("./panels/appearance/index.vue")) },
  { id: "general", label: "通用设置", description: "语言、启动与编辑习惯，改动立即生效。", icon: IconSettings, component: defineAsyncComponent(() => import("./panels/general/index.vue")) },
  { id: "model", label: "模型", description: "选择对话与生成用哪个模型，以及各自的 Key。", icon: IconPhotoVideo, component: defineAsyncComponent(() => import("./panels/model/index.vue")) },
  {
    id: "pluginMarket",
    label: "插件管理",
    description: "安装、启用与更新创作插件。",
    icon: IconBuildingStore,
    component: defineAsyncComponent(() => import("./panels/pluginMarket/index.vue")),
  },
  {
    id: "resources",
    label: "外部资源",
    description: "按需下载语音模型等大体积资源，查看大小、来源与许可。",
    icon: IconDownload,
    component: defineAsyncComponent(() => import("./panels/resources/index.vue")),
  },
  { id: "personalization", label: "Agent 偏好", description: "告诉 Agent 你的习惯，它会一直记着。", icon: IconUserCog, component: defineAsyncComponent(() => import("./panels/personalization/index.vue")) },
  { id: "mcp", label: "MCP", description: "把外部工具接到 Lumo，按需开给 Agent。", icon: IconPlugConnected, component: defineAsyncComponent(() => import("./panels/mcp/index.vue")) },
  { id: "deviceLink", label: "设备互联", description: "用手机或另一台设备连接这台电脑。", icon: IconDevices, component: defineAsyncComponent(() => import("./panels/deviceLink/index.vue")) },
  { id: "network", label: "网络", description: "代理、端口与连接方式。", icon: IconNetwork, component: defineAsyncComponent(() => import("./panels/network/index.vue")) },
  { id: "about", label: "关于", description: "版本、更新与许可信息。", icon: IconInfoCircle, component: defineAsyncComponent(() => import("./panels/about/index.vue")) },
  { id: "developer", label: "开发者选项", description: "调试用的实验选项，仅开发环境可见。", icon: IconCode, component: defineAsyncComponent(() => import("./panels/developer/index.vue")) },
];
const settingsPanels = computed(() => allSettingsPanels.filter(item => {
  if (retiredPanelIds.includes(item.id)) return false;
  // 本地模式没有官方账号的区块可拆，避免多个入口渲染同一个本地面板（假拆分）；
  // 官方账号不单列资料页，身份信息放在导航底部小卡（产品：不要资料页）。
  if (!officialAccount.value && ["usage", "billing", "redeem"].includes(item.id)) return false;
  if (officialAccount.value && item.id === "account") return false;
  if (item.id === "developer") return import.meta.env.DEV && !publicWeb.value && !multiTenantEnabled.value;
  if (item.id === "deviceLink" && isMobile) return false;
  if (publicWeb.value && currentUser.value?.role === "user") return ["account", "usage", "billing", "redeem", "appearance", "general", "model", "about"].includes(item.id);
  if (publicWeb.value && ["deviceLink", "network", "mcp", "pluginMarket", "resources"].includes(item.id)) return false;
  return true;
}));
// 341 §三：账号 / 创作 / Agent / 扩展 / 本机 五组；组标题常驻，便于十项也能扫得动。
// task-14：账号组按账号能力动态给——官方账号拆四项，本地模式只留「账号 + 外观」。
const accountGroupIds = computed(() => officialAccount.value
  ? ["usage", "billing", "redeem", "appearance"]
  : ["account", "appearance"]);
const settingsGroups = computed(() => [
  { label: "账号", ids: accountGroupIds.value },
  { label: "创作", ids: ["general", "model"] },
  { label: "Agent", ids: ["personalization", "mcp"] },
  { label: "扩展", ids: ["pluginMarket", "resources", "deviceLink", "network"] },
  { label: "本机", ids: ["about", "developer"] },
]);
const panelGroups = computed(() => settingsGroups.value.map(group => ({
  label: group.label,
  panels: group.ids.flatMap(id => settingsPanels.value.filter(panel => panel.id === id)),
})).filter(group => group.panels.length));
const activePanel = shallowRef(settingsPanels.value.find(item => item.id === "general")!);
// 身份信息不占导航项，收成导航底部一行小卡（头像首字 + 用户名 + 角色）。
const accountIdentity = computed(() => desktopAccountUser.value ?? currentUser.value);
const identityName = computed(() => accountIdentity.value?.userName ?? "");
const identityInitial = computed(() => Array.from(identityName.value.trim())[0]?.toUpperCase() ?? "");
const visible = defineModel<boolean>({ default: false });
// 面板 props 统一在这里拼：账号四项把 visible 与 official 传进薄壳，模型面板保留原有参数。
function panelBindings(panel: SettingsPanel) {
  const base = panel.props ?? {};
  if (panel.id === "model") return { ...base, visible: visible.value, official: officialAccount.value, maintenance: !publicWeb.value };
  if (["account", "usage", "billing", "redeem", "pluginMarket", "personalization", "deviceLink"].includes(panel.id)) {
    return { ...base, visible: visible.value, official: officialAccount.value };
  }
  return base;
}

const loggedIn = computed(() => accountLoggedIn());
const loggingOut = ref(false);
const checkingUpdate = ref(false);
const currentVersion = computed(() => desktopUpdateSnapshot.value?.version || import.meta.env.appVersion || "");

watch(settingsPanels, panels => {
  activePanel.value = panels.find(item => item.id === activePanel.value.id) ?? panels[0]!;
});

function loggedOut() { window.location.reload(); }

function closeSettings() { visible.value = false; }

async function confirmLogout() {
  if (loggingOut.value) return;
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

async function checkUpdate() {
  if (checkingUpdate.value) return;
  checkingUpdate.value = true;
  try {
    const snapshot = await runDesktopUpdate("check");
    if (snapshot.updateAvailable || snapshot.updateReady) ElMessage.success(`${translate("有新版本可用")} v${snapshot.latestVersion}`);
    else ElMessage.success(`${translate("当前已是最新版本")} v${currentVersion.value}`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : translate("检查更新失败"));
  } finally {
    checkingUpdate.value = false;
  }
}

function openPanel(id: string) {
  // 账户弹层入口：官方账号落到「用量」（身份/余额都在这一页附近），本地模式落到「账号」。
  const target = id === "languageModel" || id === "mediaModel" ? "model"
    : id === "account" ? (officialAccount.value ? "usage" : "account")
    : id;
  const panel = settingsPanels.value.find(item => item.id === target);
  if (!panel) return false;
  activePanel.value = panel;
  visible.value = true;
  return true;
}

defineExpose({ openPanel });
</script>

<style lang="scss" scoped>
.settings {
  position: relative;
  display: grid;
  grid-template-columns: 200px minmax(0, 1fr);
  // v6.4：产品反馈「比例太大」，收小到 1120×760 并恢复垂直居中；两块结构（无顶栏）保留。
  height: min(760px, calc(100vh - 112px));

  .settingsNav {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 14px 10px 10px;
    background: var(--color-panel-2);
    border-inline-end: 1px solid var(--el-border-color-lighter);

    // TapNow：标题与分组标题同一列，位于导航最上面；不再是独立顶栏。
    .settingsTitle {
      flex-shrink: 0;
      margin: 0;
      padding: 2px 8px 14px;
      color: var(--el-text-color-primary);
      font-size: var(--fs-title);
      font-weight: 600;
      line-height: 28px;
    }

    .navGroups {
      flex: 1;
      min-height: 0;
      overflow: auto;
    }

    // 341 §三：版本与登出固定在导航底部，不随面板滚动。
    .navFooter {
      flex-shrink: 0;
      padding-block-start: 10px;
      margin-block-start: 10px;
      border-top: 1px solid var(--el-border-color-lighter);

      .navIdentity {
        display: flex;
        gap: 6px;
        align-items: center;
        padding: 0 8px 8px;

        .navIdentityAvatar {
          display: grid;
          flex-shrink: 0;
          place-items: center;
          width: 20px;
          height: 20px;
          color: var(--el-text-color-primary);
          font-size: var(--fs-caption-2);
          font-weight: 600;
          background: var(--el-fill-color-light);
          border-radius: 50%;
        }

        .navIdentityName {
          overflow: hidden;
          color: var(--el-text-color-secondary);
          font-size: var(--fs-caption);
          white-space: nowrap;
          text-overflow: ellipsis;
        }
      }

      .navVersion {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 0 8px 8px;

        .versionText {
          color: var(--el-text-color-secondary);
          font-size: var(--fs-caption);
          font-variant-numeric: tabular-nums;
        }

        .checkUpdate {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          margin-inline-start: auto;
          padding: 2px 4px;
          color: var(--el-text-color-secondary);
          font: inherit;
          font-size: var(--fs-caption);
          background: transparent;
          border: 0;
          border-radius: var(--radius-sm);
          cursor: pointer;

          &:hover:not(:disabled) { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
          &:disabled { cursor: default; color: var(--el-text-color-disabled); }
          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
          .spinning { animation: checkSpin .9s linear infinite; }
        }

        .updateDot { width: 6px; height: 6px; border-radius: 50%; background: var(--el-color-danger); }
      }

      // 341 §一：登出用红色放导航底部，危险操作远离主路径。
      .navLogout {
        display: flex;
        gap: 6px;
        align-items: center;
        width: 100%;
        padding: 8px;
        color: var(--el-color-danger);
        font: inherit;
        font-size: var(--fs-body-sm);
        text-align: start;
        background: transparent;
        border: 0;
        border-radius: var(--radius-lg);
        cursor: pointer;

        &:hover:not(:disabled) { background: var(--el-color-danger-light-9); }
        &:disabled { cursor: default; opacity: .6; }
        &:focus-visible { outline: 2px solid var(--el-color-danger); outline-offset: -2px; }
      }
    }
  }

  .settingsGroup + .settingsGroup { margin-block-start: 16px; }
  .groupName {
    display: block;
    padding: 0 8px 6px;
    font-size: var(--fs-caption-2);
    color: var(--el-text-color-secondary);
  }

  .settingsItem {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 34px;
    padding: 6px 8px;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: var(--fs-body-sm);
    text-align: start;
    background: transparent;
    border: 0;
    border-radius: var(--radius-lg);
    cursor: pointer;

    svg { flex-shrink: 0; }
    &:hover { background: var(--el-fill-color-light); }
    &[aria-current="page"] { background: var(--color-accent-soft); color: var(--el-text-color-primary); font-weight: 600; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  }

  .updateDot {
    width: 6px;
    height: 6px;
    margin-inline-start: auto;
    border-radius: 50%;
    background: var(--el-color-danger);
  }

  // 关闭 × 浮在弹窗右上角，压在内容区之上，不占一行。
  .settingsClose {
    position: absolute;
    top: 16px;
    right: 16px;
    z-index: 5;
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    color: var(--el-text-color-secondary);
    background: transparent;
    border: 0;
    border-radius: var(--radius-md);
    cursor: pointer;

    &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color-light); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
  }

  .content {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;

    .panelHeader { padding: 18px 56px 12px 20px; }
    .panelTitle { margin: 0; font-size: var(--fs-title-sm); font-weight: 600; }
    .panelDescription { margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: var(--fs-body-sm); }
    .panelContent { flex: 1; min-height: 0; padding: 0 20px 16px; overflow: auto; overscroll-behavior: contain; }
  }
}

@keyframes checkSpin { to { transform: rotate(360deg); } }

@media (prefers-reduced-motion: reduce) {
  .navFooter .checkUpdate .spinning { animation: none; }
}

@media (max-width: 600px) {
  .settings {
    grid-template-columns: 104px minmax(0, 1fr);
    .settingsNav { padding-inline: 4px; }
    .settingsItem { gap: 5px; padding-inline: 5px; font-size: var(--fs-caption); }
    .content .panelHeader, .content .panelContent { padding-inline: 10px; }
    .navFooter .navVersion { padding-inline: 4px; }
    .navFooter .navLogout { padding-inline: 5px; font-size: var(--fs-caption); }
  }
}
</style>

<style lang="scss">
// 341 §7.2 / task-9：设置弹窗自带深色遮罩，背后的侧栏/对话/画布不可辨认，视觉上只剩「左导航 + 右内容」两块。
.el-overlay.lumo-settings-overlay {
  background-color: rgba(0, 0, 0, 0.72);
  backdrop-filter: blur(2px);
}

.lumo-settings {
  border-radius: 16px;
  padding: 0;
  overflow: hidden;

  .el-dialog__header { display: none; }
  .el-dialog__body { padding: 0; }
}
</style>
