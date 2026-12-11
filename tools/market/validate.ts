import { existsSync, readFile } from "@lumo/file";
import { relative, resolve } from "node:path";
import { casesDocumentSchema, normalizeCases } from "../../apps/server/src/lib/market/schema";

/**
 * 348 上架机制 A 的机器门：`bun tools/market/validate.ts`。
 * 通过 = 这份 market/cases.json 可以提交 review；不通过 = 非零退出并逐条列出原因。
 *
 * 校验项：schema（含 provenance.license 必填）、id 唯一且 kebab-case、
 * cover/preview 的随包文件存在、listed 归一化为布尔值。
 */

const repositoryRoot = resolve(import.meta.dirname, "../..");
// 可选参数：校验另一份文件（review 前自查 / CI 试跑脏数据用），缺省校验正式上架数据。
const casesPath = resolve(repositoryRoot, process.argv[2] ?? "market/cases.json");
const casesLabel = relative(repositoryRoot, casesPath);
const publicRoot = resolve(repositoryRoot, "apps/web/public");
const kebabCase = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

type Failure = { caseId: string; message: string };

function assetExists(path: string) {
  if (!path.startsWith("/")) return { ok: false, message: `必须是站内绝对路径（以 / 开头）：${path}` };
  const file = resolve(publicRoot, path.slice(1));
  if (!file.startsWith(publicRoot)) return { ok: false, message: `路径越出 public 目录：${path}` };
  // ACT: 只认随包文件；远程封面请走清单的 coverUrl 字段，不要写进 cases.json。
  return existsSync(file) ? { ok: true, message: "" } : { ok: false, message: `文件不存在：apps/web/public${path}` };
}

function describe(error: unknown) {
  if (error && typeof error === "object" && "issues" in error) {
    const issues = (error as { issues: { path: (string | number)[]; message: string }[] }).issues;
    return issues.map(issue => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }
  return [error instanceof Error ? error.message : String(error)];
}

async function main() {
  const failures: Failure[] = [];
  let raw: string;
  try {
    raw = await readFile(casesPath, "utf8");
  } catch {
    console.error(`✗ 读不到 ${casesPath}（上架数据必须存在，空市场也要保留 {"version":1,"cases":[]}）`);
    process.exit(1);
  }

  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch (error) {
    console.error(`✗ ${casesLabel} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }

  const parsed = casesDocumentSchema.safeParse(document);
  if (!parsed.success) {
    for (const message of describe(parsed.error)) failures.push({ caseId: "", message });
  }

  // schema 通过才继续做跨条目校验，避免坏结构产生一堆连带报错。
  const seen = new Map<string, number>();
  if (parsed.success) {
    for (const [index, item] of normalizeCases(document).entries()) {
      const at = `cases[${index}]`;
      if (!kebabCase.test(item.id)) {
        failures.push({ caseId: item.id, message: `${at}.id 必须是 kebab-case（小写字母/数字/连字符）：${item.id}` });
      }
      const previous = seen.get(item.id);
      if (previous !== undefined) {
        failures.push({ caseId: item.id, message: `id 重复：${item.id}（cases[${previous}] 与 ${at}）` });
      } else {
        seen.set(item.id, index);
      }
      // 已下架条目不要求素材在位：留档条目可以先只写文案，等复上架时再补文件。
      if (item.listed) {
        for (const field of ["cover", "preview"] as const) {
          const result = assetExists(item[field]);
          if (!result.ok) failures.push({ caseId: item.id, message: `${at}.${field} ${result.message}` });
        }
      }
    }
  }

  if (failures.length) {
    console.error(`\n✗ ${casesLabel} 校验未通过（${failures.length} 个问题）：`);
    for (const failure of failures) console.error(`  - ${failure.caseId ? `[${failure.caseId}] ` : ""}${failure.message}`);
    console.error("\n修正后重新运行：bun tools/market/validate.ts");
    process.exit(1);
  }

  const cases = normalizeCases(document);
  console.log(`✓ ${casesLabel} 校验通过：${cases.length} 条（listed ${cases.filter(item => item.listed).length}）`);
  for (const item of cases) console.log(`  · ${item.id}${item.listed ? "" : "（已下架）"} — ${item.name}`);
}

await main();
