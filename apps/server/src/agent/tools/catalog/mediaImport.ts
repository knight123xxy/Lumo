import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { mkdir, realpath, stat, writeAtomic } from "@lumo/file";
import { dirname } from "node:path";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { z } from "zod";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { ToolModule } from "../types";

const MB = 1024 * 1024;
type ImportKind = "image" | "audio" | "video";
const LIMITS: Record<ImportKind, number> = { image: 20 * MB, audio: 50 * MB, video: 200 * MB };
const MAX_REDIRECTS = 3;
const RETRY_DELAYS_MS = [400, 800, 1600];
const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MIME_KIND: Record<string, { kind: ImportKind; ext: string }> = {
  "image/png": { kind: "image", ext: "png" }, "image/jpeg": { kind: "image", ext: "jpg" }, "image/webp": { kind: "image", ext: "webp" },
  "image/gif": { kind: "image", ext: "gif" }, "image/avif": { kind: "image", ext: "avif" },
  "audio/mpeg": { kind: "audio", ext: "mp3" }, "audio/mp3": { kind: "audio", ext: "mp3" }, "audio/wav": { kind: "audio", ext: "wav" },
  "audio/x-wav": { kind: "audio", ext: "wav" }, "audio/mp4": { kind: "audio", ext: "m4a" }, "audio/aac": { kind: "audio", ext: "aac" },
  "audio/ogg": { kind: "audio", ext: "ogg" }, "audio/flac": { kind: "audio", ext: "flac" },
  "video/mp4": { kind: "video", ext: "mp4" }, "video/webm": { kind: "video", ext: "webm" }, "video/quicktime": { kind: "video", ext: "mov" },
  "video/x-m4v": { kind: "video", ext: "m4v" },
};
const EXT_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/x-m4v" };

function fail(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}
function isPrivateAddress(address: string): boolean {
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

/** 防盗链/内网防护：域名 + 解析后的所有地址都必须是公网。 */
async function assertPublicHost(hostname: string) {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local") || lower.endsWith(".internal")) {
    fail("出于安全考虑，不能下载内网或本机地址");
  }
  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) fail("出于安全考虑，不能下载内网或本机地址");
    return;
  }
  const records = await lookup(hostname, { all: true, verbatim: true }).catch(() => null);
  if (!records?.length) fail(`域名解析失败：${hostname}`);
  if (records!.some(record => isPrivateAddress(record.address))) fail("出于安全考虑，不能下载内网或本机地址");
}

async function requestFollowingRedirects(startUrl: URL, headers: Record<string, string>, signal: AbortSignal) {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicHost(current.hostname);
    const response = await fetch(current, { method: "GET", redirect: "manual", headers, signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) fail(`源站重定向缺少目标地址（HTTP ${response.status}）`);
      if (hop === MAX_REDIRECTS) fail(`重定向次数过多（超过 ${MAX_REDIRECTS} 次）`);
      const next = new URL(location, current);
      if (next.protocol !== "https:") fail("仅支持 https 链接（重定向目标不是 https）");
      current = next;
      continue;
    }
    return response;
  }
  fail(`重定向次数过多（超过 ${MAX_REDIRECTS} 次）`);
}

async function readBodyWithLimit(response: Response, limit: number, kind: ImportKind): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) fail(`超过 ${Math.round(limit / MB)}MB 上限（${kind}，源站声明 ${(declared / MB).toFixed(1)}MB）`);
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > limit) fail(`超过 ${Math.round(limit / MB)}MB 上限（${kind}）`);
    return buffer;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      fail(`超过 ${Math.round(limit / MB)}MB 上限（${kind}）`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return merged;
}

export const toolModule: ToolModule = {
  id: "mediaImport",
  label: "素材下载入库",
  create({ cwd }) {
    const input = z.strictObject({
      url: z.string().trim().min(8).max(4096).describe("素材的 https 直链"),
      kind: z.enum(["auto", "image", "audio", "video"]).optional().describe("期望素材类型；省略按返回的 content-type 判断"),
      name: z.string().trim().max(120).optional().describe("可选文件名（仅作展示，落盘名按内容哈希）"),
      referer: z.string().trim().max(4096).optional().describe("防盗链站点需要的 Referer；省略时用 url 的 origin"),
    });
    const tools: ToolDefinition[] = [{
      name: "importMediaFromUrl", label: "下载素材到项目",
      description: "把一个 https 素材链接下载进当前项目 assets/imported/，并写入来源记录（url/时间/字节/sha256/content-type），返回项目内相对路径。"
        + "当用户给出图片/音频/视频直链并希望「用它做素材/放进画布/剪辑」时调用；不要用 read 直接读远程 URL。"
        + "仅支持 https 公网地址；遇到防盗链可传 referer；同内容按 sha256 去重。",
      parameters: z.toJSONSchema(input), executionMode: "sequential",
      async execute(_id, rawInput, signal) {
        const { url, kind: expected = "auto", name, referer } = input.parse(rawInput);
        let parsed: URL;
        try { parsed = new URL(url); } catch { fail("链接格式不正确，需要完整的 https 地址"); }
        if (parsed.protocol !== "https:") fail("仅支持 https 链接");
        const headers: Record<string, string> = {
          "User-Agent": process.env.LUMO_MEDIA_FETCH_USER_AGENT?.trim() || DEFAULT_UA,
          Accept: "image/*,audio/*,video/*,*/*;q=0.5",
          Referer: referer && /^https:\/\//i.test(referer) ? referer : `${parsed.origin}/`,
        };
        let response: Response | undefined;
        let lastError = "未知原因";
        let attempts = 0;
        for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
          attempts = attempt + 1;
          signal?.throwIfAborted();
          const timeout = AbortSignal.timeout(60_000);
          const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
          try {
            response = await requestFollowingRedirects(parsed, headers, combined);
            const status = response.status;
            if (status === 401 || status === 403) fail(`防盗链拒绝（HTTP ${status}），可尝试提供 referer 或更换来源`);
            if (status === 404) fail("源地址不存在（HTTP 404），请确认链接是否有效");
            if (status === 429 || status >= 500) { lastError = `源站暂时不可用（HTTP ${status}）`; response = undefined; throw new Error(lastError); }
            if (!response.ok) fail(`源站拒绝下载（HTTP ${status}）`);
            break;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (/^防盗链|^源地址不存在|^源站拒绝|^仅支持|^域名解析失败|^出于安全|^重定向/.test(message)) throw error;
            lastError = /Timeout|timeout|aborted/i.test(message) ? "下载超时（60s）" : message;
            response = undefined;
            if (attempt < RETRY_DELAYS_MS.length) await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
          }
        }
        if (!response) fail(`下载失败（已重试 ${Math.max(0, attempts - 1)} 次，共 ${attempts} 次尝试）：${lastError}`);
        const contentType = (response!.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        let meta = MIME_KIND[contentType];
        if (!meta && contentType === "application/octet-stream") {
          const ext = (parsed.pathname.split(".").pop() ?? "").toLowerCase();
          if (EXT_MIME[ext]) meta = MIME_KIND[EXT_MIME[ext]];
        }
        if (!meta) fail(`内容类型不支持：${contentType || "未知"}（仅支持常见的图片/音频/视频格式）`);
        if (expected !== "auto" && expected !== meta.kind) fail(`内容类型与期望不一致：期望 ${expected}，实际 ${meta.kind}（${contentType}）`);
        const limit = LIMITS[meta.kind];
        const bytes = await readBodyWithLimit(response!, limit, meta.kind).catch(error => { throw error; });
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const relativePath = `assets/imported/${sha256}.${meta.ext}`;
        const root = await realpath(cwd);
        const { path: absolutePath } = await resolveWorkspacePath(root, relativePath, true);
        await mkdir(dirname(absolutePath), { recursive: true, mode: 0o700 });
        const existing = await stat(absolutePath).then(info => info.size).catch(() => undefined);
        const duplicate = existing === bytes.byteLength;
        if (!duplicate) await writeAtomic(absolutePath, bytes);
        const record = {
          url, finalUrl: response!.url || parsed.href, fetchedAt: new Date().toISOString(), bytes: bytes.byteLength,
          sha256, contentType: contentType || EXT_MIME[meta.ext], kind: meta.kind, ...(name ? { name } : {}), ...(headers.Referer ? { referer: headers.Referer } : {}),
        };
        const recordPath = `assets/imported/${sha256}.source.json`;
        const { path: absoluteRecord } = await resolveWorkspacePath(root, recordPath, true);
        await writeAtomic(absoluteRecord, JSON.stringify(record, null, 2));
        const payload = {
          status: "ok" as const, path: relativePath, absolutePath, kind: meta.kind, mimeType: record.contentType, bytes: bytes.byteLength,
          sha256, source: record, ...(duplicate ? { duplicate: true } : {}),
          hint: "已入库到 assets/imported/；放进画布或剪辑台时用这个项目内相对路径。来源记录在同名 .source.json。",
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], details: payload };
      },
    }];
    return tools;
  },
};
