import { createApp, h, type App } from "vue";
import { ElConfigProvider } from "element-plus";
import { elementLocales } from "@lumo/i18n/elementPlus";
import { locale } from "@lumo/i18n/vue";
import type { UserSession } from "@lumo/multi-tenant-user-web/types";
import logoUrl from "@lumo/assets/logo.svg";
import http from "@/lib/http";
import { actualPlatform } from "@/lib/platform";
import { currentUser, publicWeb, hostWeb } from "@/stores/multiTenant";

export async function initializeMultiTenant(): Promise<{ session: UserSession; app: App<Element> | undefined }> {
  const hostWindow = window as Window & { lumoHostReady?: Promise<void> };
  await hostWindow.lumoHostReady;
  const session = await http<UserSession>({ method: "GET", url: "/api/multiTenant/user/session", headers: { "Accept-Language": locale.value } });
  currentUser.value = session.user;
  publicWeb.value = session.publicWeb;
  hostWeb.value = session.host;
  let app: App<Element> | undefined;

  // ACT: 账号体系开启后，桌面主窗口与网页端一致——没有 Lumo 账号会话就先登录，再进创作界面。
  const needsAccount = session.enabled && !session.user && !window.location.hash.startsWith("#/multiTenant");
  if ((session.publicWeb || needsAccount) && !session.user) {
    const [{ default: userWeb }, { default: authBackdrop }] = await Promise.all([
      import("@lumo/multi-tenant-user-web"), import("@/pages/hello/bg.vue"),
    ]);
    app = createApp({ render: () => h(ElConfigProvider, { locale: elementLocales[locale.value] }, () => h(userWeb, {
      request: http, logoUrl, registrationEnabled: session.registrationEnabled, onAuthenticated: () => window.location.reload(),
    }, { art: () => h(authBackdrop) })) });
  } else if (!session.publicWeb && window.location.hash.startsWith("#/multiTenant")) {
    // ACT: 管理后台只在显式访问 #/multiTenant 时进入，桌面主窗口默认仍是创作界面。
    const [{ createAdminRouter }, { RouterView }] = await Promise.all([
      import("@/pages/multiTenant/router"), import("vue-router"),
    ]);
    const router = createAdminRouter();
    app = createApp({ render: () => h(ElConfigProvider, { locale: elementLocales[locale.value] }, () => h(RouterView)) });
    app.use(router);
    await router.isReady();
    if (actualPlatform.isLocalDesktop) {
      const { registerDesktopProtocol } = await import("@/lib/desktopProtocol");
      app.onUnmount(registerDesktopProtocol());
    }
  }
  return { session, app };
}
