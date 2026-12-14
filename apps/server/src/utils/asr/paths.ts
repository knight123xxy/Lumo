import { existsSync } from "node:fs";
import { resolve } from "node:path";

// ACT(task-90)：whisper-cli 可执行文件的位置。
// 优先级：env 覆盖 → 打包/源码内置目录（setAsrRoot 由 index.ts 注入）。
let root: string | undefined;
export function setAsrRoot(value: string | undefined) {
  root = value;
}
export function asrRoot(): string | undefined {
  return root;
}
export function bundledWhisperCli(): string | undefined {
  const configured = process.env.LUMO_WHISPER_CLI?.trim();
  if (configured) return configured;
  if (!root) return undefined;
  const candidates = [resolve(root, "whisper-cli"), resolve(root, "asr/whisper-cli"), resolve(root, "tools/asr/whisper-cli")];
  return candidates.find(path => existsSync(path));
}
