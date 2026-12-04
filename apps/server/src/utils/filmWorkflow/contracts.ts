import type { WorkflowDocument } from "./model";

// 319 §2、§3 的强制纪律。字段本身保持可选，避免旧工程读不回来；
// 但进入制作（出分镜、渲染镜头、出样片、整片导出）前必须补齐，缺一项就拒绝。

/** DESIGN 进制作前必须确认：静态（配色/字体/材质光线）与动态（进出场与镜头语法）都要写清。 */
export function assertDesignConfirmed(document: WorkflowDocument) {
  const style = document.style;
  if (!style) throw Object.assign(new Error("请先确认全片视觉规范（DESIGN）再进入制作"), { status: 409 });
  const missing = [
    style.colors.length ? "" : "配色",
    style.typography.trim() ? "" : "字体与字号层级",
    style.texture.trim() ? "" : "材质与光线",
    style.motion.trim() ? "" : "动态语言（进出场、镜头语法、缓动与停顿）",
    style.pendingChecks.length ? "待确认项" : "",
  ].filter(Boolean);
  if (missing.length) {
    throw Object.assign(new Error(`视觉规范还不完整：${missing.join("、")}。补齐后才能进入制作`), { status: 422 });
  }
  // 一致性锚点：所有场景必须引用已确认的这套规范，不得各镜自写散值。
  const detached = document.shots.filter(shot => shot.sceneSpec && shot.sceneSpec.styleAnchorId !== style.id);
  if (detached.length) {
    throw Object.assign(new Error(`镜头 ${detached.map(shot => shot.id).join("、")} 的视觉锚点与已确认规范不一致`), { status: 422 });
  }
}

/** 319 §3：每段要有看点，每镜要写清声音给了什么、画面新增什么。 */
export function assertShotNarrative(document: WorkflowDocument) {
  const segments = document.contentPlan?.segments ?? [];
  const missingPoints = segments.filter(segment => !segment.point?.trim()).map(segment => segment.id);
  if (missingPoints.length) {
    throw Object.assign(new Error(`分段 ${missingPoints.join("、")} 缺一句看点，补齐后才能出分镜`), { status: 422 });
  }
  const lacks: string[] = [];
  for (const shot of document.shots) {
    const gaps = [shot.soundGiven?.trim() ? "" : "声音给了什么", shot.visualAdd?.trim() ? "" : "画面新增什么"].filter(Boolean);
    if (gaps.length) lacks.push(`${shot.id}（${gaps.join("、")}）`);
  }
  if (lacks.length) {
    throw Object.assign(new Error(`镜头 ${lacks.join("、")} 未写清画面增量，补齐后才能渲染`), { status: 422 });
  }
}
