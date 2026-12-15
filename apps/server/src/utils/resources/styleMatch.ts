// ACT(task-91 H③)：风格名解析——精确 slug → 中/英名 → 别名 → 近似建议。
// 用户说英文名/口语名（swiss-editorial、装饰艺术、蓝图）很常见，不能只认 slug。

export type StyleMatchEntry = { slug: string; name: string; cn: string; category: string; needsImage?: boolean };
export type StyleSuggestion = { slug: string; name: string; group: string; score: number };
export type StyleMatchResult = {
  style?: StyleMatchEntry;
  resolvedFrom?: "slug" | "name" | "alias" | "fuzzy";
  suggestions: StyleSuggestion[];
};

/** 常见叫法 → 真实 slug（只放稳定、无歧义的口语/英文别名）。 */
const STYLE_ALIASES: Record<string, string> = {
  "swiss-editorial": "swiss-motion", "swiss editorial": "swiss-motion", editorial: "swiss-motion",
  "瑞士编辑": "swiss-motion", "瑞士编辑排版": "swiss-motion", "瑞士排版": "swiss-motion", "瑞士动态排版": "swiss-motion",
  artdeco: "art-deco", "art deco": "art-deco", "装饰艺术": "art-deco", "装饰风": "art-deco", "装饰艺术风格": "art-deco",
  "blue print": "blueprint", "蓝图": "blueprint", "线稿": "blueprint", "线稿图解": "blueprint", "工程图": "blueprint",
  news: "newsreel", "新闻": "newsreel", "新闻片": "newsreel", "快讯": "newsreel",
  bauhaus: "bauhaus-shapes", "包豪斯": "bauhaus-shapes",
  flat: "flat-space-explainer", "扁平": "flat-space-explainer", "扁平讲解": "flat-space-explainer",
  pictogram: "pictogram-motion", "图标": "pictogram-motion",
  silhouette: "silhouette-rhythm", "剪影": "silhouette-rhythm",
  spy: "spy-titles", "007": "spy-titles", "特工片头": "spy-titles",
  "text flash": "text-flash-cuts", "文字快切": "text-flash-cuts",
  brick: "brick-toy", "积木": "brick-toy", "乐高": "brick-toy",
  lowpoly: "lowpoly-island", "low poly": "lowpoly-island", "低多边形": "lowpoly-island",
  ink: "ink-wash", "水墨": "ink-wash", "国画": "ink-wash",
  papercut: "papercut-red", "剪纸": "papercut-red",
  chalkboard: "chalkboard", "黑板": "chalkboard",
  whiteboard: "whiteboard", "白板": "whiteboard",
  neon: "neon-tubes", "霓虹": "neon-tubes",
  watercolor: "watercolor", "水彩": "watercolor",
  comic: "comic-history", "漫画": "comic-history",
  manga: "manga-panels", "日漫": "manga-panels",
  ukiyoe: "ukiyoe", "浮世绘": "ukiyoe",
  "stained glass": "stained-glass", "彩窗": "stained-glass", "玻璃彩绘": "stained-glass",
  engraving: "engraving", "版画": "engraving",
};

function normalize(value: string) {
  return value.toLowerCase().replace(/[\s_\-·'"“”‘’。，、]/g, "");
}

function bigrams(value: string) {
  const pairs = new Set<string>();
  for (let i = 0; i < value.length - 1; i += 1) pairs.add(value.slice(i, i + 2));
  return pairs;
}

/** Sørensen–Dice 相似度（0–1），对短名/中英混合比较稳。 */
export function similarity(left: string, right: string) {
  const a = normalize(left), b = normalize(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const pa = bigrams(a), pb = bigrams(b);
  if (!pa.size || !pb.size) return 0;
  let overlap = 0;
  for (const pair of pa) if (pb.has(pair)) overlap += 1;
  return (2 * overlap) / (pa.size + pb.size);
}

export function suggestStyles(styles: StyleMatchEntry[], input: string, limit = 3): StyleSuggestion[] {
  // 别名也参与相似度（用户拼错 swiss-editorial 时应建议 swiss-motion）
  const aliasesFor = new Map<string, string[]>();
  for (const [alias, slug] of Object.entries(STYLE_ALIASES)) aliasesFor.set(slug, [...(aliasesFor.get(slug) ?? []), alias]);
  return styles
    .map(style => ({
      slug: style.slug,
      name: style.cn || style.name,
      group: style.category,
      score: Math.max(
        similarity(input, style.slug), similarity(input, style.name), similarity(input, style.cn),
        ...(aliasesFor.get(style.slug) ?? []).map(alias => similarity(input, alias)),
      ),
    }))
    .filter(item => item.score >= 0.6)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit);
}

export function matchStyle(styles: StyleMatchEntry[], input: string): StyleMatchResult {
  const needle = input.trim();
  const lower = needle.toLowerCase();
  const exact = styles.find(style => style.slug.toLowerCase() === lower || style.name.toLowerCase() === lower || style.cn.toLowerCase() === lower);
  if (exact) return { style: exact, resolvedFrom: "slug", suggestions: [] };

  const alias = STYLE_ALIASES[normalize(needle)] ?? STYLE_ALIASES[lower] ?? STYLE_ALIASES[needle.toLowerCase()];
  if (alias) {
    const target = styles.find(style => style.slug === alias);
    if (target) return { style: target, resolvedFrom: "alias", suggestions: [] };
  }

  const partial = styles.find(style => style.slug.toLowerCase().includes(lower) || style.name.toLowerCase().includes(lower) || style.cn.includes(needle));
  if (partial) return { style: partial, resolvedFrom: "fuzzy", suggestions: [] };

  return { suggestions: suggestStyles(styles, needle) };
}
