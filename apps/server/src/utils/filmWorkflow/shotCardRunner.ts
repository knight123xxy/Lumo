import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { mkdir, mkdtemp, rename, rm, stat } from "@lumo/file";
import { tmpdir } from "node:os";
import { z } from "zod";
import conf from "@/utils/conf";
import { prepareWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { resolveWorkspacePath } from "@/utils/workspace/files";

const execute = promisify(execFile);
const folder = "filmWorkflow/shotCards";

export const shotCardFields = {
  directory: z.string().min(1).max(4096),
  compositionId: z.string().trim().min(1).max(80),
  props: z.record(z.string(), z.unknown()).optional(),
  durationInFrames: z.number().int().min(1).max(30 * 120),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]).default(30),
  width: z.int().positive().max(7680),
  height: z.int().positive().max(4320),
};
export type ShotCardInput = z.infer<z.ZodObject<typeof shotCardFields>>;
// ACT: 处理函数已从请求体摘出 directory，这里只解析渲染参数，避免同一字段被解析两次。
const shotCardInput = z.strictObject(Object.fromEntries(Object.entries(shotCardFields).filter(([key]) => key !== "directory")) as typeof shotCardFields);

// ACT: 外部 Remotion 工程不进仓库，按配置的执行器目录当外部进程跑，产物只交回工作区。
function runnerDirectory() {
  const raw = (conf.get("settings", {}) as Record<string, unknown>).shotCardRunner;
  return typeof raw === "string" ? raw.trim() : "";
}

async function probeDurationMs(ffprobe: string, path: string, signal: AbortSignal) {
  const { stdout } = await execute(ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0",
    "-show_entries", "stream=duration:format=duration", "-of", "json", path], { signal, windowsHide: true, timeout: 20_000 });
  const parsed = JSON.parse(stdout) as { streams?: { duration?: string }[]; format?: { duration?: string } };
  const stream = parsed.streams?.[0];
  const seconds = Number(!stream?.duration || stream.duration === "N/A" ? parsed.format?.duration : stream.duration);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("无法读取镜头卡成片时长");
  return Math.round(seconds * 1000);
}

/** 用外部 Remotion 工程渲染一张镜头卡，产物落到工作区并返回可入轨的路径与时长。 */
export async function renderShotCard(workspace: string, raw: unknown, signal: AbortSignal) {
  const input = shotCardInput.parse(raw);
  const runner = runnerDirectory();
  if (!runner) throw Object.assign(new Error("未配置镜头卡执行器目录，请在设置里填写 Remotion 工程路径"), { status: 409 });
  if (!(await stat(join(runner, "package.json")).catch(() => null))?.isFile()) {
    throw Object.assign(new Error("镜头卡执行器目录无效：缺少 package.json"), { status: 409 });
  }
  const target = await resolveWorkspacePath(workspace, `${folder}/${crypto.randomUUID()}.mp4`, true);
  await mkdir((await resolveWorkspacePath(workspace, folder, true)).path, { recursive: true });
  const staging = await mkdtemp(join(tmpdir(), "lumo-shotcard-"));
  const staged = join(staging, "card.mp4");
  try {
    const args = ["remotion", "render", "src/entry.ts", input.compositionId, staged,
      `--codec=h264`, `--crf=20`,
      `--props=${JSON.stringify(input.props ?? {})}`,
      `--width=${input.width}`, `--height=${input.height}`, `--fps=${input.fps}`,
      `--frames=0-${input.durationInFrames - 1}`];
    // ACT: 外部渲染按进程跑，超时与取消合并；失败原样透出 stderr 供排查，不吞错。
    const renderSignal = AbortSignal.any([signal, AbortSignal.timeout(600_000)]);
    await execute("npx", args, { cwd: runner, signal: renderSignal, windowsHide: true, timeout: 600_000, maxBuffer: 16 * 1024 * 1024 })
      .catch((error: { stderr?: string; message?: string }) => {
        signal.throwIfAborted();
        const detail = (error.stderr ?? error.message ?? "").split("\n").filter(Boolean).slice(-3).join(" ");
        throw Object.assign(new Error(`镜头卡渲染失败：${detail.slice(0, 400)}`), { status: 502 });
      });
    const info = await stat(staged).catch(() => null);
    if (!info?.isFile() || info.size === 0) throw Object.assign(new Error("镜头卡渲染没有产出文件"), { status: 502 });
    signal.throwIfAborted();
    await rename(staged, target.path);
    const { ffprobe } = await prepareWorkspaceFfmpeg(signal);
    const durationMs = await probeDurationMs(ffprobe, target.path, signal);
    return { output: `${folder}/${target.path.split("/").pop()}`, durationMs, frames: input.durationInFrames, fps: input.fps,
      compositionId: input.compositionId, bytes: info.size };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** 供调试读取：当前配置的执行器目录是否存在可用工程。 */
export async function shotCardRunnerStatus() {
  const runner = runnerDirectory();
  if (!runner) return { configured: false, usable: false, reason: "未配置执行器目录" };
  const info = await stat(join(runner, "package.json")).catch(() => null);
  return { configured: true, usable: Boolean(info?.isFile()), directory: runner, reason: info?.isFile() ? "" : "缺少 package.json" };
}
