<template>
  <div class="accountPanel">
    <div v-if="account" class="overview" :aria-busy="overviewLoading">
      <section class="profileCard" aria-label="当前账户">
        <div class="profileIcon"><lumoLogo class="profileLogo" alt="Lumo" /></div>
        <div class="profileInfo">
          <h3>{{ account.nickname || "Lumo 账号" }}</h3>
          <p v-if="account.contact">{{ account.contact }}</p>
        </div>
        <div class="profileActions">
          <el-button text :icon="IconRefresh" :loading="overviewLoading" :disabled="loggingOut" @click="refreshAccount">刷新</el-button>
          <el-button text type="danger" :icon="IconLogout" :loading="loggingOut" @click="logout">退出登录</el-button>
        </div>
      </section>

      <!-- 平台模式：官方模型（免 Key）开关；关闭则改用自己的渠道 Key。 -->
      <section class="officialCard" aria-label="官方模型">
        <div class="officialHead">
          <div class="officialInfo">
            <h3>{{ translate('使用 Lumo 官方模型（按积分计费）') }}</h3>
            <p>{{ translate('开启后不用填写任何渠道 Key，直接使用平台已发布的模型，按实际用量从积分/余额扣费；关闭则使用你自己配置的渠道 Key。') }}</p>
          </div>
          <el-switch
            :model-value="officialEnabled"
            :loading="officialBusy"
            :disabled="officialBusy || loggingOut"
            class="officialSwitch"
            aria-label="使用 Lumo 官方模型" @change="toggleOfficialModels" />
        </div>
        <p v-if="officialError" class="officialError" role="alert">{{ officialError }}</p>
        <p v-else class="officialHint">
          {{ officialEnabled ? translate('当前使用官方模型。') : translate('当前使用自己的渠道 Key。') }}
        </p>
      </section>

      <div class="accountTabs">
        <el-segmented v-model="accountTab" class="tabSwitch" :options="accountOptions" ariaLabel="账号页面" />
        <div v-show="accountTab === 'overview'" class="overviewContent">
          <el-alert v-if="overviewError" :title="overviewError" type="error" :closable="false" showIcon />

          <div class="summaryGrid">
            <section class="summaryCard" aria-label="本金余额">
              <div class="summaryLabel"><span>本金余额</span><icon-wallet :size="20" aria-hidden="true" /></div>
              <strong>{{ formatMoney(previewData?.totalPoints) }}</strong>
              <el-button class="rechargeButton" type="primary" :icon="IconCreditCard" @click="accountTab = 'wallet'">充值</el-button>
            </section>
            <section class="summaryCard" aria-label="可用赠送金">
              <div class="summaryLabel"><span>可用赠送金</span><icon-gift :size="20" aria-hidden="true" /></div>
              <strong>{{ formatMoney(previewData?.bonusBalance) }}</strong>
            </section>
            <section class="summaryCard" aria-label="累计消费金额">
              <div class="summaryLabel"><span>累计消费金额</span><icon-chart-bar :size="20" aria-hidden="true" /></div>
              <strong>{{ formatMoney(previewData?.totalConsumption) }}</strong>
            </section>
          </div>

          <section class="usageCard" aria-labelledby="usageTitle">
            <h3 id="usageTitle">用量概览（今日）</h3>
            <dl class="usageMetrics">
              <div>
                <dt>API 请求次数</dt>
                <dd>{{ usageStatistics?.summary.totalRequests ?? "" }}</dd>
              </div>
              <div>
                <dt>消费金额</dt>
                <dd>{{ formatMoney(usageStatistics?.summary.totalAmount) }}</dd>
              </div>
            </dl>
            <div class="chartHeader">
              <span>消费金额（CNY）</span>
            </div>
            <accountChart
              kind="bar"
              :dates="usageStatistics?.dates ?? []"
              :series="usageStatistics?.series ?? []"
              label="按模型统计消费金额"
              :loading="usageLoading" />
          </section>

          <section class="trendCard" aria-labelledby="trendTitle">
            <h3 id="trendTitle">余额消耗趋势（最近14天）</h3>
            <accountChart kind="line" :dates="trendData.dates" :series="trendData.series" label="最近14天的余额消耗趋势" :loading="previewLoading" />
          </section>
        </div>
        <wallet
          ref="walletPanel"
          v-show="accountTab === 'wallet'"
          v-model:loading="walletLoading"
          :visible="visible !== false && accountTab === 'wallet'"
          :token="accountToken"
          :balance="previewData?.totalPoints"
          @balanceChanged="refreshPreview" />
        <taskRecords
          ref="records"
          v-show="accountTab === 'taskRecords'"
          v-model:loading="recordsLoading"
          :visible="visible !== false && accountTab === 'taskRecords'"
          :token="accountToken" />
        <subAccounts
          ref="subAccountsPanel"
          v-show="accountTab === 'subAccounts'"
          v-model:loading="subAccountsLoading"
          :visible="visible !== false && accountTab === 'subAccounts'"
          :token="accountToken" />
        <modelCatalog
          ref="catalog"
          v-show="accountTab === 'models'"
          v-model:loading="modelsLoading"
          :visible="visible !== false && accountTab === 'models'"
          :token="accountToken" />
      </div>
    </div>

    <section v-else class="authSection" aria-label="登录与注册">
      <div class="authContent">
        <header class="authHeader">
          <div class="authLogo"><lumoLogo class="authLogoMark" alt="Lumo" /></div>
          <div class="authInfo">
            <h3>Lumo</h3>
            <p>登录后直接使用 Lumo</p>
          </div>
          <el-segmented v-model="authTab" class="authTabs" :options="authOptions" :disabled="submitting" block aria-label="登录或注册" />
        </header>
        <el-form v-if="authTab === 'login'" class="authForm" labelPosition="top" :disabled="submitting" @submit.prevent="submitLogin">
          <el-form-item label="手机号或邮箱">
            <el-input v-model="loginForm.account" autocomplete="username" placeholder="请输入手机号或邮箱" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="loginForm.password" type="password" autocomplete="current-password" showPassword placeholder="请输入密码" />
          </el-form-item>
          <el-form-item label="图形验证码">
            <div class="verificationRow">
              <el-input v-model="loginForm.captcha" autocomplete="off" placeholder="请输入计算结果" aria-label="图形验证码" />
              <el-button class="captchaButton" :class="{ captchaLoaded: !!captchaImage }" aria-label="刷新图形验证码" :icon="captchaImage ? undefined : IconRefresh" :loading="captchaLoading" @click="refreshCaptcha">
                <img v-if="captchaImage" :src="captchaImage" alt="图形验证码" />
                <span v-else>获取验证码</span>
              </el-button>
            </div>
          </el-form-item>
          <div class="authActions">
            <el-button link type="primary" @click="forgotPasswordVisible = true">忘记密码</el-button>
            <el-button class="submitButton" type="primary" nativeType="submit" :loading="submitting" :disabled="!loginReady">登录</el-button>
          </div>
        </el-form>
        <el-form v-else class="authForm" labelPosition="top" :disabled="submitting" @submit.prevent="submitRegister">
          <el-form-item label="手机号">
            <el-input v-model="registerForm.phone" autocomplete="tel" placeholder="请输入手机号" />
          </el-form-item>
          <el-form-item label="昵称">
            <el-input v-model="registerForm.nickname" autocomplete="nickname" placeholder="请输入昵称" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="registerForm.password" type="password" autocomplete="new-password" showPassword placeholder="请输入密码" />
          </el-form-item>
          <el-form-item label="确认密码" :error="registerForm.confirmPassword && registerForm.confirmPassword !== registerForm.password ? '两次输入的密码不一致' : ''">
            <el-input v-model="registerForm.confirmPassword" type="password" autocomplete="new-password" showPassword placeholder="请再次输入密码" />
          </el-form-item>
          <el-form-item label="短信验证码">
            <div class="verificationRow">
              <el-input v-model="registerForm.verificationCode" autocomplete="one-time-code" placeholder="请输入短信验证码" aria-label="短信验证码" />
              <smsCodeButton :phone="registerForm.phone" :disabled="submitting" :visible="visible" />
            </div>
          </el-form-item>
          <el-button class="submitButton" type="primary" nativeType="submit" :loading="submitting" :disabled="!registerReady">注册</el-button>
        </el-form>
      </div>
    </section>
    <p v-if="!account" class="authOfficialHint">
      {{ translate('登录后可直接使用 Lumo 官方模型（免填 Key，按积分计费）。不想登录也可以在「设置 → 模型」里填写自己的渠道 Key。') }}
    </p>
    <forgotPasswordDialog v-if="!account" v-model="forgotPasswordVisible" :phone="loginForm.account" @reset="onPasswordReset" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { translate } from "@lumo/i18n/vue";
import { IconChartBar, IconCreditCard, IconExternalLink, IconGift, IconLogout, IconRefresh, IconWallet } from "@tabler/icons-vue";
import lumoLogo from "@/components/lumoLogo.vue";
import type { Captcha, Login, PreviewData, UsageStatistics } from "@lumo/server/channel";
import http from "@/lib/http";
import { refreshLumoProvider, saveSettings, settings, lumoProviderError, lumoProviderLoading } from "@/stores/settings";
import { disableOfficialModels, enableOfficialModels, readOfficialModelsState } from "./officialModels";
import smsCodeButton from "./smsCodeButton.vue";
import forgotPasswordDialog from "./forgotPasswordDialog.vue";
import accountChart from "./accountChart.vue";
import modelCatalog from "./modelCatalog.vue";
import taskRecords from "./taskRecords.vue";
import wallet from "./wallet.vue";
import subAccounts from "./subAccounts.vue";

type AccountData = {
  nickname: string;
  contact?: string;
};

// task-9：设置页把账号拆成四个面板时，用 initialTab 把本地面板指到最接近的标签。
const props = withDefaults(defineProps<{ visible?: boolean; initialTab?: "overview" | "wallet" | "taskRecords" | "subAccounts" | "models" }>(), { visible: true, initialTab: "overview" });
const emit = defineEmits<{ loggedIn: [] }>();
const account = computed<AccountData | null>(() => {
  const saved = settings.value.lumoAccount as Partial<Login> | null | undefined;
  if (!saved || typeof saved.token !== "string" || !saved.token.trim()
    || typeof saved.info?.userName !== "string" || typeof saved.info.phone !== "string") return null;
  return { nickname: saved.info.userName, contact: saved.info.phone };
});
const accountToken = computed(() => {
  const saved = settings.value.lumoAccount as Partial<Login> | null | undefined;
  return account.value && typeof saved?.token === "string" ? saved.token.trim() : "";
});
// 官方模型（免 Key）开关：状态取自设置里的账号供应商是否已装好，切换后立刻刷新模型目录。
const officialEnabled = computed(() => readOfficialModelsState().enabled);
const officialBusy = ref(false);
const officialError = ref("");
async function toggleOfficialModels(value: boolean | string | number) {
  if (typeof value !== "boolean" || officialBusy.value) return;
  officialBusy.value = true;
  officialError.value = "";
  try {
    if (value) await enableOfficialModels();
    else await disableOfficialModels();
  } catch (error) {
    officialError.value = error instanceof Error ? error.message : "切换官方模型失败，请稍后重试";
  } finally {
    officialBusy.value = false;
  }
}

// task-45 B：首次登录且未开启官方模型时弹一次说明，确认后开启；只提示一次，跳过也不打扰。
async function guideOfficialModels() {
  if (readOfficialModelsState().enabled || settings.value.officialModelsPrompted === true) return;
  let confirmed = false;
  try {
    await ElMessageBox.confirm(
      "登录成功。现在开启「Lumo 官方模型」吗？开启后不用填写任何渠道 Key，直接使用平台已发布的模型，按实际用量从积分/余额扣费。",
      "使用 Lumo 官方模型",
      { confirmButtonText: "开启", cancelButtonText: "稍后", closeOnClickModal: false, distinguishCancelAndClose: true },
    );
    confirmed = true;
  } catch { confirmed = false; }
  await saveSettings(() => ({ officialModelsPrompted: true }));
  if (!confirmed) return;
  try {
    await enableOfficialModels();
    ElMessage.success("已开启 Lumo 官方模型");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "开启官方模型失败");
  }
}

const accountTab = ref<"overview" | "wallet" | "taskRecords" | "subAccounts" | "models">(props.initialTab);
watch(() => props.initialTab, tab => { if (tab) accountTab.value = tab; });
const catalog = ref<InstanceType<typeof modelCatalog>>();
const modelsLoading = ref(false);
const records = ref<InstanceType<typeof taskRecords>>();
const recordsLoading = ref(false);
const walletPanel = ref<InstanceType<typeof wallet>>();
const walletLoading = ref(false);
const subAccountsPanel = ref<InstanceType<typeof subAccounts>>();
const subAccountsLoading = ref(false);
const accountOptions = [{ label: "总览", value: "overview" }, { label: "钱包", value: "wallet" }, { label: "任务记录", value: "taskRecords" }, { label: "凭证", value: "subAccounts" }, { label: "模型列表", value: "models" }];
const previewData = ref<PreviewData>();
const usageStatistics = ref<UsageStatistics>();
const previewLoading = ref(false);
const usageLoading = ref(false);
const overviewLoading = computed(() => previewLoading.value || usageLoading.value || lumoProviderLoading.value || modelsLoading.value || recordsLoading.value || walletLoading.value || subAccountsLoading.value);
const previewError = ref("");
const usageError = ref("");
const overviewError = computed(() => [...new Set([previewError.value, usageError.value, lumoProviderError.value].filter(Boolean))].join("；"));
const trendData = computed(() => {
  const daily = [...(previewData.value?.daily ?? [])].sort((left, right) => left.date.localeCompare(right.date));
  return { dates: daily.map(item => item.date), series: [{ name: translate("消费金额"), data: daily.map(item => item.total) }] };
});
let previewRequest: AbortController | undefined;
let usageRequest: AbortController | undefined;
const authTab = ref("login");
const authOptions = [{ label: "登录", value: "login" }, { label: "注册", value: "register" }];
const loginForm = reactive({ account: "", password: "", captcha: "" });
const registerForm = reactive({ phone: "", nickname: "", password: "", confirmPassword: "", verificationCode: "" });
const captchaImage = ref("");
const originalCaptcha = ref("");
const captchaLoading = ref(false);
const submitting = ref(false);
const loggingOut = ref(false);
const forgotPasswordVisible = ref(false);
let captchaRequest: AbortController | undefined;
let authRequest: AbortController | undefined;
const loginReady = computed(() => !!loginForm.account.trim() && !!loginForm.password && !!loginForm.captcha.trim()
  && !!originalCaptcha.value && !captchaLoading.value && !submitting.value);
const registerReady = computed(() => !!registerForm.phone.trim() && !!registerForm.nickname.trim() && !!registerForm.password
  && registerForm.password === registerForm.confirmPassword && !!registerForm.verificationCode.trim() && !submitting.value);
const moneyFormat = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });

function formatMoney(value?: number) {
  return typeof value === "number" && Number.isFinite(value) ? moneyFormat.format(value) : "";
}

function loadError(error: unknown, fallback: string) {
  if (error instanceof Error && "status" in error && error.status === 401) return translate("账号登录已失效，请重新登录");
  return error instanceof Error ? error.message : fallback;
}

async function refreshPreview() {
  previewRequest?.abort();
  previewData.value = undefined;
  previewError.value = "";
  previewLoading.value = false;
  const token = accountToken.value;
  if (props.visible === false || !token) return;
  const request = new AbortController();
  previewRequest = request;
  previewLoading.value = true;
  try {
    const result = await http<PreviewData>({
      method: "GET", url: "/api/channel/account/getPreviewData", signal: request.signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!request.signal.aborted && accountToken.value === token) previewData.value = result;
  } catch (error) {
    if (!request.signal.aborted) previewError.value = loadError(error, translate("加载余额失败，请刷新重试"));
  } finally {
    if (previewRequest === request) previewLoading.value = false;
  }
}

async function refreshUsage() {
  usageRequest?.abort();
  usageStatistics.value = undefined;
  usageError.value = "";
  usageLoading.value = false;
  const token = accountToken.value;
  if (props.visible === false || !token) return;
  const request = new AbortController();
  usageRequest = request;
  usageLoading.value = true;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const finish = new Date(start);
  finish.setHours(23, 59, 59, 999);
  try {
    const result = await http<UsageStatistics>({
      method: "POST", url: "/api/channel/account/getUsageStatistics", signal: request.signal,
      headers: { Authorization: `Bearer ${token}` },
      data: { startTime: start.getTime(), finishTime: finish.getTime(), groupBy: "model" },
    });
    if (!request.signal.aborted && accountToken.value === token) usageStatistics.value = result;
  } catch (error) {
    if (!request.signal.aborted) usageError.value = loadError(error, translate("加载用量失败，请刷新重试"));
  } finally {
    if (usageRequest === request) usageLoading.value = false;
  }
}

function refreshOverview() {
  void refreshPreview();
  void refreshUsage();
}

function refreshAccount() {
  refreshOverview();
  void refreshLumoProvider();
  if (accountTab.value === "models") void catalog.value?.refresh();
  if (accountTab.value === "taskRecords") void records.value?.refresh();
  if (accountTab.value === "wallet") void walletPanel.value?.refresh();
  if (accountTab.value === "subAccounts") void subAccountsPanel.value?.refresh();
}

async function refreshCaptcha() {
  if (props.visible === false || account.value || authTab.value !== "login") return;
  captchaRequest?.abort();
  const request = new AbortController();
  captchaRequest = request;
  captchaLoading.value = true;
  captchaImage.value = "";
  originalCaptcha.value = "";
  loginForm.captcha = "";
  try {
    const result = await http<Captcha>({ method: "GET", url: "/api/channel/user/getCaptcha", signal: request.signal });
    if (request.signal.aborted) return;
    captchaImage.value = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`;
    originalCaptcha.value = result.captcha;
  } catch (error) {
    if (!request.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "获取图形验证码失败");
  } finally {
    if (captchaRequest === request) captchaLoading.value = false;
  }
}

async function submitLogin() {
  if (!loginReady.value || props.visible === false) return;
  const request = new AbortController();
  authRequest = request;
  submitting.value = true;
  try {
    const result = await http<Login>({
      method: "POST", url: "/api/channel/user/login", signal: request.signal,
      data: {
        userName: loginForm.account.trim(), password: loginForm.password,
        captcha: loginForm.captcha.trim(), originalCaptcha: originalCaptcha.value,
      },
    });
    const saved = await saveSettings(() => request.signal.aborted ? undefined : { lumoAccount: result });
    if (saved && !request.signal.aborted) {
      ElMessage.success("登录成功");
      emit("loggedIn");
      await guideOfficialModels();
    }
  } catch (error) {
    if (!request.signal.aborted) {
      ElMessage.error(error instanceof Error ? error.message : "登录失败");
      void refreshCaptcha();
    }
  } finally {
    if (authRequest === request) submitting.value = false;
  }
}

async function submitRegister() {
  if (!registerReady.value || props.visible === false) return;
  const request = new AbortController();
  authRequest = request;
  submitting.value = true;
  const phone = registerForm.phone.trim();
  try {
    await http({
      method: "POST", url: "/api/channel/user/register", signal: request.signal,
      data: {
        userName: registerForm.nickname.trim(), phone, password: registerForm.password,
        verificationCode: registerForm.verificationCode.trim(),
      },
    });
    if (request.signal.aborted) return;
    clearForms();
    loginForm.account = phone;
    authTab.value = "login";
    ElMessage.success("注册成功，请登录");
  } catch (error) {
    if (!request.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "注册失败");
  } finally {
    if (authRequest === request) submitting.value = false;
  }
}

async function logout() {
  if (loggingOut.value) return;
  loggingOut.value = true;
  try {
    await saveSettings(() => ({ lumoAccount: null }));
    ElMessage.success("已退出登录");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "退出登录失败");
  } finally {
    loggingOut.value = false;
  }
}

function onPasswordReset(phone: string) {
  clearForms();
  loginForm.account = phone;
  authTab.value = "login";
  void refreshCaptcha();
}

function clearForms() {
  Object.assign(loginForm, { account: "", password: "", captcha: "" });
  Object.assign(registerForm, { phone: "", nickname: "", password: "", confirmPassword: "", verificationCode: "" });
}

watch([() => props.visible, account], ([visible, currentAccount]) => {
  if (visible === false || currentAccount) {
    forgotPasswordVisible.value = false;
    clearForms();
    authTab.value = "login";
  }
  if (visible === false) {
    authRequest?.abort();
    submitting.value = false;
  }
});

// ACT(task-45)：只要有账号 token 就加载余额/用量（本地模式登录后也要能看）；未登录不发请求，避免弹「请求失败」。
watch([() => props.visible, accountToken], ([visible, token]) => {
  if (!token) return;
  if (!visible && !token) return;
  refreshOverview();
}, { immediate: true, flush: "sync" });

watch([() => props.visible, () => !!account.value, authTab], () => {
  captchaRequest?.abort();
  captchaImage.value = "";
  originalCaptcha.value = "";
  loginForm.captcha = "";
  void refreshCaptcha();
}, { immediate: true });

onBeforeUnmount(() => {
  previewRequest?.abort();
  usageRequest?.abort();
  captchaRequest?.abort();
  authRequest?.abort();
});
</script>

<style lang="scss" scoped>
.officialCard {
  display: grid;
  gap: 8px;
  padding: 14px 16px;
  background: var(--el-bg-color-overlay);
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--ui-radius-large);

  .officialHead {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    justify-content: space-between;
  }

  .officialInfo {
    display: grid;
    gap: 4px;
    min-width: 0;

    h3 { margin: 0; font-size: var(--fs-title-sm); font-weight: 600; }
    p { margin: 0; color: var(--el-text-color-regular); font-size: var(--fs-body-sm); line-height: 1.7; }
  }

  .officialSwitch { flex: 0 0 auto; margin-top: 2px; }
  .officialHint { margin: 0; color: var(--el-text-color-secondary); font-size: var(--fs-label); }
  .officialError { margin: 0; color: var(--el-color-danger); font-size: var(--fs-label); overflow-wrap: anywhere; }
}

.authOfficialHint {
  margin: 2px 0 0;
  color: var(--el-text-color-secondary);
  font-size: var(--fs-label);
  line-height: 1.7;
}

.accountPanel {
  padding: 0 4px 24px;

  .overview {
    display: grid;
    gap: 16px;

    .profileCard {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 18px;
      border: 1px solid var(--el-border-color-light);
      border-radius: var(--ui-radius-large);
      background: var(--el-fill-color-extra-light);

      .profileActions {
        display: flex;
        flex-shrink: 0;
        flex-wrap: wrap;
        justify-content: flex-end;
        margin-left: auto;
      }

      .profileIcon {
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: 48px;
        height: 48px;
        border-radius: var(--ui-radius);
        background: var(--el-fill-color-light);

        .profileLogo {
          width: 34px;
          height: 34px;
        }
      }

      .profileInfo {
        flex: 1;
        min-width: 0;

        h3 { margin: 0; color: var(--el-text-color-primary); font-size: var(--fs-title-sm); font-weight: 600; overflow-wrap: anywhere; }
        p { margin: 6px 0 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption); line-height: 1.5; overflow-wrap: anywhere; }
      }
    }

    .accountTabs {
      display: grid;
      gap: 16px;
      min-width: 0;

      .tabSwitch {
        --el-border-radius-base: var(--ui-radius);
        justify-self: start;
      }

      .overviewContent {
        display: grid;
        gap: 16px;

        .summaryGrid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 12px;

          .summaryCard {
            display: grid;
            justify-items: start;
            gap: 14px;
            min-width: 0;
            padding: 18px;
            border: 1px solid var(--el-border-color-light);
            border-radius: var(--ui-radius-large);
            background: var(--el-fill-color-extra-light);

            .summaryLabel {
              display: flex;
              align-items: center;
              justify-content: space-between;
              gap: 12px;
              width: 100%;
              color: var(--el-text-color-secondary);
              font-size: var(--fs-body-sm);
            }

            strong {
              color: var(--el-text-color-primary);
              font-size: var(--fs-display);
              font-variant-numeric: tabular-nums;
              overflow-wrap: anywhere;
            }

            .rechargeButton {
              width: 100%;
              min-height: 36px;
              font-weight: 600;
            }
          }
        }

        .usageCard, .trendCard {
          padding: 18px;
          border: 1px solid var(--el-border-color-light);
          border-radius: var(--ui-radius-large);

          h3 { margin: 0 0 18px; color: var(--el-text-color-primary); font-size: var(--fs-body); }

          .chartHeader {
            margin-top: 24px;
            padding-bottom: 12px;
            border-bottom: 1px solid var(--el-border-color-lighter);
            color: var(--el-text-color-regular);
            font-size: var(--fs-body-sm);
          }

          .usageMetrics {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 12px;
            margin: 0;

            > div {
              display: grid;
              gap: 8px;
              min-width: 0;

              dt { color: var(--el-text-color-secondary); font-size: var(--fs-caption); }
              dd { margin: 0; color: var(--el-text-color-primary); font-size: var(--fs-title); font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
            }
          }
        }
      }
    }
  }

  .authSection {
    container-type: inline-size;

    .authContent {
      width: 100%;

      .authHeader {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: 12px;
        margin-bottom: 24px;
        padding-bottom: 20px;
        border-bottom: 1px solid var(--el-border-color-lighter);

        .authLogo {
          display: grid;
          place-items: center;
          flex-shrink: 0;
          width: 44px;
          height: 44px;
          border-radius: var(--ui-radius);
          background: var(--el-fill-color-light);

          .authLogoMark {
            width: 32px;
            height: 32px;
          }
        }

        .authInfo {
          min-width: 0;

          h3 { margin: 0; color: var(--el-text-color-primary); font-size: var(--fs-title-sm); font-weight: 600; }
          p { margin: 6px 0 0; color: var(--el-text-color-secondary); font-size: var(--fs-caption); line-height: 1.5; }
        }

        .authTabs {
          --el-segmented-bg-color: var(--el-fill-color);
          --el-segmented-item-selected-bg-color: var(--el-bg-color);
          --el-segmented-item-selected-color: var(--el-text-color-primary);
          width: 160px;
          padding: 4px;
          border-radius: var(--ui-radius);

          :deep(.el-segmented__item-selected) { border: 1px solid var(--el-border-color-light); }
        }
      }

      .authForm {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 20px;

        :deep(.el-form-item) { min-width: 0; margin-bottom: 0; }
        :deep(.el-form-item__label) { height: auto; margin-bottom: 6px; font-size: var(--fs-caption); line-height: 18px; }
        :deep(.el-input__wrapper) { min-height: 36px; background: var(--el-bg-color); }

        .verificationRow {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 116px;
          gap: 8px;
          width: 100%;

          .el-input { min-width: 0; }
          .el-button { height: 36px; margin: 0; padding: 0 10px; font-size: var(--fs-caption); }

          .captchaButton {
            min-width: 0;
            padding: 0;
            overflow: hidden;

            &.captchaLoaded {
              background: var(--color-bg-panel);

              :deep(> span) { width: 100%; height: 100%; min-width: 0; }
            }
            img { display: block; width: 100%; height: 100%; object-fit: contain; }
          }
        }

        .submitButton { justify-self: end; align-self: end; min-width: 112px; height: 36px; margin: 0; }

        .authActions {
          display: flex;
          align-items: center;
          justify-content: space-between;
          align-self: end;
          gap: 16px;
        }
      }

      @container (max-width: 560px) {
        .authHeader {
          grid-template-columns: auto minmax(0, 1fr);

          .authTabs { grid-column: 1 / -1; width: 100%; }
        }

        .authForm {
          grid-template-columns: minmax(0, 1fr);

          .submitButton { width: 100%; }
        }
      }
    }
  }

  @media (max-width: 700px) {
    .overview {
      .profileCard { flex-wrap: wrap; padding: 14px; }
      .accountTabs .overviewContent {
        .summaryGrid { grid-template-columns: minmax(0, 1fr); }
        .usageCard .usageMetrics { grid-template-columns: minmax(0, 1fr); }
      }
    }
  }
}
</style>
