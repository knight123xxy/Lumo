import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// ACT(task-86/87)：外部 URL 抓取的安全基线——仅 https、禁止内网/本机、主机允许清单、重定向逐跳校验。
// mediaImport 与外部资源下载共用这一份实现，避免两处各自漏一个洞。

export type SafeFetchOptions = {
  headers?: Record<string, string>;
  signal: AbortSignal;
  /** 主机允许清单（小写、不带端口）；为空表示不限制主机（仍禁止内网） */
  allowedHosts?: readonly string[];
  maxRedirects?: number;
};

export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const value = address.toLowerCase();
  if (value === "::" || value === "::1") return true;
  if (value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe80") || value.startsWith("::ffff:127.")) return true;
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  return v4 ? isPrivateAddress(v4[1]) : false;
}

export function assertHttps(url: URL) {
  if (url.protocol !== "https:") throw Object.assign(new Error("仅支持 https 链接"), { status: 400 });
}

export async function assertPublicHost(hostname: string) {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local") || lower.endsWith(".internal")) {
    throw Object.assign(new Error("出于安全考虑，不能访问内网或本机地址"), { status: 400 });
  }
  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) throw Object.assign(new Error("出于安全考虑，不能访问内网或本机地址"), { status: 400 });
    return;
  }
  const records = await lookup(hostname, { all: true, verbatim: true }).catch(() => null);
  if (!records?.length) throw Object.assign(new Error(`域名解析失败：${hostname}`), { status: 400 });
  if (records.some(record => isPrivateAddress(record.address))) {
    throw Object.assign(new Error("出于安全考虑，不能访问内网或本机地址"), { status: 400 });
  }
}

function assertAllowedHost(url: URL, allowedHosts?: readonly string[]) {
  if (!allowedHosts?.length) return;
  const host = url.hostname.toLowerCase();
  const allowed = allowedHosts.some(item => host === item.toLowerCase() || host.endsWith(`.${item.toLowerCase()}`));
  if (!allowed) throw Object.assign(new Error(`该下载源不在允许清单内：${host}`), { status: 400 });
}

/** 跟随重定向（逐跳校验 https/内网/允许清单），返回最终响应；不读取 body。 */
export async function fetchFollowingRedirects(startUrl: URL, options: SafeFetchOptions): Promise<{ response: Response; finalUrl: URL; hops: number }> {
  const maxRedirects = options.maxRedirects ?? 3;
  let current = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    assertHttps(current);
    await assertPublicHost(current.hostname);
    assertAllowedHost(current, options.allowedHosts);
    const response = await fetch(current, { method: "GET", redirect: "manual", headers: options.headers, signal: options.signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw Object.assign(new Error(`重定向缺少目标地址（HTTP ${response.status}）`), { status: 400 });
      if (hop === maxRedirects) throw Object.assign(new Error(`重定向次数过多（超过 ${maxRedirects} 次）`), { status: 400 });
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current, hops: hop };
  }
  throw Object.assign(new Error(`重定向次数过多（超过 ${maxRedirects} 次）`), { status: 400 });
}
