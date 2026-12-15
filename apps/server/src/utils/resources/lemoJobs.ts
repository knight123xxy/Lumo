import { mkdir, readFile, rm, stat, writeAtomic } from "@lumo/file";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { activeResource } from "./registry";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { extractStyleSpec, buildSkeletonProject, mapGapsToOptions, type StyleSpec } from "./styleSpec";
import { reviewStyleFrames, type FrameReview } from "@/utils/vision/review";

// ACT(task-91 M3)：lemo 渲染任务队列（全局并发 1）+ 进度 + 超时/取消 + 产物入 assets + 耗时回填。
// 取消时按进程组杀：Bun.spawn 用 detached 起 sh，kill(-pid) 连 Chromium 子进程一起回收。


const PROJECT_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PROJECT_ALLOWED_EXT = /\.(html|js|mjs|css|json|png|jpe?g|webp|svg|gif|woff2?|ttf|otf|mp3|wav|ogg|mp4)$/i;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

/** A1：严格校验 Agent 工程。只允许相对小文件 + 三个渲染契约，缺契约立即报错（不等渲染失败）。 */
export function validateLemoProjectFiles(files: Record<string, string>) {
  const entries = Object.entries(files);
  if (!entries.length) throw new Error("projectFiles 为空");
  if (!entries.some(([name]) => name === "index.html")) throw new Error("工程不符合契约：缺少 index.html");
  let total = 0;
  for (const [name, content] of entries) {
    if (!PROJECT_FILE_PATTERN.test(name) || name.includes("..") || name.startsWith("/")) {
      throw new Error(`工程文件路径不允许：${name}（只允许相对路径）`);
    }
    if (!PROJECT_ALLOWED_EXT.test(name)) throw new Error(`工程文件类型不允许：${name}`);
    const bytes = new TextEncoder().encode(content).byteLength;
    if (bytes > MAX_FILE_BYTES) throw new Error(`工程文件过大：${name}（${(bytes / 1024 / 1024).toFixed(1)}MB，上限 2MB）`);
    total += bytes;
  }
  if (total > MAX_TOTAL_BYTES) throw new Error(`工程总大小 ${(total / 1024 / 1024).toFixed(1)}MB 超过 8MB 上限`);
  const combined = entries.filter(([name]) => /\.(html|js|mjs)$/i.test(name)).map(([, content]) => content).join("\n");
  for (const [token, label] of [["window.DUR", "window.DUR"], ["window.render", "window.render(t)"], ["window.READY", "window.READY"]]) {
    if (!combined.includes(token)) throw new Error(`工程不符合契约：缺少 ${label}`);
  }
}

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
  /** 工程渲染失败后自动降级为占位生成器时，指向降级任务 */
  fallbackTaskId?: string;
  degraded?: boolean;
  /** 模板模式：用的风格令牌（不硬编码，来自 STYLE.md 提取） */
  spec?: StyleSpec;
  /** 渲染自检结果（视觉模型打分 + 缺口） */
  review?: FrameReview & { rounds: number; keptRound?: number };
  fidelity?: "high" | "medium" | "low";
};

type LemoJob = {
  status: LemoJobStatus;
  script: string;
  aspectRatio: string;
  outputName: string;
  cwd: string;
  controller: AbortController;
  projectDir?: string;
  /** Agent 提供的工程文件（index.html/main.js…）；有则跳过占位生成器 */
  projectFiles?: Record<string, string>;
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


/** 从成片抽 3 帧（20%/50%/80%）给视觉模型评审。 */
async function extractReviewFrames(ffmpegPath: string, videoPath: string, durationSeconds: number, directory: string): Promise<Uint8Array[]> {
  const frames: Uint8Array[] = [];
  for (const ratio of [0.2, 0.5, 0.8]) {
    const target = join(directory, `review-${Math.round(ratio * 100)}.jpg`);
    const child = Bun.spawn([ffmpegPath, "-v", "error", "-y", "-ss", String(durationSeconds * ratio), "-i", videoPath, "-frames:v", "1", "-q:v", "3", target], { stdout: "ignore", stderr: "pipe" });
    if (await child.exited !== 0) continue;
    const bytes = await Bun.file(target).bytes().catch(() => undefined);
    if (bytes) frames.push(bytes);
  }
  return frames;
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
  const projectDir = join(base, "tmp", job.status.taskId);
  // 模板模式：从 STYLE.md 提取令牌 → 骨架模板（结构固定、只换令牌），比自由发挥/旧占位更接近风格。
  let spec: StyleSpec | undefined;
  let template: { html: string; main: string; width: number; height: number } | undefined;
  if (!job.projectFiles) {
    spec = await extractStyleSpec(job.status.style).catch(() => undefined);
    if (spec) {
      job.status.spec = spec;
      template = buildSkeletonProject(spec, job.script, job.aspectRatio, job.status.durationSeconds);
    }
  }
  const accent = styleAccent(job.status.style);
  const project = template ?? buildProject(job.script, job.status.style, job.aspectRatio, job.status.durationSeconds, accent);
  job.projectDir = projectDir;
  await mkdir(projectDir, { recursive: true, mode: 0o700 });
  if (job.projectFiles) {
    validateLemoProjectFiles(job.projectFiles);
    const files = Object.entries(job.projectFiles);
    if (!files.some(([name]) => name === "index.html")) throw new Error("工程缺少 index.html");
    for (const [name, content] of files) {
      const safe = name.replace(/\\/g, "/").replace(/^\.\//, "");
      if (!safe || safe.startsWith("/") || safe.includes("..")) throw new Error(`工程包含不安全路径：${name}`);
      const target = join(projectDir, safe);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeAtomic(target, content);
    }
  } else {
    await writeAtomic(join(projectDir, "index.html"), project.html);
    await writeAtomic(join(projectDir, "main.js"), project.main);
  }
  const videoPath = join(projectDir, "out/video.mp4");
  const finalPath = join(projectDir, "final.mp4");
  const timeoutMs = Math.max(180_000, job.status.durationSeconds * 30_000);
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  let renderSeconds = 0;
  const reviewRounds: { score: number; gaps: string[]; at: string; kept?: boolean }[] = [];

  /** 渲染一轮（骨架/工程）→ mux，返回本轮耗时。 */
  const renderSize = `${project.width}x${project.height}`;
  const renderAndMux = async () => {
    job.status.state = "rendering"; job.status.phase = "渲染中…"; job.status.progress = 0; update(job);
    const started = Date.now();
    const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(timeoutMs)]);
    const child = Bun.spawn(["sh", "-c", `exec node core/render/video.mjs ${JSON.stringify(projectDir)} --fps 24 --workers 2 --size ${renderSize} --out ${JSON.stringify(videoPath)}`], {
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
    // ACT：worker 可能仍持有 stdout/stderr 管道（Bun.spawn detached + 子进程树），
    // 无限 await channels 会让状态机卡在 rendering。给收尾一个上限，超时就继续推进。
    await Promise.race([Promise.all(channels), new Promise(resolve => setTimeout(resolve, 1500))]);
    if (job.controller.signal.aborted) throw Object.assign(new Error("已取消"), { code: "cancelled" });
    if (exitCode !== 0) throw new Error(`渲染失败（退出码 ${exitCode}）`);
    if (!existsSync(videoPath)) throw new Error("渲染没有产出 video.mp4");
    job.status.state = "muxing"; job.status.phase = "合成音轨…"; update(job);
    const ffmpeg = await prepareWorkspaceFfmpeg();
    const mixWav = join(projectDir, "mix.wav");
    const mix = Bun.spawn([ffmpeg.ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", String(job.status.durationSeconds), mixWav], { stdout: "ignore", stderr: "pipe" });
    if (await mix.exited !== 0) throw new Error("生成静音音轨失败");
    const mux = Bun.spawn(["sh", "core/render/mux.sh", videoPath, mixWav, finalPath, "24", "2"], { cwd: payload, env, signal, detached: true, stdout: "pipe", stderr: "pipe" });
    if (await mux.exited !== 0) throw new Error(`合成失败（退出码 ${await mux.exited}）`);
    if (!existsSync(finalPath)) throw new Error("合成没有产出 final.mp4");
    renderSeconds += (Date.now() - started) / 1000;
    return ffmpeg.ffmpeg;
  };

  // A 方案自检循环：渲染 → 评审（失败重试 1 次）→ 按 gaps 自动修正再渲染，最多 2 轮修正。
  let ffmpegPath = await renderAndMux();
  // 回退保护：记住「最佳一轮」的成片；后续轮次更差时恢复它，避免自动修改变差。
  const bestCopy = join(projectDir, "best.mp4");
  let bestScore = -1;
  let bestRound = 0;
  const keepBest = async (round: number, score: number) => {
    if (score <= bestScore) return false;
    await Bun.write(bestCopy, Bun.file(finalPath));
    bestScore = score;
    bestRound = round;
    return true;
  };
  let lastRound = 1;
  if (spec && template) {
    for (let round = 1; round <= 2; round += 1) {
      job.status.phase = round === 1 ? "自检：视觉模型评审中…" : `自检第 ${round} 轮：评审中…`; update(job);
      const checklist = [...spec.invariants, ...spec.geometry, ...spec.composition, ...spec.motion].filter(Boolean).slice(0, 10);
      const frames = await extractReviewFrames(ffmpegPath, finalPath, job.status.durationSeconds, projectDir);
      let review = frames.length ? await reviewStyleFrames({ images: frames, checklist, styleName: spec.name }).catch(() => undefined) : undefined;
      if (!review) { await sleep(1200); review = frames.length ? await reviewStyleFrames({ images: frames, checklist, styleName: spec.name }).catch(() => undefined) : undefined; }
      if (!review) { job.status.phase = "自检不可用（视觉模型未配置或调用失败），已跳过"; update(job); break; }
      const kept = await keepBest(round, review.score);
      reviewRounds.push({ score: review.score, gaps: review.gaps, at: now(), kept });
      lastRound = round;
      job.status.review = { ...review, rounds: round, keptRound: bestRound };
      job.status.fidelity = review.score >= 75 ? "high" : review.score >= 55 ? "medium" : "low";
      update(job);
      if (review.score >= 70 || round === 2) break;
      // 按缺口自动修正骨架并重渲染（通用映射，不按风格写死）
      const options = mapGapsToOptions(review.gaps, spec);
      job.status.phase = `按评审缺口修正（${round}/${2}）：重新渲染…`; update(job);
      const rebuilt = buildSkeletonProject(spec, job.script, job.aspectRatio, job.status.durationSeconds, options);
      await writeAtomic(join(projectDir, "index.html"), rebuilt.html);
      await writeAtomic(join(projectDir, "main.js"), rebuilt.main);
      await rm(videoPath, { force: true }).catch(() => undefined);
      await rm(`${videoPath}.lock`, { force: true }).catch(() => undefined);
      await rm(finalPath, { force: true }).catch(() => undefined);
      ffmpegPath = await renderAndMux();
    }
    if (bestRound && bestRound !== lastRound) {
      // 第 2 轮比第 1 轮差 → 恢复第 1 轮成片（回退保护）
      await Bun.write(finalPath, Bun.file(bestCopy));
      job.status.review = { ...(job.status.review as NonNullable<typeof job.status.review>), keptRound: bestRound };
      job.status.phase = `自动修正后评分下降，已保留第 ${bestRound} 轮成片（评分 ${bestScore}/100）`;
    }
    if (job.status.fidelity === "low") job.status.phase = job.status.review?.keptRound
      ? `还原度一般（评分 ${bestScore}/100，保留第 ${bestRound} 轮）`
      : `还原度一般（评分 ${reviewRounds.at(-1)?.score ?? "?"}/100）`;
    else if (!reviewRounds.length) job.status.phase = "完成（自检不可用：视觉模型未配置或调用失败，未评分）";
    await rm(bestCopy, { force: true }).catch(() => undefined);
  }
  const renderSecondsValue = renderSeconds;

  // 产物入 assets/lemo/
  const assetsDir = join(job.cwd, "assets/lemo");
  await mkdir(assetsDir, { recursive: true, mode: 0o700 });
  const outputName = job.outputName.replace(/[\\/:*?"<>|]/g, "_");
  const target = join(assetsDir, `${outputName}.mp4`);
  await rm(target, { force: true }).catch(() => undefined);
  await Bun.write(target, Bun.file(finalPath));
  const sourceRecord = {
    style: job.status.style, script: job.script, durationSeconds: job.status.durationSeconds, aspectRatio: job.aspectRatio,
    engineVersion: engine.version, renderSeconds: Math.round(renderSecondsValue * 10) / 10, createdAt: now(), width: project.width, height: project.height,
    reviewRounds,
    keptRound: job.status.review?.keptRound,
    mode: job.projectFiles ? "project" : (spec ? "template" : "placeholder"),
    ...(spec ? { styleSpec: { palette: spec.palette, colors: spec.colors, geometry: spec.geometry.slice(0, 4), composition: spec.composition.slice(0, 4), motion: spec.motion.slice(0, 4), invariants: spec.invariants.slice(0, 4) } } : {}),
    ...(job.status.review ? { review: { score: job.status.review.score, gaps: job.status.review.gaps, model: job.status.review.model, rounds: job.status.review.rounds } } : {}),
  };
  await writeAtomic(join(assetsDir, `${outputName}.source.json`), JSON.stringify(sourceRecord, null, 2));
  job.status.outputPath = `assets/lemo/${outputName}.mp4`;
  job.status.renderSeconds = Math.round(renderSecondsValue * 10) / 10;
  job.status.progress = 100;
  job.status.state = "done";
  job.status.phase = "完成";
  update(job);
  await writeMetrics(job.status.style, renderSecondsValue);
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
        const message = error instanceof Error ? error.message : String(error);
        job.status.state = aborted ? "cancelled" : "failed";
        job.status.phase = aborted ? "已取消" : "失败";
        job.status.error = aborted ? "已取消" : message;
        // A 方案兜底：Agent 工程渲染失败 → 自动用占位生成器再跑一次；原任务保留失败原因并标 degraded。
        if (!aborted && job.projectFiles) {
          try {
            const fallback = enqueueLemoJob({
              style: job.status.style, script: job.script || job.status.style, durationSeconds: job.status.durationSeconds,
              aspectRatio: job.aspectRatio, outputName: `${job.outputName}-degraded`, cwd: job.cwd,
            });
            job.status.fallbackTaskId = fallback.taskId;
            job.status.degraded = true;
            job.status.phase = "失败（已自动降级为简化版，见 fallbackTaskId）";
          } catch { /* 降级失败不覆盖原始错误 */ }
        }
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

export function enqueueLemoJob(input: { style: string; script?: string; durationSeconds: number; aspectRatio: string; outputName: string; cwd: string; projectFiles?: Record<string, string> }): LemoJobStatus {
  const taskId = crypto.randomUUID();
  const status: LemoJobStatus = {
    taskId, style: input.style, state: "queued", position: queue.length + (running ? 1 : 0), progress: 0, phase: "排队中",
    startedAt: now(), updatedAt: now(), durationSeconds: input.durationSeconds,
  };
  const job: LemoJob = {
    status, script: input.script ?? "", aspectRatio: input.aspectRatio, outputName: input.outputName, cwd: input.cwd, projectFiles: input.projectFiles,
    controller: new AbortController(), resolve: () => undefined,
  };
  jobs.set(taskId, job);
  queue.push(taskId);
  for (const [id, other] of jobs) if (other.status.state === "queued") other.status.position = Math.max(0, queue.indexOf(id)) + (running ? 1 : 0);
  void pump();
  return { ...status };
}

export async function lemoQueueLength(): Promise<number> {
  return queue.length;
}
