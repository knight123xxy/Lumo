import { spawn } from "node:child_process";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { withChrome, type ChromePage } from "@/utils/showcase/chrome";
import type { RenderPlan } from "./renderPlan";

export async function encodeRender({ executable, inputs, outputArgs, output, signal, frames, cwd }: {
  executable: string; inputs: string[]; outputArgs: string[]; output: string; signal: AbortSignal;
  frames?: AsyncIterable<Uint8Array>; cwd?: string;
}) {
  signal.throwIfAborted();
  const child = spawn(executable, [
    "-v", "error", "-nostdin", "-n", ...inputs, ...outputArgs, "-movflags", "+faststart", output,
  ], { cwd, stdio: [frames ? "pipe" : "ignore", "ignore", "pipe"], windowsHide: true });
  let stderr = "";
  child.stderr!.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-1000); });
  const closed = new Promise<void>(resolve => { child.once("close", () => resolve()); });
  const finished = once(child, "close").then(([code]) => {
    if (code !== 0) throw Object.assign(new Error(stderr.trim() || "视频编码失败"), { status: 422 });
  });
  try {
    await raceWithAbortSignal(Promise.all([finished, frames && pipeline(frames, child.stdin!, { signal })]), signal);
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  }
}

export async function executeRenderPlan({ plan, executable, output, signal, resolveAsset, frames, musicDurationMs }: {
  plan: RenderPlan; executable: string; output: string; signal: AbortSignal;
  resolveAsset: (path: string) => Promise<string>; frames?: AsyncIterable<Uint8Array>; musicDurationMs?: number;
}) {
  const { fps, durationFrames } = plan;
  const duration = durationFrames / fps;
  const inputs = frames ? ["-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "pipe:0"] : [];
  const filters: string[] = [];
  let inputIndex = frames ? 1 : 0;
  let video = "0:v:0";
  if (!frames) {
    // ACT: 硬切拼接已渲染镜头，旧镜头允许补齐一帧。
    let cursor = 0;
    for (const clip of plan.video) {
      if (clip.status !== "ready" || !clip.asset || clip.fromFrame !== cursor) {
        throw Object.assign(new Error("渲染计划缺少连续的画面素材"), { status: 409 });
      }
      const { path, sourceInFrame } = clip.asset;
      const end = sourceInFrame + clip.toFrame - clip.fromFrame;
      inputs.push("-protocol_whitelist", "file", "-i", await resolveAsset(path));
      filters.push(`[${inputIndex}:v:0]fps=${fps},setsar=1,tpad=stop_mode=clone:stop=1,trim=start_frame=${sourceInFrame}:end_frame=${end},setpts=PTS-STARTPTS[v${inputIndex}]`);
      inputIndex++;
      cursor = clip.toFrame;
    }
    if (cursor !== durationFrames) throw Object.assign(new Error("渲染计划的画面未覆盖完整时间轴"), { status: 422 });
    filters.push(`${plan.video.map((_, index) => `[v${index}]`).join("")}concat=n=${plan.video.length}:v=1:a=0,settb=1/${fps},setpts=N[vout]`);
    video = "[vout]";
  }
  const audio: string[] = [];
  for (const track of plan.audio) {
    inputs.push("-protocol_whitelist", "file", "-ss", String(track.sourceInMs / 1000), "-i", await resolveAsset(track.path));
    const seconds = (track.toFrame - track.fromFrame) / fps;
    const trim = track.role === "music" && musicDurationMs !== undefined ? Math.min(seconds, musicDurationMs / 1000) : seconds;
    const delay = Math.round(track.fromFrame * 48000 / fps);
    const label = `a${inputIndex}`;
    filters.push(`[${inputIndex++}:a:0]aformat=sample_rates=48000:channel_layouts=stereo,atrim=duration=${trim},asetpts=PTS-STARTPTS,adelay=${delay}S:all=1[${label}]`);
    audio.push(`[${label}]`);
  }
  if (!frames) {
    filters.push(`anullsrc=r=48000:cl=stereo:d=${duration}[silence]`);
    audio.unshift("[silence]");
  }
  if (audio.length > 1) filters.push(`${audio.join("")}amix=inputs=${audio.length}:duration=longest:normalize=0,alimiter=limit=0.95:level=false:latency=true[aout]`);
  const audioMap = audio.length > 1 ? "[aout]" : audio[0];
  await encodeRender({ executable, inputs, output, signal, frames, outputArgs: [
    ...(filters.length ? ["-filter_complex", filters.join(";")] : []), "-map", video,
    ...(audioMap ? ["-map", audioMap, "-c:a", "aac", ...(frames ? [] : ["-b:a", "128k"])] : ["-an"]),
    "-c:v", "libx264", "-preset", "veryfast", "-threads", "3", ...(frames ? [] : ["-crf", "20"]),
    "-pix_fmt", "yuv420p", "-t", String(duration),
  ] });
}

export async function executeSceneRender<T>({ executable, width, height, fps, durationFrames, markup, output, signal,
  frameKey, draw, cache, outputArgs, composition,
}: {
  executable: string; width: number; height: number; fps: number; durationFrames: number; markup: string;
  output: string; signal: AbortSignal; frameKey: (frame: number) => T;
  draw: (page: ChromePage, key: T) => Promise<unknown>;
  cache?: (key: T, capture: () => Promise<Uint8Array>) => Promise<Uint8Array>;
  outputArgs?: string[];
  composition?: Pick<Parameters<typeof executeRenderPlan>[0], "plan" | "resolveAsset" | "musicDurationMs">;
}) {
  signal.throwIfAborted();
  await withChrome({ width, height }, async page => {
    await raceWithAbortSignal(page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`), signal);
    await raceWithAbortSignal(page.evaluate("document.fonts.ready.then(() => true)"), signal);
    async function* frames() {
      let previous: T | undefined;
      let image: Uint8Array | undefined;
      for (let frame = 0; frame < durationFrames; frame++) {
        signal.throwIfAborted();
        const key = frameKey(frame);
        if (!image || !Object.is(previous, key)) {
          const capture = async () => {
            await raceWithAbortSignal(draw(page, key), signal);
            return raceWithAbortSignal(page.screenshot("png"), signal);
          };
          image = await (cache ? cache(key, capture) : capture());
          previous = key;
        }
        yield image;
      }
    }
    if (composition) return executeRenderPlan({ ...composition, executable, output, signal, frames: frames() });
    await encodeRender({ executable, output, signal, frames: frames(),
      inputs: ["-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "pipe:0"],
      outputArgs: outputArgs ?? [],
    });
  });
}
