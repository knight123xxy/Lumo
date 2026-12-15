// task-104：风格卡片动效预览的播放名额队列。
// 约束：同时播放 ≤ 2；hover 请求优先于「进入视口自动播放」，且 hover 请求可以驱逐正在视口播放的卡；
// 视口请求不会驱逐 hover（宁可不播，也不打断用户正在看的卡片）。
export type MotionPriority = "hover" | "viewport";
export type MotionSlot = { key: string; priority: MotionPriority; seq: number };
export const MAX_CONCURRENT_MOTION = 2;

const slots: MotionSlot[] = [];
const pausers = new Map<string, () => void>();
let seq = 0;

/** 注册某个 key 的暂停回调（组件 unmount 时注销）。驱逐其它卡片时用它真正 pause。 */
export function registerMotionPauser(key: string, pause: () => void) {
  pausers.set(key, pause);
  return () => { pausers.delete(key); };
}

export function requestMotionPlayback(key: string, priority: MotionPriority): { granted: boolean; evicted?: string } {
  const existing = slots.find(slot => slot.key === key);
  if (existing) {
    // 同一张卡重复请求：提升优先级，不重复占名额。
    if (priority === "hover") existing.priority = "hover";
    return { granted: true };
  }
  if (slots.length < MAX_CONCURRENT_MOTION) {
    slots.push({ key, priority, seq: seq++ });
    return { granted: true };
  }
  // 名额已满：只在有更低优先级（viewport）可驱逐时放行。
  const victimIndex = slots.findIndex(slot => slot.priority === "viewport");
  if (victimIndex < 0) return { granted: false };
  const victim = slots[victimIndex]!;
  slots.splice(victimIndex, 1);
  pausers.get(victim.key)?.();
  slots.push({ key, priority, seq: seq++ });
  return { granted: true, evicted: victim.key };
}

export function releaseMotionPlayback(key: string) {
  const index = slots.findIndex(slot => slot.key === key);
  if (index >= 0) slots.splice(index, 1);
}

/** 仅测试/诊断用：当前占着播放名额的 key（按占用顺序）。 */
export function activeMotionKeys(): string[] {
  return slots.map(slot => slot.key);
}

export function resetMotionQueue() {
  slots.length = 0;
  pausers.clear();
  seq = 0;
}
