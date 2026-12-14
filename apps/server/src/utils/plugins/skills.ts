import { lstat, mkdir, readdir, rename, rm } from "@lumo/file";
import { dirname, resolve } from "node:path";
import conf from "@/utils/conf";

// ACT(task-73)：产品决定删除 4 个 Toonflow 时代的内置技能；其中 canvas 的有效规则已压缩迁移到
// 系统提示词（apps/server/src/runtime/prompt.ts「画布操作」段），技能本体不再随包分发。
// 老安装的 data/skills 里仍有旧目录 → 启动时移到 skills/retired-backup/（不直接删，可回溯）并记日志。
// ACT(task-79)：归档必须幂等——目标可能已存在（上次只剩嵌套 references 没搬完），
// rename 会 ENOTEMPTY 并每次启动刷错误；改为「目标不存在→rename；目标存在→逐项合并后删空源目录」，
// 任何异常只 warn 一次，不打断启动。`lyricmv`（歌词 MV 旧目录）一并纳入。
export const retiredSkillNames = ["canvas", "workflow", "v118workflow", "talkingheadquickedit", "lyricmv"] as const;
const retiredSkillNameSet = new Set<string>(retiredSkillNames);
export function isRetiredSkill(name: string) {
  return retiredSkillNameSet.has(name);
}

const warnedKeys = new Set<string>();
function warnOnce(key: string, message: string, error?: unknown) {
  if (warnedKeys.has(key)) return;
  warnedKeys.add(key);
  if (error === undefined) { console.warn(message); return; }
  const detail = error instanceof Error ? `${(error as NodeJS.ErrnoException).code ?? ""} ${error.message}`.trim() : String(error);
  console.warn(message, detail);
}

async function exists(path: string) {
  return await lstat(path).then(() => true).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
}

/** 把 source 合并进 target：同名条目跳过（保留已归档的旧版本），其余逐项移动，最后删空源目录。 */
async function mergeInto(source: string, target: string, label: string, skipped: { count: number }): Promise<boolean> {
  let moved = false;
  const entries = await readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const from = resolve(source, entry.name);
    const to = resolve(target, entry.name);
    if (await exists(to)) {
      // 已有同名归档：递归合并目录，文件同名则跳过（不覆盖旧归档）。
      if (entry.isDirectory()) {
        if (await mergeInto(from, to, `${label}/${entry.name}`, skipped)) moved = true;
        continue;
      }
      // ACT(task-81)：不再逐文件打日志（生产每次启动刷 36 行）；计数后统一汇总一行。
      skipped.count += 1;
      continue;
    }
    await rename(from, to);
    moved = true;
  }
  // 目标已持有全部内容（移入的 + 已归档的同名副本），源目录可以安全移除，避免下次启动反复扫到。
  await rm(source, { recursive: true, force: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  return moved;
}

export async function archiveRetiredSkills(): Promise<string[]> {
  const skillsDirectory = resolve(dirname(conf.path), "skills");
  const backupDirectory = resolve(skillsDirectory, "retired-backup");
  const moved: string[] = [];
  for (const name of retiredSkillNames) {
    const source = resolve(skillsDirectory, name);
    const target = resolve(backupDirectory, name);
    try {
      const info = await lstat(source).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? null : Promise.reject(error)));
      if (!info?.isDirectory()) continue;
      const targetInfo = await lstat(target).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? null : Promise.reject(error)));
      await mkdir(backupDirectory, { recursive: true, mode: 0o700 }).catch(() => undefined);
      if (!targetInfo) {
        await rename(source, target);
        moved.push(name);
        continue;
      }
      // 目标已存在：幂等合并（不再 rename，避免 ENOTEMPTY）。
      const skipped = { count: 0 };
      if (await mergeInto(source, target, name, skipped)) moved.push(name);
      if (skipped.count) console.debug(`[skills] ${name} 归档时跳过 ${skipped.count} 个同名文件（目标已存在，保留旧归档）`);
    } catch (error) {
      // ACT(task-79)：任何归档失败都不打断启动；同路径只告警一次。
      warnOnce(`archive:${name}`, `[skills] 退役技能归档失败（已跳过，不影响启动）：${name}`, error);
    }
  }
  if (moved.length) console.info(`[skills] 已归档退役技能到 skills/retired-backup/：${moved.join("、")}`);
  return moved;
}

/** 清理兼容入口（旧代码可能引用）：返回是否还有残留，用于启动日志判断。 */
export async function hasRetiredSkillLeftovers(): Promise<boolean> {
  const skillsDirectory = resolve(dirname(conf.path), "skills");
  for (const name of retiredSkillNames) {
    if (await exists(resolve(skillsDirectory, name)).catch(() => false)) return true;
  }
  return false;
}
