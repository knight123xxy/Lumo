import { dirname, relative, resolve, sep } from "node:path";
import { access, constants, readdir, stat } from "@lumo/file";
import conf from "@/utils/conf";

export type WorkspaceProjectSummary = {
  name: string;
  /** 相对工作区根目录的路径（只读展示用，不含绝对路径，避免泄露本机目录结构） */
  path: string;
  /** ISO 时间（最近修改） */
  modifiedAt: string;
  /** 是否已有时间线（timeline.json 存在 = 做过剪辑/成片） */
  hasTimeline: boolean;
};

/**
 * 列出本机工作区里的项目（data/workspaces/*）。
 * ACT: Agent 的 listProjects 工具与后续只读工具共用这一份扫描逻辑；只 stat 一级目录，
 * 不递归读内容，保证在几十个项目时也能快速返回。
 */
export async function listWorkspaceProjects(limit = 10): Promise<WorkspaceProjectSummary[]> {
  const root = resolve(dirname(conf.path), "workspaces");
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const projects: WorkspaceProjectSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const directory = resolve(root, entry.name);
    const info = await stat(directory).catch(() => undefined);
    if (!info?.isDirectory()) continue;
    const hasTimeline = await access(resolve(directory, "timeline.json"), constants.F_OK).then(() => true).catch(() => false);
    projects.push({
      name: entry.name,
      path: relative(root, directory).split(sep).join("/"),
      modifiedAt: info.mtime.toISOString(),
      hasTimeline,
    });
  }
  return projects
    .sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt))
    .slice(0, Math.max(1, Math.min(50, Math.trunc(limit) || 10)));
}
