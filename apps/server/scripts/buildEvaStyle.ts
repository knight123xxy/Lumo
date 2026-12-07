import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

// 把 eva-video-style 的引擎与字体内联成服务端模块：运行时不需要磁盘上的素材目录。
const repo = resolve(import.meta.dir, "../../..");
const root = process.env.LUMO_EVA_ROOT ?? join(repo, "assets/eva-style");
if (!existsSync(root)) throw new Error(`找不到 eva-style 素材：${root}（可用 LUMO_EVA_ROOT 指定）`);
const output = resolve(import.meta.dir, "../src/utils/filmWorkflow/evaStyle.generated.ts");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const fonts = ["ArchivoBlack-Regular", "SpaceMono-Bold", "PlayfairDisplay", "PlayfairDisplay-Italic"]
  .map(name => ({ name, data: readFileSync(join(root, `engine/fonts/${name}.ttf`)).toString("base64") }));

const body = `// 由 apps/server/scripts/buildEvaStyle.ts 生成，勿手工修改。
// 来源：RoverEva/eva-video-style（MIT）；字体为 OFL，见 assets/eva-style/engine/fonts/licenses。
export const evaCss = ${JSON.stringify(read("engine/engine.css"))};
export const evaEngine = ${JSON.stringify(read("engine/engine.js"))};
export const evaKit = ${JSON.stringify(read("engine/kit.js"))};
export const evaTemplates = ${JSON.stringify(read("engine/templates.js"))};
export const evaFonts: { name: string; data: string }[] = ${JSON.stringify(fonts)};
`;
writeFileSync(output, body);
console.log(`已生成 eva 引擎模块（${fonts.length} 个字体）→ ${output}`);
