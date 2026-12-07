import puppeteer from "puppeteer-core";
import { findExecutables } from "./host";

// ACT: web_fetch 的 HTTP 通道在受限网络里会失败或拿到反爬空页；这里用真实 Chromium 打开目标页，
// 取渲染后的正文。它是一次性短生命周期浏览器，不复用用户正在观看的会话，也不显示画面。
export type BrowserPage = { url: string; title: string; text: string };

/** 记录哪些浏览器必须免沙箱启动：受限环境里沙箱版能拉起进程但页面会立刻断。 */
const noSandboxSet = new Set<string>();

function retryable(message: string) {
  return /main frame too early|Connection closed|Target closed|Failed to launch|Network\.enable timed out|protocol error|Navigation timeout/i.test(message);
}

export async function fetchPageViaBrowser(url: string, options: { timeoutMs?: number; executablePath?: string } = {}): Promise<BrowserPage> {
  const timeoutMs = Math.max(5_000, Math.min(options.timeoutMs ?? 25_000, 60_000));
  const [executablePath] = await findExecutables(options.executablePath ?? "");
  if (!executablePath) throw new Error("没有可用的 Chrome/Edge，浏览器兜底不可用");
  const needsNoSandbox = noSandboxSet.has(executablePath);

  const attempt = async (extra: string[]): Promise<BrowserPage> => {
    const browser = await puppeteer.launch({
      executablePath, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", ...extra],
      timeout: extra.length ? 12_000 : 12_000,
      // 协议超时要覆盖整次导航，否则 page.goto 会被协议层先判超时（Page.navigate timed out）。
      protocolTimeout: timeoutMs + 10_000,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    try {
      const page = await browser.newPage();
      await page.setExtraHTTPHeaders({ "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      // 让首屏脚本有机会把正文写进 DOM，但不超过总预算的一小段。
      await new Promise(resolve => setTimeout(resolve, 800));
      // 用字符串形式求值：本文件在 Node 环境编译，不引入 DOM 类型。
      const raw = await page.evaluate(`JSON.stringify({
        url: location.href,
        title: document.title,
        text: (document.body ? document.body.innerText : "").replace(/\\n{3,}/g, "\\n\\n").trim(),
      })`);
      const result = JSON.parse(String(raw)) as BrowserPage;
      if (!result.text) throw new Error("页面没有可读正文");
      return result;
    } finally {
      await browser.close().catch(() => { browser.process()?.kill("SIGKILL"); });
    }
  };

  try {
    return await attempt(needsNoSandbox ? ["--no-sandbox"] : []);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (needsNoSandbox || !retryable(message)) throw error;
    const result = await attempt(["--no-sandbox"]);
    noSandboxSet.add(executablePath);
    return result;
  }
}
