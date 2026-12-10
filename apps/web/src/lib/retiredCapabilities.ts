/**
 * 336 §四：歌词 MV、知识讲解、产品宣传片三个专项整份退役（不带开关）。
 * 入口层统一在这里关掉；对应的节点包、服务端路由与流水线在同一批次里由 dev2/dev1 删除，
 * 避免出现「入口还在、后端已删」或反过来的半删除状态。
 */
export const retiredCaseIds = ["lyricMv", "productPromo", "explainer"] as const;

export function isRetiredCase(id: unknown): boolean {
  return typeof id === "string" && (retiredCaseIds as readonly string[]).includes(id);
}

/** 首页与工作区里这些专项的启动参数一并不再受理。 */
export const retiredLaunchParams = ["productPromo", "lyricMv", "explainer"] as const;
