import { z } from "zod";
import { readFile, stat, writeAtomic } from "@lumo/file";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import conf from "@/utils/conf";

const settingsPath = "filmWorkflow/voice.json";
const voiceChoice = z.strictObject({
  voice: z.string().trim().min(1).max(256).optional(),
  speed: z.number().finite().min(0.4).max(2.5).optional(),
});
// ACT: 四级作用域按「单句 > 角色 > 项目 > 全局」覆盖；某一级留空即继承上一级。
export const voiceSettings = z.strictObject({
  providerId: z.string().trim().min(1).max(120).optional(),
  modelId: z.string().trim().min(1).max(200).optional(),
  ...voiceChoice.shape,
  byRole: z.record(z.string().min(1).max(64), voiceChoice).optional(),
  byLine: z.record(z.string().min(1).max(64), voiceChoice).optional(),
});
export type VoiceSettings = z.infer<typeof voiceSettings>;

export const globalVoiceKey = "voicePreference";

export async function readVoiceSettings(workspace: string): Promise<VoiceSettings | undefined> {
  const { path } = await resolveWorkspacePath(workspace, settingsPath);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return undefined;
  if (info.size > 256 * 1024) throw Object.assign(new Error("配音音色设置文件无效"), { status: 422 });
  return voiceSettings.parse(JSON.parse(await readFile(path, "utf8")));
}

export async function saveVoiceSettings(workspace: string, next: VoiceSettings) {
  const { path } = await resolveWorkspacePath(workspace, settingsPath, true);
  await writeAtomic(path, JSON.stringify(voiceSettings.parse(next), null, 2));
}

export function readGlobalVoice(): VoiceSettings | undefined {
  const parsed = voiceSettings.safeParse((conf.get("settings", {}) as Record<string, unknown>)[globalVoiceKey]);
  return parsed.success ? parsed.data : undefined;
}

export function saveGlobalVoice(next: VoiceSettings) {
  const current = conf.get("settings", {}) as Record<string, unknown>;
  conf.set("settings", { ...current, [globalVoiceKey]: voiceSettings.parse(next) });
}

export type VoiceResolution = { voice: string; speed: number; source: "line" | "role" | "project" | "global" | "default" };

/** 解析单句实际音色：单句 > 角色 > 项目 > 全局 > 默认。 */
export function resolveVoice(line: { id: string; roleId?: string }, project: VoiceSettings | undefined, global: VoiceSettings | undefined): VoiceResolution {
  const candidates: [VoiceResolution["source"], VoiceSettings | undefined][] = [
    ["line", project?.byLine?.[line.id]],
    ["role", line.roleId ? project?.byRole?.[line.roleId] : undefined],
    ["project", project],
    ["global", global],
  ];
  let speed = 1;
  for (const [source, choice] of candidates) {
    if (!choice) continue;
    if (choice.voice) return { voice: choice.voice, speed: choice.speed ?? speed, source };
    if (choice.speed !== undefined) speed = choice.speed;
  }
  return { voice: "male-qn-jingying", speed, source: "default" };
}