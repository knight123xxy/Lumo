import { shallowRef } from "vue";
import { actualPlatform } from "@/lib/platform";

// 发布构建注入已确认的正式创作站点，账号会话由该站点管理。
const configuredUrl = import.meta.env.VITE_LUMO_ACCOUNT_SERVICE_URL?.trim();
const service = configuredUrl && URL.canParse(configuredUrl) ? new URL(configuredUrl) : undefined;
export const lumoAccountServiceUrl = service?.protocol === "https:" && !service.username && !service.password
  && service.pathname === "/" && !service.search && !service.hash ? service.origin : undefined;

type AccountSummary = { userName: string; wallets: { currency: "CNY" | "USD"; available: string }[] };
export const lumoAccountSummary = shallowRef<AccountSummary | null>(null);

if (actualPlatform.isLocalDesktop && lumoAccountServiceUrl) {
  window.addEventListener("lumo:account-summary", event => {
    lumoAccountSummary.value = (event as CustomEvent<AccountSummary | null>).detail;
  });
}

export function openLumoAccountService() {
  if (lumoAccountServiceUrl) window.open(lumoAccountServiceUrl, "_blank", "noopener,noreferrer");
}
