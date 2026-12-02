import { spawn } from "node:child_process";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { withChrome, type ChromePage } from "@/utils/showcase/chrome";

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

export async function executeSceneRender<T>({ executable, width, height, fps, durationFrames, markup, output, signal,
  frameKey, draw, cache, audioInputs = [], outputArgs,
}: {
  executable: string; width: number; height: number; fps: number; durationFrames: number; markup: string;
  output: string; signal: AbortSignal; frameKey: (frame: number) => T;
  draw: (page: ChromePage, key: T) => Promise<unknown>;
  cache?: (key: T, capture: () => Promise<Uint8Array>) => Promise<Uint8Array>;
  audioInputs?: string[]; outputArgs: string[];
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
    await encodeRender({ executable, output, signal, frames: frames(),
      inputs: ["-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "pipe:0", ...audioInputs],
      outputArgs,
    });
  });
}
