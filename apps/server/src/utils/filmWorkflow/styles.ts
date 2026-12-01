import type { StyleSheet } from "./model";

// 内置风格参考。每项都说明配色、质感、动效与代表画面，供用户在选择前查看。
// 颜色与质感描述为本项目自定，画面用可运行的代码配方生成，不引用外部素材。
export type StylePreset = {
  id: string;
  name: string;
  colors: { role: string; value: string }[];
  typography: string;
  texture: string;
  motion: string;
  preview: { eyebrow: string; title: string; caption: string };
};

export const stylePresets: StylePreset[] = [
  {
    id: "paper-cut",
    name: "剪纸科普",
    colors: [
      { role: "纸底", value: "#f0dfbd" },
      { role: "纸墨", value: "#251f34" },
      { role: "闪电", value: "#ffd580" },
      { role: "强调", value: "#b9584d" },
    ],
    typography: "中文黑体大字标题，正文小一号，标题左对齐，留出窗口边距。",
    texture: "纸张颗粒与硬边投影，剪影层叠，无渐变。",
    motion: "元素分层滑入与短促弹入，关键数值用镜头推近，转场以纸片擦过。",
    preview: { eyebrow: "雨夜小实验", title: "闪电离你有多远？", caption: "窗边的秒表，等的是哪一声？" },
  },
  {
    id: "dark-gold",
    name: "暗金数据",
    colors: [
      { role: "底色", value: "#0e0f14" },
      { role: "文字", value: "#f3ede2" },
      { role: "数据", value: "#e8b24a" },
      { role: "辅助", value: "#6d7683" },
    ],
    typography: "衬线标题配合等宽数字，数据始终用等宽对齐，说明文字小号灰白。",
    texture: "深色背景上细密网格与柔和辉光，图表线条带一点发光。",
    motion: "数值滚动计数，线条按数据点依次点亮，结论卡从底部升起。",
    preview: { eyebrow: "一次换算", title: "数秒，再除以三", caption: "闪电到雷声的秒数 ÷ 3 ≈ 公里数" },
  },
  {
    id: "blueprint",
    name: "蓝图纸工程",
    colors: [
      { role: "图纸", value: "#12335c" },
      { role: "线稿", value: "#dbe9f5" },
      { role: "标注", value: "#7fd0e0" },
      { role: "重点", value: "#ffb04a" },
    ],
    typography: "工程标注风格，细体无衬线，标注带引线，标题压在图框外沿。",
    texture: "蓝图底纹与白色细网格，线条带手绘感的轻微抖动。",
    motion: "线条按路径描出，标注随后弹出，整体可像施工图逐步展开。",
    preview: { eyebrow: "剖面示意", title: "声波在城里多走了多远", caption: "从雷云到窗边，声波一路向外" },
  },
  {
    id: "editorial",
    name: "杂志排印",
    colors: [
      { role: "纸面", value: "#fbf8f1" },
      { role: "正文", value: "#141311" },
      { role: "强调", value: "#c8452f" },
      { role: "灰字", value: "#8b8579" },
    ],
    typography: "大号无衬线标题配小号衬线正文，栏宽收窄，数字单独提行。",
    texture: "纯色纸面，细线分隔，无阴影。",
    motion: "文字按行错拍进场，关键词先出现，版面随讲解逐步补充。",
    preview: { eyebrow: "解释", title: "为什么先见到闪电", caption: "光比声音快得多，先到的是光" },
  },
];

export function styleToSheet(preset: StylePreset): StyleSheet {
  return {
    id: preset.id,
    name: preset.name,
    colors: preset.colors,
    typography: preset.typography,
    texture: preset.texture,
    motion: preset.motion,
    pendingChecks: [],
  };
}