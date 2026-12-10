import http from "@/lib/http";
import { desktopAccountRequest, desktopAccountUser } from "@/lib/lumoAccountService";
import { currentUser, publicWeb } from "@/stores/multiTenant";
import { lumoAccountToken, saveSettings } from "@/stores/settings";

// 341 §三/§五：设置导航底部与账户弹出层共用同一个登出入口，避免四处各写一份登出逻辑。
// 账号服务与本地模式两种登录态分别处理；本地模式只清 token，不重载页面。
export const accountLoggedIn = () => publicWeb.value ? !!currentUser.value : !!(desktopAccountUser.value || lumoAccountToken.value);

export async function logoutAccount() {
  if (desktopAccountUser.value) {
    await desktopAccountRequest({ method: "POST", url: "/api/multiTenant/user/logout" });
    window.location.reload();
    return;
  }
  if (publicWeb.value) {
    await http({ method: "POST", url: "/api/multiTenant/user/logout" });
    window.location.reload();
    return;
  }
  const token = lumoAccountToken.value;
  const saved = await saveSettings(() => lumoAccountToken.value === token ? { lumoAccount: null } : undefined);
  if (!saved) throw new Error("退出登录失败");
}
