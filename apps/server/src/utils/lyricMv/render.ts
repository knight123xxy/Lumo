import { spawn } from "node:child_process";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { withChrome } from "@/utils/showcase/chrome";
import type { RenderPlan } from "@/utils/filmWorkflow/renderPlan";

const looks = {
  pixel: { background: "#15102f", foreground: "#ccff68", font: "monospace", radius: 0 },
  paper: { background: "#e8d2ae", foreground: "#3a2119", font: "serif", radius: 24 },
  editorial: { background: "#f8f5ef", foreground: "#101010", font: "serif", radius: 0 },
  neon: { background: "#080c22", foreground: "#85faff", font: "sans-serif", radius: 72 },
};
export type LyricStyle = keyof typeof looks;
export async function renderLyricPreview(options: {
  executable: string; audio: string; output: string; durationMs: number; plan: RenderPlan;
  style: LyricStyle; treatment: number; signal: AbortSignal;
  sceneImage: (key: string, capture: () => Promise<Uint8Array>) => Promise<Uint8Array>;
}) {
  const { executable, audio, output, durationMs, plan, style, treatment, signal } = options;
  const { width, height, fps, durationFrames, subtitles } = plan;
  const startMs = plan.audio[0].sourceInMs;
  const { background, foreground, font, radius } = looks[style];
  const align = ["center", "left", "right", "center"][treatment];
  const markup = `<body style="margin:0;width:${width}px;height:${height}px;display:grid;place-items:center;background:${background};color:${foreground};font:700 100px ${font};text-align:${align}"><main style="box-sizing:border-box;width:80%;max-height:90%;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;border:8px solid;padding:96px;border-radius:${radius}px"></main></body>`;
  const seconds = durationFrames / fps;
  await withChrome({ width, height }, async page => {
    await raceWithAbortSignal(page.navigate(`data:text/html;charset=utf-8,${encodeURIComponent(markup)}`), signal);
    const child = spawn(executable, [
      "-v", "error", "-nostdin", "-n", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "pipe:0",
      "-protocol_whitelist", "file", "-ss", String(startMs / 1000), "-i", audio,
      "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "veryfast", "-threads", "3",
      "-pix_fmt", "yuv420p", "-c:a", "aac", "-af", `atrim=duration=${durationMs / 1000}`,
      "-t", String(seconds), "-movflags", "+faststart", output,
    ], { stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-800); });
    const finished = once(child, "close");
    const frames = async function* () {
      let image: Uint8Array | undefined;
      let previous = "";
      let subtitleIndex = 0;
      for (let frame = 0; frame < durationFrames; frame++) {
        signal.throwIfAborted();
        while (subtitles[subtitleIndex]?.toFrame <= frame) subtitleIndex++;
        const subtitle = subtitles[subtitleIndex];
        const text = subtitle && subtitle.fromFrame <= frame ? subtitle.text : "";
        if (!image || text !== previous) {
          image = await options.sceneImage(JSON.stringify([markup, text]), async () => {
            await raceWithAbortSignal(page.evaluate(`void (document.querySelector('main').textContent = ${JSON.stringify(text)})`), signal);
            await raceWithAbortSignal(page.evaluate("document.fonts.ready.then(() => true)"), signal);
            return raceWithAbortSignal(page.screenshot("png"), signal);
          });
          previous = text;
        }
        yield image;
      }
    };
    try {
      await Promise.all([pipeline(frames(), child.stdin, { signal }), finished.then(([code]) => {
        if (code !== 0) throw Object.assign(new Error(stderr.trim() || "歌词 MV 编码失败"), { status: 422 });
      })]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await finished.catch(() => {});
    }
  });
}
