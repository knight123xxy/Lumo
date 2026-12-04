import { $ } from "bun";
import conf from "@/utils/conf";
import { copyFile, existsSync, mkdir } from "@lumo/file";
import { dirname, join } from "node:path";
import { cleanMotionWork, runMotion } from "@lumo/motiongit";
import { resolveWorkspacePath } from "@/utils/workspace/files";

// .motion 模板自带 python 适配器，依赖 numpy/scipy/soundfile/pyloudnorm/jsonschema。
// 首次使用时用 uv 建一次隔离环境，之后复用；已配置 LUMO_MOTION_PYTHON 时优先使用该解释器。
const runtimeDirectory = join(dirname(conf.path), "motion", "python");
const pythonDependencies = ["numpy", "scipy", "soundfile", "pyloudnorm", "jsonschema"];

function venvPython() {
  return join(runtimeDirectory, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
}

async function ensurePython() {
  const configured = process.env.LUMO_MOTION_PYTHON?.trim();
  if (configured) return configured;
  const python = venvPython();
  if (existsSync(python)) return python;
  if (!Bun.which("uv")) return undefined;
  await mkdir(runtimeDirectory, { recursive: true });
  await $`uv venv --python 3.11 ${runtimeDirectory}`.quiet();
  await $`uv pip install --python ${python} ${pythonDependencies}`.quiet();
  return existsSync(python) ? python : undefined;
}

/** 渲染 .motion 并登记成工作区素材，返回可被渲染计划直接引用的相对路径。 */
export async function renderMotionAsset(workspace: string, options: {
  pkgPath: string; params: Record<string, unknown>; name?: string;
  runtime?: { python?: string; node?: string; chrome?: string; ffmpegDir?: string; packageManager?: "npm" | "bun" };
  signal?: AbortSignal;
}) {
  const { pkgPath, params, name, runtime = {}, signal } = options;
  signal?.throwIfAborted();
  const python = runtime.python ?? await ensurePython();
  if (!python) {
    throw Object.assign(new Error("渲染 .motion 需要 python 依赖（numpy/scipy/soundfile/pyloudnorm），请安装 uv 或设置 LUMO_MOTION_PYTHON"), { status: 424 });
  }
  const relativePath = `motion/${name?.trim() || "motion"}.mp4`;
  const folder = await resolveWorkspacePath(workspace, "motion", true);
  const { path: target } = await resolveWorkspacePath(workspace, relativePath, true);
  if (existsSync(target)) throw Object.assign(new Error("同名动效样片已存在，请换一个名称"), { status: 409 });

  const result = await runMotion(pkgPath, params, {
    runtime: { ...runtime, python },
    workDir: join(folder.path, `.work-${Date.now()}`),
  });
  try {
    signal?.throwIfAborted();
    await copyFile(result.finalVideo, target);
    const { width, height, fps, frames } = result.plan as { width?: number; height?: number; fps?: number; frames?: number };
    return { path: relativePath, width, height, fps, frames, durationMs: frames && fps ? Math.round(frames * 1000 / fps) : undefined };
  } finally {
    cleanMotionWork(result.workDir);
  }
}
