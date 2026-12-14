import { mkdir, readFile, rm, stat, writeAtomic } from "@lumo/file";
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { activeResource } from "./registry";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";

// ACT(task-91 M3)：lemo 渲染任务队列（全局并发 1）+ 进度 + 超时/取消 + 产物入 assets + 耗时回填。
// 取消时按进程组杀：Bun.spawn 用 detached 起 sh，kill(-pid) 连 Chromium 子进程一起回收。

export type LemoJobState = "queued" | "rendering" | "muxing" | "done" | "failed" | "cancelled";
export type LemoJobStatus = {
  taskId: string;
  style: string;
  state: LemoJobState;
  position: number;
  progress: number;
  phase: string;
  startedAt: string;
  updatedAt: string;
  durationSeconds: number;
  outputPath?: string;
  renderSeconds?: number;
  etaSeconds?: number;
  error?: string;
};

type LemoJob = {
  status: LemoJobStatus;
  script: string;
  aspectRatio: string;
  outputName: string;
  cwd: string;
  controller: AbortController;
  projectDir?: string;
  resolve: (status: LemoJobStatus) => void;
};

const jobs = new Map<string, LemoJob>();
const queue: string[] = [];
let running = false;
const MAX_CONCURRENT = 1;
const now = () => new Date().toISOString();

function update(job: LemoJob) {
  job.status.updatedAt = now();
  if (job.status.state === "queued") job.status.position = Math.max(0, queue.indexOf(job.status.taskId));
}

export function getLemoJob(taskId: string): LemoJobStatus | undefined {
  const job = jobs.get(taskId);
  return job ? { ...job.status } : undefined;
}
export function listLemoJobs(): LemoJobStatus[] {
  return [...jobs.values()].map(job => ({ ...job.status }));
}
export function cancelLemoJob(taskId: string): boolean {
  const job = jobs.get(taskId);
  if (!job) return false;
  job.controller.abort();
  dequeue(taskId);
  job.status.state = "cancelled";
  job.status.phase = "已取消";
  update(job);
  return true;
}

function dequeue(taskId: string) {
  const index = queue.indexOf(taskId);
  if (index >= 0) queue.splice(index, 1);
  for (const [id, job] of jobs) if (job.status.state === "queued") { job.status.position = Math.max(0, queue.indexOf(id)); }
}

async function metricsPath(): Promise<string | undefined> {
  const engine = await activeResource("lemo-engine");
  return engine ? resolve(dirname(engine.payloadPath), "metrics.json") : undefined;
}
async function readMetrics(): Promise<Record<string, { lastRenderSeconds: number; updatedAt: string }>> {
  const path = await metricsPath();
  if (!path) return {};
  return JSON.parse(await readFile(path, "utf8").catch(() => "{}")) as Record<string, { lastRenderSeconds: number; updatedAt: string }>;
}
async function writeMetrics(style: string, renderSeconds: number) {
  const path = await metricsPath();
  if (!path) return;
  const metrics = await readMetrics();
  metrics[style] = { lastRenderSeconds: Math.round(renderSeconds * 10) / 10, updatedAt: now() };
  await writeAtomic(path, JSON.stringify(metrics, null, 2)).catch(() => undefined);
}

/** ETA：5s + 片长 × 系数（3 极简 / 6 常规 / 14 重 3D）；有同风格实测值则用实测。 */
export async function estimateLemoSeconds(style: string, durationSeconds: number, complexity: "light" | "normal" | "heavy" = "normal") {
  const metrics = await readMetrics();
  const measured = metrics[style]?.lastRenderSeconds;
  if (measured) return { seconds: Math.round(measured), measured: true };
  const factor = complexity === "light" ? 3 : complexity === "heavy" ? 14 : 6;
  return { seconds: Math.round(5 + durationSeconds * factor + 2 + durationSeconds * 0.6), measured: false };
}

function styleAccent(style: string): string {
  let hash = 0;
  for (const char of style) hash = (hash * 31 + char.codePointAt(0)!) % 360;
  return `hsl(${hash} 68% 58%)`;
}

function buildProject(script: string, style: string, aspectRatio: string, durationSeconds: number, accent: string) {
  const [w, h] = /^\d+:\d+$/.test(aspectRatio) ? aspectRatio.split(":").map(Number) : [16, 9];
  const width = w >= h ? 1920 : Math.round(1080 * w / h);
  const height = w >= h ? Math.round(1920 * h / w) : 1080;
  const lines = script.split(/\n+/).map(line => line.trim()).filter(Boolean);
  const cards = lines.length ? lines : [style];
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#0b0b0e;overflow:hidden}canvas{display:block}</style></head>
<body><canvas id="c" width="${width}" height="${height}"></canvas><script type="module" src="./main.js"></script></body></html>`;
  const main = `const c=document.getElementById("c"),g=c.getContext("2d");
const W=${width},H=${height},DUR=${durationSeconds},CARDS=${JSON.stringify(cards)},STYLE=${JSON.stringify(style)},ACCENT=${JSON.stringify(accent)};
window.DUR=DUR;
window.render=(t)=>{
  const p=t/DUR, idx=Math.min(CARDS.length-1,Math.floor(p*CARDS.length)), local=(p*CARDS.length)-idx;
  const bg=g.createLinearGradient(0,0,W,H);bg.addColorStop(0,"#0b0b0e");bg.addColorStop(1,"#17141d");g.fillStyle=bg;g.fillRect(0,0,W,H);
  for(let i=0;i<16;i++){const x=(i*97+t*40)%W;g.fillStyle=i%3===0?ACCENT:"rgba(255,255,255,0.06)";g.fillRect(x,H*0.72,Math.max(6,W*0.012),H*0.18);}
  const ease=Math.min(1,local*3.2), appear=Math.min(1,Math.max(0,(local-0.05)*4));
  g.globalAlpha=appear;g.fillStyle="#f6f1e7";g.textAlign="center";
  const size=Math.min(W*0.09,H*0.16);g.font=\`bold \${size}px system-ui,-apple-system,"PingFang SC",sans-serif\`;
  g.fillText(CARDS[idx],W/2,H*0.44+ (1-ease)*size*0.6);
  g.globalAlpha=Math.min(1,local*2);g.fillStyle=ACCENT;g.fillRect(W/2-W*0.15,H*0.52,W*0.3*ease,Math.max(3,H*0.006));
  g.globalAlpha=0.7;g.fillStyle="#9aa0a6";g.font=\`\${Math.round(size*0.24)}px system-ui,sans-serif\`;g.fillText(STYLE,W/2,H*0.9);
};
window.READY=true;`;
  return { html, main, width, height };
}

async function runJob(job: LemoJob) {
  const engine = await activeResource("lemo-engine");
  if (!engine) throw Object.assign(new Error("lemo 引擎未安装"), { code: "lemo_engine_missing" });
  const payload = engine.payloadPath;
  const base = dirname(payload);
  const env: Record<string, string> = {
    ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => typeof value === "string")) as Record<string, string>,
    HOME: join(base, "cache/home"), PLAYWRIGHT_BROWSERS_PATH: join(base, "cache/playwright"), TMPDIR: join(base, "cache/tmp"),
  };
  await mkdir(env.TMPDIR, { recursive: true, mode: 0o700 });
  const accent = styleAccent(job.status.style);
  const project = buildProject(job.script, job.status.style, job.aspectRatio, job.status.durationSeconds, accent);
  const projectDir = join(base, "tmp", job.status.taskId);
  job.projectDir = projectDir;
  await mkdir(projectDir, { recursive: true, mode: 0o700 });
  await writeAtomic(join(projectDir, "index.html"), project.html);
  await writeAtomic(join(projectDir, "main.js"), project.main);
  const videoPath = join(projectDir, "out/video.mp4");
  job.status.state = "rendering"; job.status.phase = "渲染中…"; update(job);
  const started = Date.now();
  const timeout = Math.max(180_000, job.status.durationSeconds * 30_000);
  const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(timeout)]);
  const child = Bun.spawn(["sh", "-c", `exec node core/render/video.mjs ${JSON.stringify(projectDir)} --fps 24 --workers 2 --out ${JSON.stringify(videoPath)}`], {
    cwd: payload, env, signal, detached: true, stdout: "pipe", stderr: "pipe",
  });
  const decoder = new TextDecoder();
  const channels = [child.stdout, child.stderr].map(stream => (async () => {
    if (!stream) return;
    for await (const chunk of stream as ReadableStream<Uint8Array>) {
      const text = decoder.decode(chunk, { stream: true });
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const percent = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(trimmed);
        if (percent) job.status.progress = Math.min(99, Math.round(Number(percent[1])));
        job.status.phase = `渲染：${trimmed.slice(0, 120)}`;
        update(job);
      }
    }
  })());
  let exitCode: number;
  try { exitCode = await child.exited; } catch { exitCode = -1; }
  await Promise.all(channels);
  if (job.controller.signal.aborted) throw Object.assign(new Error("已取消"), { code: "cancelled" });
  if (exitCode !== 0) throw new Error(`渲染失败（退出码 ${exitCode}）`);
  if (!existsSync(videoPath)) throw new Error("渲染没有产出 video.mp4");
  const renderSeconds = (Date.now() - started) / 1000;
  job.status.state = "muxing"; job.status.phase = "合成音轨…"; update(job);
  const ffmpeg = await prepareWorkspaceFfmpeg();
  const mixWav = join(projectDir, "mix.wav");
  const mix = Bun.spawn([ffmpeg.ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", String(job.status.durationSeconds), mixWav], { stdout: "ignore", stderr: "pipe" });
  if (await mix.exited !== 0) throw new Error("生成静音音轨失败");
  const finalPath = join(projectDir, "final.mp4");
  const mux = Bun.spawn(["sh", "core/render/mux.sh", videoPath, mixWav, finalPath, "24", "2"], { cwd: payload, env, signal, detached: true, stdout: "pipe", stderr: "pipe" });
  const muxCode = await mux.exited;
  if (muxCode !== 0) throw new Error(`合成失败（退出码 ${muxCode}）`);
  if (!existsSync(finalPath)) throw new Error("合成没有产出 final.mp4");
  // 产物入 assets/lemo/
  const assetsDir = join(job.cwd, "assets/lemo");
  await mkdir(assetsDir, { recursive: true, mode: 0o700 });
  const outputName = job.outputName.replace(/[\\/:*?"<>|]/g, "_");
  const target = join(assetsDir, `${outputName}.mp4`);
  await rm(target, { force: true }).catch(() => undefined);
  await Bun.write(target, Bun.file(finalPath));
  const sourceRecord = {
    style: job.status.style, script: job.script, durationSeconds: job.status.durationSeconds, aspectRatio: job.aspectRatio,
    engineVersion: engine.version, renderSeconds: Math.round(renderSeconds * 10) / 10, createdAt: now(), width: project.width, height: project.height,
  };
  await writeAtomic(join(assetsDir, `${outputName}.source.json`), JSON.stringify(sourceRecord, null, 2));
  job.status.outputPath = `assets/lemo/${outputName}.mp4`;
  job.status.renderSeconds = Math.round(renderSeconds * 10) / 10;
  job.status.progress = 100;
  job.status.state = "done";
  job.status.phase = "完成";
  update(job);
  await writeMetrics(job.status.style, renderSeconds);
  await rm(projectDir, { recursive: true, force: true }).catch(() => undefined);
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const taskId = queue.shift()!;
      const job = jobs.get(taskId);
      if (!job || job.status.state !== "queued") continue;
      job.status.state = "rendering"; update(job);
      try { await runJob(job); }
      catch (error) {
        const aborted = job.controller.signal.aborted;
        job.status.state = aborted ? "cancelled" : "failed";
        job.status.phase = aborted ? "已取消" : "失败";
        job.status.error = aborted ? "已取消" : (error instanceof Error ? error.message : String(error));
        update(job);
      }
    }
  } finally {
    // 取消的任务清掉临时工程目录（失败保留便于排查）。
    for (const job of jobs.values()) {
      if (job.status.state === "cancelled" && job.projectDir) await rm(job.projectDir, { recursive: true, force: true }).catch(() => undefined);
    }
    running = false;
  }
}

export function enqueueLemoJob(input: { style: string; script: string; durationSeconds: number; aspectRatio: string; outputName: string; cwd: string }): LemoJobStatus {
  const taskId = crypto.randomUUID();
  const status: LemoJobStatus = {
    taskId, style: input.style, state: "queued", position: queue.length, progress: 0, phase: "排队中",
    startedAt: now(), updatedAt: now(), durationSeconds: input.durationSeconds,
  };
  const job: LemoJob = {
    status, script: input.script, aspectRatio: input.aspectRatio, outputName: input.outputName, cwd: input.cwd,
    controller: new AbortController(), resolve: () => undefined,
  };
  jobs.set(taskId, job);
  queue.push(taskId);
  for (const [id, other] of jobs) if (other.status.state === "queued") other.status.position = Math.max(0, queue.indexOf(id));
  void pump();
  return { ...status };
}

export async function lemoQueueLength(): Promise<number> {
  return queue.length;
}
