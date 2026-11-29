import conf from "@/utils/conf";

export const creationPort = 10888;

// ACT: Lumo 账号体系是唯一入口，默认开启；关闭仅供本地调试。
export function isEnabled() { return conf.get("settings", {}).multiTenantEnabled !== false; }
