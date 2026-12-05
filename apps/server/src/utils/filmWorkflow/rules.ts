import { z } from "zod";
import type { WorkflowDocument } from "./model";
import type { WorkflowReview } from "./review";

// 322 §一：一条规则必须同时写清「该怎么做」和「怎么证明做到了」。
// 只有生成规则、没有检查规则的条目不允许进入验收。
export const ruleShape = z.strictObject({
  id: z.string().trim().min(1).max(80).regex(/^[a-z][\w.-]*$/, "规则 ID 用点分小写"),
  layer: z.enum(["L0", "type", "platform"]),
  scope: z.string().trim().min(1).max(80),
  statement: z.string().trim().min(1).max(500),
  check: z.strictObject({
    kind: z.enum(["auto", "human"]),
    metric: z.string().trim().min(1).max(120),
    threshold: z.string().trim().min(1).max(200),
    method: z.string().trim().min(1).max(300),
  }),
  // 324/325：level 决定失败后果与是否进创作上下文；block 必须有失败案例。
  level: z.enum(["block", "advice", "diagnose"]),
  failureCase: z.string().trim().min(1).max(300).optional(),
  why: z.string().trim().min(1).max(500),
}).superRefine((rule, context) => {
  if (rule.level === "block" && !rule.failureCase) {
    context.addIssue({ code: "custom", path: ["failureCase"], message: "block 级规则必须写明失败案例" });
  }
});
export type Rule = z.infer<typeof ruleShape>;

/** 同一 ID 重复或缺少检查项的规则表视为无效，直接拒绝。 */
export function validateRules(rules: Rule[]) {
  const seen = new Set<string>();
  for (const rule of rules) {
    if (seen.has(rule.id)) throw Object.assign(new Error(`规则 ${rule.id} 重复`), { status: 500 });
    seen.add(rule.id);
    if (!rule.check.metric || !rule.check.threshold || !rule.check.method) {
      throw Object.assign(new Error(`规则 ${rule.id} 缺少可执行的检查方法，不允许进入验收`), { status: 500 });
    }
    // 325 元规则：block 必须有失败案例，否则说不清它到底防什么。
    if (rule.level === "block" && !rule.failureCase) {
      throw Object.assign(new Error(`block 规则 ${rule.id} 缺少失败案例`), { status: 500 });
    }
  }
  return rules;
}

// L0 通用层：所有题材共用，不可关（322 §二）。
const commonRules_: Rule[] = [
  // 325 §二：L0 共 14 条，其中画面硬门禁 5 条、纪律硬门禁 2 条（纪律不占预算），其余为建议。
  { id: "tech.decode", layer: "L0", scope: "*", statement: "输出标准 MP4（H.264/AAC），全片解码无错", level: "block",
    failureCase: "文件损坏或编码中断：播放到中途直接黑屏/卡死。",
    check: { kind: "auto", metric: "全片解码", threshold: "解码无错误", method: "ffmpeg -v error -i <file> -f null -" },
    why: "文件放不出来，其它检查都没有意义。" },
  { id: "tech.spec", layer: "L0", scope: "*", statement: "画幅、帧率、时长符合项目设定", level: "advice",
    check: { kind: "auto", metric: "容器与流参数", threshold: "与 plan 一致", method: "ffprobe 比对 width/height/avg_frame_rate/duration" },
    why: "属工程正确性，出错通常在导出前已暴露。" },
  { id: "audio.loudness", layer: "L0", scope: "*", statement: "成片响度 −14~−16 LUFS，真峰值 ≤ −1.5 dBFS", level: "block",
    failureCase: "平台二次压缩后爆音，或观众开到最大仍听不清。",
    check: { kind: "auto", metric: "响度与真峰值", threshold: "−16 ≤ I ≤ −14 LUFS 且 Peak ≤ −1.5 dBFS", method: "ffmpeg ebur128=peak=true" },
    why: "响度和峰值决定手机外放能不能听清。" },
  { id: "frame.first-not-black", layer: "L0", scope: "*", statement: "首帧不能是黑帧", level: "block",
    failureCase: "自动播放场景下首帧全黑，观众以为没加载出来直接划走。",
    check: { kind: "auto", metric: "首帧平均亮度", threshold: "> 20 / 255", method: "抽首帧算均值" },
    why: "首帧黑屏等于浪费前三秒。" },
  { id: "light.consistency", layer: "L0", scope: "*", statement: "同段内相邻镜头亮度差不超过 20%", level: "advice",
    check: { kind: "auto", metric: "相邻镜头亮度差", threshold: "≤ 20%", method: "每镜抽帧测均值后算相邻差" },
    why: "亮度跳变会显得拼接感重。" },
  { id: "color.warmth", layer: "L0", scope: "*", statement: "同段内色温方向一致", level: "advice",
    check: { kind: "auto", metric: "色温方向", threshold: "同段同向", method: "同批抽帧估计色温" },
    why: "冷暖来回切会破坏连续感。" },
  { id: "rhythm.no-three-equal", layer: "L0", scope: "*", statement: "不得连续 3 个镜头等长（题材档另有规定除外）", level: "advice",
    check: { kind: "auto", metric: "镜头时长序列", threshold: "最长连续等长 < 3", method: "读工程镜头时间区间" },
    why: "三个等长镜头会让节奏发死；MV 允许，故不设硬门禁。" },
  { id: "rhythm.same-scale", layer: "L0", scope: "*", statement: "不得连续 3 个镜头用同一景别（已登记 same-scale 豁免除外）", level: "advice",
    check: { kind: "auto", metric: "连续同景别镜头数", threshold: "最长连续 < 3 或已登记豁免", method: "读分镜景别 + 豁免登记" },
    why: "一直用同一景别，观众会觉得画面没变化。" },
  { id: "cut.one-frame", layer: "L0", scope: "*", statement: "一帧换场只允许出现在章节界且已登记", level: "block",
    failureCase: "章内出现一帧闪切，被读成素材错位或卡顿。",
    check: { kind: "auto", metric: "一帧换场位置", threshold: "0 处未登记", method: "逐帧帧差 + 登记表对照" },
    why: "312 实测：章内硬切会被读成 PPT。" },
  { id: "still.registered", layer: "L0", scope: "*", statement: "静默与读字必须登记，未登记按超标计", level: "advice",
    check: { kind: "auto", metric: "静止区间", threshold: "未登记静止 = 0", method: "构图逐帧比对 + 登记窗口对照" },
    why: "未登记不判失败，只记一次提示。" },
  { id: "text.legible", layer: "L0", scope: "*", statement: "屏显文字在安全区、对比度达标、不遮挡主体", level: "block",
    failureCase: "手机端屏显字压在主体上或对比度不足，关键信息等于没写。",
    check: { kind: "auto", metric: "文字版面与对比度", threshold: "安全区内且对比度达标", method: "抽帧 + 版面检查" },
    why: "看不清的字等于没写。" },
  { id: "review.one-pass", layer: "L0", scope: "*", statement: "交付前必须有人 1 倍速完整看一遍", level: "block",
    failureCase: "没人完整看过就交付，成片问题上线后才被发现。",
    check: { kind: "human", metric: "完整观看记录", threshold: "有记录", method: "审核记录确认" },
    why: "抽帧和渲染成功都不能代替实际观看。" },
  { id: "review.unverified", layer: "L0", scope: "*", statement: "没亲眼看过的项必须标「未验证」", level: "block",
    failureCase: "把没验过的项写成「通过」，交付即失信。",
    check: { kind: "human", metric: "交付分三段", threshold: "已验／未验／需人看三段齐全", method: "检查交付说明结构" },
    why: "把没验过的说成通过，是最伤的失信。" },
  { id: "content.promise-kept", layer: "L0", scope: "*", statement: "标题与开头的承诺必须在片内兑现", level: "advice",
    check: { kind: "human", metric: "承诺兑现段落", threshold: "能指出具体段落", method: "人工核对标题与成片" },
    why: "开头勾住人、后面不兑现，会掉完播。" },
];
export const commonRules = validateRules(commonRules_);

export type RuleStatus = "pass" | "fail" | "warn" | "unverified";

/** 调用方能提供的实测数据；缺哪项就诚实地把该规则标为未验证。 */
export type RuleMetrics = {
  decoded?: boolean;
  spec?: { width: number; height: number; fps: number; durationMs: number };
  loudnessLufs?: number;
  truePeakDbfs?: number;
  firstFrameLuma?: number;
  shotLuma?: number[];
  oneFrameCuts?: { atFrame: number; registered: boolean }[];
  unregisteredStillMs?: number;
  textLegible?: boolean;
};

export type RuleResult = {
  id: string; layer: Rule["layer"]; level: Rule["level"];
  status: RuleStatus; measured: string; evidence: string;
};

function result(rule: Rule, status: RuleStatus, measured: string, evidence: string): RuleResult {
  return { id: rule.id, layer: rule.layer, level: rule.level, status, measured, evidence };
}

const unverified = (rule: Rule, reason: string) => result(rule, "unverified", "未测量", `未能验证：${reason}`);

/** 连续等长镜头：返回最长连续段长度。 */
function longestEqualRun(shots: { startMs: number; endMs: number }[]) {
  let best = 1;
  let run = 1;
  for (let index = 1; index < shots.length; index++) {
    run = shots[index].endMs - shots[index].startMs === shots[index - 1].endMs - shots[index - 1].startMs ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return shots.length ? best : 0;
}

/**
 * 逐条评估 L0 规则。规则表本身是唯一事实来源，这里只负责把可测的量填进去；
 * 测不到的一律标 unverified，不猜。
 */
export function evaluateCommonRules(input: {
  document: Pick<WorkflowDocument, "plan" | "shots" | "exemptions">;
  review?: WorkflowReview;
  metrics?: RuleMetrics;
}): RuleResult[] {
  const { document, metrics = {} } = input;
  const exemptions = document.exemptions ?? [];
  return commonRules.map(rule => {
    switch (rule.id) {
      case "tech.decode":
        return metrics.decoded === undefined ? unverified(rule, "未提供解码结果") : result(rule, metrics.decoded ? "pass" : "fail", metrics.decoded ? "解码通过" : "解码失败", "ffmpeg 全片解码");
      case "tech.spec": {
        if (!metrics.spec) return unverified(rule, "未提供 ffprobe 参数");
        const { width, height, fps, durationMs } = metrics.spec;
        const plan = document.plan;
        if (!plan) return unverified(rule, "工程尚未确认题目与时长");
        const expected = plan.ratio === "9:16" ? [1080, 1920] : [1920, 1080];
        const ok = width === expected[0] && height === expected[1] && fps === 30 && Math.abs(durationMs - plan.durationMs) <= 100;
        return result(rule, ok ? "pass" : "fail", `${width}×${height} @${fps}fps ${Math.round(durationMs / 1000)}s`, ok ? "与项目设定一致" : `与设定不一致：期望 ${expected[0]}×${expected[1]} @30fps ${plan.durationMs / 1000}s`);
      }
      case "audio.loudness": {
        const lufs = metrics.loudnessLufs;
        if (lufs === undefined) return unverified(rule, "未提供响度测量");
        const ok = lufs >= -16 && lufs <= -14;
        return result(rule, ok ? "pass" : "warn", `${lufs.toFixed(1)} LUFS`, ok ? "在 −16~−14 区间" : "超出 −16~−14 区间");
      }
      case "audio.peak": {
        const peak = metrics.truePeakDbfs;
        if (peak === undefined) return unverified(rule, "未提供真峰值测量");
        const ok = peak <= -1.5;
        return result(rule, ok ? "pass" : "warn", `${peak.toFixed(1)} dBFS`, ok ? "未超 −1.5 dBFS" : "超过 −1.5 dBFS，有削波风险");
      }
      case "frame.first-not-black": {
        const luma = metrics.firstFrameLuma;
        if (luma === undefined) return unverified(rule, "未提供首帧亮度");
        const ok = luma > 20;
        return result(rule, ok ? "pass" : "fail", `首帧亮度 ${luma.toFixed(0)}`, ok ? "非黑帧" : "首帧接近全黑");
      }
      case "light.consistency": {
        const luma = metrics.shotLuma;
        if (!luma || luma.length < 2) return unverified(rule, "未提供逐镜亮度");
        let worst = 0;
        for (let index = 1; index < luma.length; index++) {
          const base = Math.max(1, Math.min(luma[index - 1], luma[index]));
          worst = Math.max(worst, Math.abs(luma[index] - luma[index - 1]) / base);
        }
        const ok = worst <= 0.2;
        return result(rule, ok ? "pass" : "warn", `最大相邻差 ${(worst * 100).toFixed(1)}%`, ok ? "在 20% 内" : "超过 20%，亮度有跳变");
      }
      case "rhythm.no-three-equal": {
        if (!document.shots.length) return unverified(rule, "工程还没有镜头");
        const run = longestEqualRun(document.shots);
        const ok = run < 3;
        return result(rule, ok ? "pass" : "warn", `最长连续等长 ${run} 镜`, ok ? "没有连续 3 个等长镜头" : "连续 3 个及以上镜头时长相同");
      }
      case "rhythm.same-scale": {
        if (!document.shots.some(shot => shot.shotSize)) return unverified(rule, "分镜还没有景别字段");
        const runs = sameScaleRuns(document.shots);
        const offending = runs.filter(run => run.length >= 3 && !covered(exemptions, "same-scale", run.fromMs, run.toMs));
        if (!offending.length) {
          const exempted = runs.filter(run => run.length >= 3).length;
          return result(rule, "pass", exempted ? `${exempted} 段同景别已登记豁免` : "没有连续 3 个同景别镜头", "景别节奏正常");
        }
        return result(rule, "warn", `${offending.length} 段连续同景别未登记`,
          offending.map(run => `${run.fromMs}–${run.toMs}ms 共 ${run.length} 镜`).join("；"));
      }
      case "cut.one-frame": {
        const cuts = metrics.oneFrameCuts;
        if (!cuts) return unverified(rule, "未提供一帧换场检测结果");
        const bad = cuts.filter(cut => !cut.registered);
        return bad.length
          ? result(rule, "fail", `${bad.length} 处未登记`, `未登记位置：第 ${bad.map(cut => cut.atFrame).join("、")} 帧`)
          : result(rule, "pass", "0 处未登记", "一帧换场都在已登记章节界");
      }
      case "still.registered": {
        const still = metrics.unregisteredStillMs;
        if (still === undefined) return unverified(rule, "未提供静止区间统计");
        return still > 0
          ? result(rule, "warn", `未登记静止 ${(still / 1000).toFixed(1)}s`, "存在未登记的静止段落")
          : result(rule, "pass", "0s 未登记", "静止段落都已登记");
      }
      case "text.legible":
        return metrics.textLegible === undefined
          ? unverified(rule, "未提供屏显文字检查结果")
          : result(rule, metrics.textLegible ? "pass" : "warn", metrics.textLegible ? "版面检查通过" : "存在不可读文字", "抽帧版面检查");
      default:
        // 人判项没有机器测量值，始终留给人工确认。
        return result(rule, "unverified", "需人工确认", `人判项：${rule.check.method}`);
    }
  });
}

export type ExemptionKind = "reading" | "breath" | "emotion" | "same-scale";

/** 322 §四：豁免是登记簿不是免检通道。四类各有上限，全片合计不超过 15%。 */
export function evaluateExemptions(
  exemptions: { id: string; kind: ExemptionKind; fromMs: number; toMs: number; text?: string; reason?: string }[],
  durationMs: number,
) {
  const violations: string[] = [];
  let totalMs = 0;
  for (const item of exemptions) {
    const span = Math.max(0, item.toMs - item.fromMs);
    totalMs += span;
    if (item.kind === "reading") {
      // 按每秒约 5 字估上限，没有登记字数就无法核对。
      if (!item.text?.trim()) violations.push(`${item.id}：读字窗口必须登记文字，否则无法核对时长`);
      else if (span / 1000 > item.text.trim().length / 5 + 0.5) violations.push(`${item.id}：读字窗口比字数允许的时间长`);
    }
    if (item.kind === "breath" && span > 1000) violations.push(`${item.id}：呼吸点单次不得超过 1 秒`);
    if ((item.kind === "emotion" || item.kind === "same-scale") && !item.reason?.trim()) {
      violations.push(`${item.id}：${item.kind === "emotion" ? "情绪留白" : "同景别连续"}必须写理由`);
    }
  }
  const ratio = durationMs > 0 ? totalMs / durationMs : 0;
  if (ratio > 0.15) violations.push(`豁免合计 ${(ratio * 100).toFixed(1)}% 超过全片 15% 上限`);
  return { totalMs, ratio, violations };
}

/** 某时间点是否落在指定类型的豁免区间内。 */
function covered(exemptions: { kind: ExemptionKind; fromMs: number; toMs: number }[], kind: ExemptionKind, fromMs: number, toMs: number) {
  return exemptions.some(item => item.kind === kind && item.fromMs <= fromMs && item.toMs >= toMs);
}

/** 最长连续同景别段，返回「起止时间 + 长度」，供豁免核对。 */
function sameScaleRuns(shots: { startMs: number; endMs: number; shotSize?: string }[]) {
  const runs: { fromMs: number; toMs: number; length: number; size?: string }[] = [];
  let start = 0;
  for (let index = 1; index <= shots.length; index++) {
    const same = index < shots.length && shots[index].shotSize && shots[index].shotSize === shots[start].shotSize;
    if (same) continue;
    if (shots[start].shotSize) runs.push({ fromMs: shots[start].startMs, toMs: shots[index - 1].endMs, length: index - start, size: shots[start].shotSize });
    start = index;
  }
  return runs;
}

/** 有 block 级失败时不允许放行。 */
export function ruleGate(results: RuleResult[]) {
  const blocking = results.filter(item => item.status === "fail" && item.level === "block");
  return { passed: blocking.length === 0, blocking };
}

/** 用 ffmpeg/ffprobe 实测 L0 里可机器量的项；量不到的直接留空，由评估层标未验证。 */
export async function measureCommonMetrics(options: {
  ffmpeg: string; ffprobe: string; file: string; shots: { startMs: number; endMs: number }[]; signal: AbortSignal;
}): Promise<RuleMetrics> {
  const { ffmpeg, ffprobe, file, shots, signal } = options;
  const metrics: RuleMetrics = {};
  const run = async (command: string, args: string[]) => {
    signal.throwIfAborted();
    const child = Bun.spawn([command, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    return { stdout, stderr, code };
  };

  // 全片解码：任何解码错误都会进 stderr。
  const decode = await run(ffmpeg, ["-v", "error", "-nostdin", "-i", file, "-f", "null", "-"]).catch(() => undefined);
  if (decode) metrics.decoded = decode.code === 0 && decode.stderr.trim() === "";

  // 容器参数
  const probe = await run(ffprobe, ["-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,avg_frame_rate:format=duration", "-of", "json", file]).catch(() => undefined);
  if (probe && probe.code === 0) {
    try {
      const parsed = JSON.parse(probe.stdout) as { streams?: { width?: number; height?: number; avg_frame_rate?: string }[]; format?: { duration?: string } };
      const stream = parsed.streams?.[0];
      const [numerator, denominator = "1"] = String(stream?.avg_frame_rate ?? "").split("/");
      const fps = Number(numerator) / Number(denominator);
      const durationMs = Math.round(Number(parsed.format?.duration ?? 0) * 1000);
      if (stream?.width && stream.height && Number.isFinite(fps) && durationMs > 0) {
        metrics.spec = { width: stream.width, height: stream.height, fps: Math.round(fps * 100) / 100, durationMs };
      }
    } catch { /* 参数读不出来就留空，由评估层标注 */ }
  }

  // 响度与真峰值：ebur128 的 summary 里有 I 与 Peak。
  const loud = await run(ffmpeg, ["-v", "info", "-nostdin", "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"]).catch(() => undefined);
  if (loud) {
    const summary = loud.stderr.slice(loud.stderr.lastIndexOf("Summary:"));
    const lufs = /I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(summary);
    const peak = /Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/.exec(summary);
    if (lufs) metrics.loudnessLufs = Number(lufs[1]);
    if (peak) metrics.truePeakDbfs = Number(peak[1]);
  }

  // 首帧与逐镜亮度：抽帧后用 signalstats 取 YAVG。
  const lumaAt = async (seconds: number) => {
    const probeLuma = await run(ffmpeg, ["-v", "info", "-nostdin", "-ss", seconds.toFixed(3), "-i", file,
      "-frames:v", "1", "-vf", "signalstats,metadata=print", "-f", "null", "-"]).catch(() => undefined);
    const match = probeLuma && /YAVG=([\d.]+)/.exec(probeLuma.stderr);
    return match ? Number(match[1]) : undefined;
  };
  const first = await lumaAt(0);
  if (first !== undefined) metrics.firstFrameLuma = first;
  if (shots.length) {
    const values: number[] = [];
    for (const shot of shots) {
      const value = await lumaAt((shot.startMs + shot.endMs) / 2000);
      if (value === undefined) { values.length = 0; break; }
      values.push(value);
    }
    if (values.length === shots.length) metrics.shotLuma = values;
  }
  return metrics;
}



/** 324：创作期只加载正向目标与少量硬约束；诊断项不进创作上下文。 */
export function rulesForCreation(hardLimit = 3) {
  const hard = commonRules.filter(rule => rule.level === "block").slice(0, hardLimit);
  const advice = commonRules.filter(rule => rule.level === "advice");
  const targets = commonRules.filter(rule => rule.level !== "diagnose").map(rule => rule.statement);
  return { hard, advice, targets };
}

/** 审片期加载全部规则，诊断项只在这里出现。 */
export function rulesForReview() {
  return commonRules;
}

/** 325 §十一①：硬预算只算「L0 画面 block + 档内 block」，纪律 block 不计入。 */
export function assertHardBudget(l0: Rule[], profileBlocks: number, limit = 8) {
  const pictureBlocks = l0.filter(rule => rule.level === "block" && !rule.id.startsWith("review.")).length;
  const total = pictureBlocks + profileBlocks;
  if (total > limit) {
    throw Object.assign(new Error(`硬门禁超预算：L0 画面 ${pictureBlocks} 条 + 档内 ${profileBlocks} 条 = ${total}，上限 ${limit}`), { status: 500 });
  }
  return { pictureBlocks, profileBlocks, total };
}

/** 325 §十一②：同一条规则可能同时来自 L0 与审片报告，按 id 去重只报一条。 */
export function mergeRuleResults(...groups: RuleResult[][]) {
  const byId = new Map<string, RuleResult>();
  for (const group of groups) {
    for (const item of group) {
      const existing = byId.get(item.id);
      // 同一 id 保留更严重的一条，避免被后到的通过结论覆盖。
      if (!existing || (existing.level !== "block" && item.level === "block")) byId.set(item.id, item);
    }
  }
  return [...byId.values()];
}
