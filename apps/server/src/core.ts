import fg from "fast-glob";
import path from "node:path";
import { readFile, writeAtomic } from "@lumo/file";

function fileNameToRoutePath(fileName: string): string {
  let routePath = fileName.replace(/\.(ts)$/, "");
  routePath = routePath.split(path.sep).join("/");
  routePath = routePath.replace(/\[([^\]]+)\]/g, (_, p1: string) => (p1.startsWith("...") ? "*" : `:${p1}`));
  if (routePath === "index") return "/";
  routePath = routePath.replace(/\/index$/, "");
  routePath = "/" + routePath.replace(/\/+/g, "/").replace(/\/$/, "");
  return routePath;
}

// 348 D3：产品宣传片整功能不做。实现与路由文件保留不删（归档 archive/308-full-features@32fecc5），
// 但生成器不再把清单内的目录注册进 router.ts；取回时删掉对应前缀并重跑 `bun run routes`。
const retiredRoutePrefixes = ["routes/productPromo/"];

export default async function generateRouter(): Promise<void> {
  const sourceRoot = import.meta.dirname;
  const routerPath = path.join(sourceRoot, "router.ts");
  const entries = (await fg(["routes/**/*.ts"], { cwd: sourceRoot }))
    .filter(entry => !retiredRoutePrefixes.some(prefix => entry.startsWith(prefix)))
    .sort((a, b) => a.localeCompare(b));

  const importLines: string[] = [];
  const routeLines: string[] = [];

  entries.forEach((entry: string, i: number) => {
    const varName = `route${i + 1}`;
    let importPath = entry.replace(/\\/g, "/");
    if (!importPath.startsWith(".")) importPath = "./" + importPath;
    importPath = importPath.replace(/\.ts$/, "");
    importLines.push(`import ${varName} from "${importPath}";`);
    const routeKey = path.relative("routes", entry).replace(/\\/g, "/");
    const routePath = fileNameToRoutePath(routeKey);
    routeLines.push(`  app.use("/api${routePath}", ${varName});`);
  });

  let content = `import type { Express } from "express";\n\n`;
  content += `${importLines.join("\n")}\n\n`;
  content += `export default (app: Express) => {\n${routeLines.join("\n")}\n`;
  content += `}\n`;

  const current = await readFile(routerPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  // ACT: 比较完整产物，路由模板变化时也重新生成。
  if (current !== content) await writeAtomic(routerPath, content, { mode: 0o666 });
}

if (import.meta.main) await generateRouter();
