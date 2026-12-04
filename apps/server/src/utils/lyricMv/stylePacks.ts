import { z } from "zod";

/**
 * StylePack：一个画风的完整声明。渲染只读这里的字段，换包即换风格，不需要改渲染代码。
 * captions 只属于旧的字幕画风（同一套故事换媒介时不需要它），因此可选。
 */
export const stylePack = z.strictObject({
  id: z.string().trim().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/),
  label: z.string().trim().min(1).max(60),
  source: z.string().trim().min(1).max(200).optional(),
  media: z.strictObject({
    coat: z.string().regex(/^#[\da-f]{6}$/i),
    scarf: z.string().regex(/^#[\da-f]{6}$/i),
    ink: z.string().regex(/^#[\da-f]{6}$/i),
    texture: z.enum(["scanline", "grain", "glow", "grid", "halftone", "none"]),
    pixelate: z.boolean(),
    caption: z.tuple([z.string().regex(/^#[\da-f]{6}(?:[\da-f]{2})?$/i), z.string().regex(/^#[\da-f]{6}$/i)]),
  }),
  captions: z.array(z.string().trim().min(1).max(60)).length(4).optional(),
});
export type StylePack = z.infer<typeof stylePack>;

// ACT: 取值逐项照搬搬出前的 storyMedia 与 styles，只改容器；亮度、纹理、文案一律不变。
const builtinPacks: StylePack[] = [
  { id: "pixel", label: "像素叙事", media: { coat: "#559f86", scarf: "#ffd764", ink: "#162135", texture: "scanline", pixelate: true, caption: ["#0d1520e6", "#fff8ea"] },
    captions: ["像素逐字点亮", "街机字幕条滑入", "像素方块拼字", "像素残影逐行展开"] },
  { id: "paper", label: "纸偶剧场", media: { coat: "#b85139", scarf: "#f9c971", ink: "#39282c", texture: "grain", pixelate: false, caption: ["#f6e7cfee", "#3a2119"] },
    captions: ["纸片从两侧合拢", "翻页揭示歌词", "剪纸幕布升起", "卡片叠放露出文字"] },
  { id: "editorial", label: "杂志排印", media: { coat: "#e7bb6d", scarf: "#ef7657", ink: "#232d38", texture: "grain", pixelate: false, caption: ["#f7f4eeea", "#15181c"] },
    captions: ["粗体关键词先出现", "文字沿版心逐行展开", "双栏文字错拍进场", "边注先浮现再落主标题"] },
  { id: "neon", label: "霓虹光轨", media: { coat: "#5853ba", scarf: "#79e7d5", ink: "#242346", texture: "glow", pixelate: false, caption: ["#070b18dd", "#d9fbff"] },
    captions: ["光线描出字形", "光束横扫揭开歌词", "轮廓字逐层叠亮", "发光文字沿纵深推进"] },
  { id: "swiss-editorial", label: "瑞士编辑", media: { coat: "#e0552f", scarf: "#f2efe8", ink: "#141821", texture: "grid", pixelate: false, caption: ["#f7f4eeea", "#141821"] } },
  { id: "risograph-print", label: "孔版印刷", media: { coat: "#e85f52", scarf: "#2f6fb2", ink: "#221f2b", texture: "halftone", pixelate: false, caption: ["#f2e8d8ee", "#2a2530"] } },
  { id: "editorial-collage", label: "杂志拼贴", media: { coat: "#c46a4a", scarf: "#e6c98a", ink: "#2b2723", texture: "grain", pixelate: false, caption: ["#efe6d6ee", "#2b2723"] } },
  { id: "one-line", label: "一笔线描", media: { coat: "#4a5a6a", scarf: "#a8bcc9", ink: "#1b232b", texture: "none", pixelate: false, caption: ["#ffffffef", "#1b232b"] } },
  { id: "comic-pop", label: "漫画分格", media: { coat: "#d24b4b", scarf: "#f4c542", ink: "#141414", texture: "halftone", pixelate: false, caption: ["#fffdf5ee", "#141414"] } },
  { id: "crayon-storybook", label: "蜡笔绘本", media: { coat: "#7d9b6a", scarf: "#f0c7a1", ink: "#4a3b34", texture: "grain", pixelate: false, caption: ["#fbf3e6ee", "#4a3b34"] } },
  { id: "cinematic-title", label: "电影片头", media: { coat: "#8a6a4f", scarf: "#d9b98f", ink: "#12100e", texture: "grain", pixelate: false, caption: ["#000000cc", "#f3e9d8"] } },
  { id: "blueprint", label: "蓝图", media: { coat: "#6fa8d6", scarf: "#cfe6f5", ink: "#0d2138", texture: "grid", pixelate: false, caption: ["#0b2138ee", "#dceaf7"] } },
];

const registry = new Map<string, StylePack>(builtinPacks.map(pack => [pack.id, pack]));

/** 注册一个画风包；内置 id 不允许被覆盖，重复注册同一内容视为幂等。 */
export function registerStylePack(input: unknown) {
  const pack = stylePack.parse(input);
  const existing = registry.get(pack.id);
  if (existing) {
    if (JSON.stringify(existing) === JSON.stringify(pack)) return existing;
    throw Object.assign(new Error(`画风 ${pack.id} 已注册，不能覆盖`), { status: 409 });
  }
  registry.set(pack.id, pack);
  return pack;
}

export function listStylePacks() {
  return [...registry.values()];
}

export function getStylePack(id: string) {
  return registry.get(id);
}

export function stylePackIds() {
  return [...registry.keys()];
}

/** 旧的字幕画风：只有带 captions 的包才有四档表现方式。 */
export function captionStyles(): Record<string, { name: string; treatments: string[] }> {
  return Object.fromEntries([...registry.values()].flatMap(pack => pack.captions
    ? [[pack.id, { name: pack.label, treatments: pack.captions }] as const] : []));
}

/** 故事渲染用的媒介表，字段名与旧 storyMedia 一致，供渲染端直接读取。 */
export function storyMediaOf() {
  return Object.fromEntries([...registry.values()].map(pack => [pack.id, { label: pack.label, ...pack.media }]));
}