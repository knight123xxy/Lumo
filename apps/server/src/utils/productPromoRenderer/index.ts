import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { copyFile, mkdtemp, readFile, rename, rm, stat, writeFile } from "@lumo/file";
import { file } from "@lumo/file/bun";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { withChrome, type ChromePage } from "@/utils/showcase/chrome";
import { resolveWorkspacePath } from "@/utils/workspace/files";

export type ProductPromoInput = {
  title: string;
  subtitle: string;
  ending: string;
  operationPath: string;
  resultPath: string;
};

const width = 1920;
const height = 1080;
const fps = 30;
const duration = 20;
const previewTime = 9;
const mediaLimit = 512 * 1024 * 1024;
const sourceTypes: Record<string, string> = {
  "index.html": "text/html; charset=utf-8",
  "runtime.js": "text/javascript; charset=utf-8",
  "slots.json": "application/json; charset=utf-8",
  "compositions/sceneIntro.html": "text/html; charset=utf-8",
  "compositions/sceneCanvas.html": "text/html; charset=utf-8",
  "compositions/sceneOutro.html": "text/html; charset=utf-8",
  "media/logo.png": "image/png",
  "vendor/gsap/gsap.min.js": "text/javascript; charset=utf-8",
  "vendor/fonts/inter.css": "text/css; charset=utf-8",
  ...Object.fromEntries([400, 500, 600, 700].map(weight => [`vendor/fonts/inter${weight}.ttf`, "font/ttf"])),
};
const mediaTypes: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};
const contentPolicy = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";
const responseHeaders = { "cache-control": "no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" };

type Media = { path: string; type: string; size: number };

async function stageMedia(workspace: string, relativePath: string, work: string, name: string): Promise<Media> {
  const { path } = await resolveWorkspacePath(workspace, relativePath);
  const extension = extname(path).toLowerCase();
  const type = mediaTypes[extension];
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    throw Object.assign(new Error("演示视频不存在"), { status: 404 });
  });
  if (!type || !info.isFile() || info.size <= 0) {
    throw Object.assign(new Error("演示素材必须是非空 MP4、M4V、MOV 或 WebM 视频"), { status: 400 });
  }
  if (info.size > mediaLimit) throw Object.assign(new Error("单个演示素材不能超过 512 MB"), { status: 413 });
  const staged = join(work, `${name}${extension}`);
  await copyFile(path, staged);
  return { path: staged, type, size: (await stat(staged)).size };
}

function serveMedia(request: Request, media: Media) {
  const headers = { ...responseHeaders, "accept-ranges": "bytes", "content-type": media.type };
  let start = 0;
  let end = media.size - 1;
  const range = request.headers.get("range");
  if (range !== null) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (match) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    }
    if (!match || start > end) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${media.size}` } });
  }
  return new Response(request.method === "HEAD" ? null : file(media.path).slice(start, end + 1), {
    status: range === null ? 200 : 206,
    headers: {
      ...headers,
      "content-length": String(end - start + 1),
      ...(range === null ? {} : { "content-range": `bytes ${start}-${end}/${media.size}` }),
    },
  });
}

async function openRenderServer(sourceRoot: string, operation: Media, result: Media) {
  const sources = new Map(await Promise.all(Object.entries(sourceTypes).map(async ([name, type]) => [name, {
    type, content: await readFile(join(sourceRoot, name)),
  }] as const)));
  const prefix = `/${crypto.randomUUID()}/`;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const valid = url.host === `127.0.0.1:${server.port}` && url.pathname.startsWith(prefix)
        && (request.method === "GET" || request.method === "HEAD");
      if (!valid) return new Response(null, { status: 404 });
      const name = url.pathname.slice(prefix.length);
      if (name === "operation") return serveMedia(request, operation);
      if (name === "result") return serveMedia(request, result);
      const source = sources.get(name);
      if (!source) return new Response(null, { status: 404 });
      return new Response(request.method === "HEAD" ? null : source.content, { headers: {
        ...responseHeaders, "content-type": source.type, "content-security-policy": contentPolicy,
      } });
    },
  });
  return { server, entry: new URL(`${prefix}index.html?render`, server.url).href };
}

async function encode(page: ChromePage, track: string, output: string, signal: AbortSignal) {
  const executable = process.env.LUMO_FFMPEG?.trim() || (await prepareWorkspaceFfmpeg(signal)).ffmpeg;
  signal.throwIfAborted();
  const child = spawn(executable, [
    "-v", "error", "-nostdin", "-n", "-protocol_whitelist", "pipe", "-f", "image2pipe", "-framerate", String(fps), "-i", "pipe:0",
    "-protocol_whitelist", "file", "-f", "wav", "-stream_loop", "-1", "-i", track, "-af", "volume=0.34,afade=t=out:st=19:d=1",
    "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-threads", "3", "-preset", "veryfast", "-crf", "18",
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-t", String(duration), "-movflags", "+faststart", output,
  ], { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-800); });
  const closed = once(child, "close");
  const finished = closed.then(([code]) => {
    if (code !== 0) throw new Error(stderr.trim() || "FFmpeg 编码失败");
  });
  try {
    const frames = async function* () {
      let image: Uint8Array | undefined;
      for (let index = 0; index < duration * fps; index += 1) {
        signal.throwIfAborted();
        // The final outro keyframe is at 17.2s. Reuse it for the static hold.
        if (!image || index <= 17.2 * fps) {
          await raceWithAbortSignal(page.evaluate(`window.renderFrame(${index / fps})`), signal);
          image = await raceWithAbortSignal(page.screenshot("jpeg", 92), signal);
        }
        yield image;
      }
    };
    await Promise.all([finished, pipeline(frames(), child.stdin, { signal })]);
  } catch (cause) {
    if (signal.aborted) signal.throwIfAborted();
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") {
      throw Object.assign(new Error("未找到 FFmpeg，请安装 FFmpeg 或设置 LUMO_FFMPEG"), { status: 503 });
    }
    throw cause;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed.catch(() => {});
  }
}

// sourceRoot 必须由服务端从应用安装资源解析。项目副本仅供用户查看和离线编辑。
export async function renderProductPromo(
  sourceRoot: string,
  workspace: string,
  input: ProductPromoInput,
  output: string,
  mode: "preview" | "export",
  signal?: AbortSignal,
): Promise<void> {
  if (![sourceRoot, workspace, output].every(isAbsolute)) throw new TypeError("渲染根路径和输出必须使用绝对路径");
  const deadline = AbortSignal.timeout(mode === "preview" ? 60000 : 600000);
  const renderSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  renderSignal.throwIfAborted();
  const work = await mkdtemp(join(tmpdir(), "lumoProductPromo"));
  try {
    const operation = await stageMedia(workspace, input.operationPath, work, "operation");
    renderSignal.throwIfAborted();
    const result = await stageMedia(workspace, input.resultPath, work, "result");
    renderSignal.throwIfAborted();
    const { server, entry } = await openRenderServer(sourceRoot, operation, result);
    try {
      const staging = await mkdtemp(join(dirname(output), ".lumoProductPromo"));
      try {
        const pendingOutput = join(staging, mode === "preview" ? "preview.png" : "export.mp4");
        await withChrome({ width, height }, async page => {
          await raceWithAbortSignal(page.navigate(entry), renderSignal);
          const slots = { title: input.title, subtitle: input.subtitle, ending: input.ending, operationPath: "./operation", resultPath: "./result" };
          const ready = await raceWithAbortSignal(page.evaluate(`window.prepareProductPromo(${JSON.stringify(slots)}).then(() => ({ ok: true }), error => ({ error: String(error.message) }))`), renderSignal) as { ok?: boolean; error?: string };
          if (!ready?.ok) throw Object.assign(new Error(ready?.error || "模板初始化失败"), { status: 422 });
          if (mode === "preview") {
            await raceWithAbortSignal(page.evaluate(`window.renderFrame(${previewTime})`), renderSignal);
            await writeFile(pendingOutput, await raceWithAbortSignal(page.screenshot("png"), renderSignal), { flag: "wx" });
          } else {
            await encode(page, join(sourceRoot, "media", "templateTrack.wav"), pendingOutput, renderSignal);
          }
        });
        renderSignal.throwIfAborted();
        await rename(pendingOutput, output);
      } finally {
        await rm(staging, { recursive: true, force: true }).catch(error => console.warn("产品宣传片输出临时目录清理失败", error));
      }
    } finally {
      await server.stop(true);
    }
  } catch (cause) {
    if (renderSignal.aborted) {
      const timedOut = renderSignal.reason?.name === "TimeoutError";
      throw Object.assign(new Error(timedOut ? "产品宣传片渲染超时" : "产品宣传片渲染已取消", { cause }), { status: timedOut ? 504 : 499 });
    }
    throw cause;
  } finally {
    await rm(work, { recursive: true, force: true }).catch(error => console.warn("产品宣传片临时素材清理失败", error));
  }
}
