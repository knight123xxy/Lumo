import { lstat, mkdir, rename } from "@lumo/file";
import { dirname, resolve } from "node:path";
import conf from "@/utils/conf";

// ACT(task-73)：产品决定删除 4 个 Toonflow 时代的内置技能；其中 canvas 的有效规则已压缩迁移到
// 系统提示词（apps/server/src/agent/runtime/prompt.ts「画布操作」段），技能本体不再随包分发。
// 老安装的 data/skills 里仍有旧目录 → 启动时移到 skills/retired-backup/（不直接删，可回溯）并记日志。
export const retiredSkillNames = ["canvas", "workflow", "v118workflow", "talkingheadquickedit"] as const;
const retiredSkillNameSet = new Set<string>(retiredSkillNames);
export function isRetiredSkill(name: string) {
  return retiredSkillNameSet.has(name);
}
export async function archiveRetiredSkills(): Promise<string[]> {
  const skillsDirectory = resolve(dirname(conf.path), "skills");
  const backupDirectory = resolve(skillsDirectory, "retired-backup");
  const moved: string[] = [];
  for (const name of retiredSkillNames) {
    const source = resolve(skillsDirectory, name);
    const info = await lstat(source).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    if (!info?.isDirectory()) continue;
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 }).catch(() => undefined);
    await rename(source, resolve(backupDirectory, name));
    moved.push(name);
  }
  if (moved.length) console.info(`[skills] 已归档退役技能到 skills/retired-backup/：${moved.join("、")}`);
  return moved;
}
