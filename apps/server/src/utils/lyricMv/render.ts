import { executeSceneRender } from "@/utils/filmWorkflow/renderExecution";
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
  let subtitleIndex = 0;
  await executeSceneRender({
    executable, width, height, fps, durationFrames, markup, output, signal,
    frameKey(frame) {
      while (subtitles[subtitleIndex]?.toFrame <= frame) subtitleIndex++;
      const subtitle = subtitles[subtitleIndex];
      return subtitle && subtitle.fromFrame <= frame ? subtitle.text : "";
    },
    draw: (page, text) => page.evaluate(`void (document.querySelector('main').textContent = ${JSON.stringify(text)})`),
    cache: (text, capture) => options.sceneImage(JSON.stringify([markup, text]), capture),
    audioInputs: ["-protocol_whitelist", "file", "-ss", String(startMs / 1000), "-i", audio],
    outputArgs: ["-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "veryfast", "-threads", "3",
      "-pix_fmt", "yuv420p", "-c:a", "aac", "-af", `atrim=duration=${durationMs / 1000}`, "-t", String(durationFrames / fps)],
  });
}
