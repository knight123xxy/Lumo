import { dlopen, ptr, JSCallback } from "bun:ffi";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Electrobun, { type BrowserWindow } from "electrobun/main";

// ACT(task-93)：Windows 原生标题栏颜色由 DWM 控制。线上反馈「标题栏是系统亮蓝」，
// 需要解决三件事：①注册时窗口句柄可能尚未就绪 ②web 的 appearance 消息可能早于注册 ③Win10 不支持精细颜色。
// 因此这里：注册即按深色默认值应用一次（不等事件）、句柄未就绪就定时/聚焦重试、每条 DWM 调用都写诊断日志。

type Theme = { dark: boolean; backgroundColor: string; textColor: string };
// ACT(task-102)：窗口外观诊断缓存——「导出诊断信息」按钮直接取这里的记录（含每次 DWM 返回值、句柄探测、日志路径探测）。
const diagnostics: string[] = [];
function record(line: string) {
  diagnostics.push(`${new Date().toISOString()} ${line}`);
  if (diagnostics.length > 600) diagnostics.shift();
}
export function windowAppearanceDiagnostics(): string[] {
  return diagnostics.length ? [...diagnostics] : ["（未记录：本平台不走 Windows 标题栏路径，或尚未注册窗口外观）"];
}
const defaultTheme: Theme = { dark: true, backgroundColor: "#141414", textColor: "#f5f5f5" };

// 诊断日志：数据目录 logs/window-appearance.log，供 Windows 测试者回传（不能只写 console，打包后看不到）。
// ACT(task-99)：Windows 安装根目录可能只读（Program Files 等），mkdir 失败不能静默——先回退到用户本地目录，
// 仍失败则把原因打到启动日志（console.error）。日志只在 win32 路径调用（registerWindowAppearance 平台早退），
// 因此 macOS/Linux 行为不变。
function createLogger() {
  const candidates: string[] = [];
  const dataDirectory = process.env.LUMO_DATA_DIR;
  if (dataDirectory) candidates.push(resolve(dataDirectory, "logs", "window-appearance.log"));
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || process.env.USERPROFILE;
    if (local) candidates.push(resolve(local, "lumo", "logs", "window-appearance.log"));
  }
  const failures: string[] = [];
  let file = "";
  for (const candidate of candidates) {
    try {
      mkdirSync(dirname(candidate), { recursive: true });
      file = candidate;
      record(`日志候选可写：${candidate}`);
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${candidate}: ${message}`);
      record(`日志候选不可写：${candidate}（${message}）`);
    }
  }
  if (!file) {
    console.error(`[window] 诊断日志不可写，已放弃写文件（${failures.join(" | ") || "LUMO_DATA_DIR 未设置"}）`);
    return () => {};
  }
  let announced = false;
  return (line: string) => {
    try {
      if (!announced) {
        announced = true;
        appendFileSync(file, `${new Date().toISOString()} [window] 诊断日志=${file}\n`, { encoding: "utf8" });
        if (failures.length) console.warn(`[window] 诊断日志已回退：${failures[0]}`);
      }
      appendFileSync(file, `${new Date().toISOString()} ${line}\n`, { encoding: "utf8" });
      record(line);
    } catch (error) {
      console.error(`[window] 诊断日志写入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };
}

function colorRef(color: string, fallback: number): number {
  const rgb = Bun.color(color, "[rgb]");
  if (!rgb) return fallback;
  // COLORREF 是 0x00BBGGRR。
  return rgb[0] | rgb[1] << 8 | rgb[2] << 16;
}

export default function registerWindowAppearance(window: BrowserWindow) {
  if (process.platform !== "win32") return;
  const log = createLogger();
  const windowId = window.id;
  log(`register windowId=${windowId} webviewId=${window.webview?.id ?? "none"}`);

  function openDwm() {
    return dlopen("dwmapi.dll", {
      DwmSetWindowAttribute: { args: ["u64", "u32", "ptr", "u32"], returns: "i32" },
    });
  }
  function openUser32() {
    return dlopen("user32.dll", {
      GetForegroundWindow: { args: [], returns: "u64" },
      SendMessageW: { args: ["u64", "u32", "u64", "i64"], returns: "i64" },
      SetWindowPos: { args: ["u64", "u64", "i32", "i32", "i32", "i32", "u32"], returns: "i32" },
      FindWindowW: { args: ["ptr", "ptr"], returns: "u64" },
      EnumWindows: { args: ["ptr", "i64"], returns: "i32" },
      GetWindowTextW: { args: ["u64", "ptr", "i32"], returns: "i32" },
      GetWindowThreadProcessId: { args: ["u64", "ptr"], returns: "u32" },
      IsWindowVisible: { args: ["u64"], returns: "i32" },
      GetWindowRect: { args: ["u64", "ptr"], returns: "i32" },
    });
  }
  let dwm: ReturnType<typeof openDwm>;
  let user32: ReturnType<typeof openUser32>;
  try {
    dwm = openDwm();
    user32 = openUser32();
  } catch (error) {
    log(`dlopen 失败：${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  const dwmSet = dwm.symbols.DwmSetWindowAttribute;

  let latest: Theme = defaultTheme;
  let applied = false;
  const timers: ReturnType<typeof setTimeout>[] = [];

  function currentHandle() {
    // ACT: ptr 是动态读取原生命令的 getter，不在注册时缓存——窗口创建窗口句柄偶发为 0，缓存会永久失败。
    const value = window.ptr;
    const handle = value ? Number(value) : 0;
    if (handle) return handle;
    // 兜底：某些 Windows 打包形态下 getWindowPointer 返回 0，按窗口标题向 user32 要 HWND。
    try {
      const title = Buffer.from(`${window.title || "Lumo"}\0`, "utf16le");
      const found = Number(user32.symbols.FindWindowW(null, ptr(title)));
      if (found) {
        log(`window.ptr=0，FindWindowW("${window.title || "Lumo"}") 找到 handle=0x${found.toString(16)}`);
        return found;
      }
    } catch (error) {
      log(`FindWindowW 失败：${error instanceof Error ? error.message : String(error)}`);
    }
    // 第三兜底：EnumWindows 遍历本进程的可见窗口。创建窗口（账号恢复 splash）与主窗口标题都可能是 "Lumo"，
    // 因此先收集候选，按「标题精确匹配 > 窗口面积」排序；候选面积并列时宁可放弃设置，也不把 DWM 设到错的窗口。
    try {
      const pidBuffer = new Uint32Array(1);
      const titleBuffer = Buffer.alloc(512 * 2);
      const rect = new Int32Array(4);
      const candidates: { handle: number; title: string; area: number; exact: boolean }[] = [];
      const callback = new JSCallback((hwnd: number) => {
        try {
          if (!Number(user32.symbols.IsWindowVisible(hwnd))) return 1;
          user32.symbols.GetWindowThreadProcessId(hwnd, ptr(pidBuffer));
          if (Number(pidBuffer[0]) !== process.pid) return 1;
          const length = Number(user32.symbols.GetWindowTextW(hwnd, ptr(titleBuffer), 512));
          if (length <= 0) return 1;
          const title = titleBuffer.toString("utf16le", 0, length * 2);
          if (!/lumo/i.test(title)) return 1;
          let area = 0;
          if (Number(user32.symbols.GetWindowRect(hwnd, ptr(rect)))) {
            area = Math.max(0, rect[2] - rect[0]) * Math.max(0, rect[3] - rect[1]);
          }
          candidates.push({ handle: Number(hwnd), title, area, exact: title.trim().toLowerCase() === "lumo" });
          return 1;
        } catch {
          return 1;
        }
      }, { args: ["u64", "i64"], returns: "i32" });
      try {
        user32.symbols.EnumWindows(callback.ptr, 0);
      } finally {
        callback.close();
      }
      if (!candidates.length) {
        log("EnumWindows 未找到本进程的 Lumo 可见窗口");
        return 0;
      }
      candidates.sort((left, right) => Number(right.exact) - Number(left.exact) || right.area - left.area);
      const best = candidates[0]!;
      const runnerUp = candidates[1];
      if (runnerUp && runnerUp.area === best.area) {
        log(`EnumWindows 候选不唯一，放弃设置标题栏：${JSON.stringify(candidates.map(item => ({ handle: item.handle.toString(16), title: item.title.slice(0, 40), area: item.area })))}`);
        return 0;
      }
      log(`EnumWindows 命中 handle=0x${best.handle.toString(16)} title=${JSON.stringify(best.title.slice(0, 80))} area=${best.area} 候选=${candidates.length}`);
      return best.handle;
    } catch (error) {
      log(`EnumWindows 失败：${error instanceof Error ? error.message : String(error)}`);
    }
    return 0;
  }

  function applyTheme(theme: Theme, reason: string) {
    const handle = currentHandle();
    if (!handle) {
      log(`${reason} handle=0（窗口尚未就绪，等待重试）`);
      return false;
    }
    latest = theme;
    const dark = new Int32Array([theme.dark ? 1 : 0]);
    // Windows 10 1809+ 用 20，更早版本用 19；两者都失败时保留系统默认（无法控制）。
    const hr20 = dwmSet(handle, 20, ptr(dark), dark.byteLength);
    const hr19 = hr20 < 0 ? dwmSet(handle, 19, ptr(dark), dark.byteLength) : 0;
    // 精细颜色仅 Windows 11 支持：35=标题栏底色、36=标题栏文字；返回失败时由系统深浅色兜底。
    const background = new Uint32Array([colorRef(theme.backgroundColor, 0x141414)]);
    const text = new Uint32Array([colorRef(theme.textColor, 0xf5f5f5)]);
    const hr35 = dwmSet(handle, 35, ptr(background), background.byteLength);
    const hr36 = dwmSet(handle, 36, ptr(text), text.byteLength);
    // 边框色（Win11）：让窗口四周边框也跟随主题，失败无害。
    const hr34 = dwmSet(handle, 34, ptr(background), background.byteLength);
    // Windows 10 的 DWM 会缓存非客户区样式：强制重算框架并刷新激活状态，标题栏才会立刻换色。
    const foreground = Number(user32!.symbols.GetForegroundWindow()) === handle;
    user32!.symbols.SetWindowPos(handle, 0, 0, 0, 0, 0, 0x0020 | 0x0001 | 0x0002 | 0x0004 | 0x0010);
    user32!.symbols.SendMessageW(handle, 0x86, foreground ? 1 : 0, 0);
    user32!.symbols.SendMessageW(handle, 0x86, foreground ? 0 : 1, 0);
    user32!.symbols.SendMessageW(handle, 0x86, foreground ? 1 : 0, 0);
    applied = hr20 >= 0 || hr19 >= 0;
    log(`${reason} handle=0x${handle.toString(16)} dark=${theme.dark} bg=${theme.backgroundColor} text=${theme.textColor}`
      + ` hr20=${hr20} hr19=${hr19} hr34=${hr34} hr35=${hr35} hr36=${hr36}`
      + ` captionColor=${hr35 >= 0 ? "ok" : "unsupported(Win10?)"} titleTextColor=${hr36 >= 0 ? "ok" : "unsupported"}`);
    return applied;
  }

  // ① 注册即应用深色默认值（用户是深色主题；即使 appearance 消息丢了也不会是系统蓝）。
  for (const delay of [0, 120, 400, 1200, 3000]) {
    timers.push(setTimeout(() => {
      if (!applied) applyTheme(latest, `register+${delay}ms`);
    }, delay));
  }

  function updateAppearance(event: { data: { detail: unknown } }) {
    const detail = event.data.detail;
    if (!detail || typeof detail !== "object" || !("type" in detail) || detail.type !== "appearance"
      || !("dark" in detail) || typeof detail.dark !== "boolean"
      || !("backgroundColor" in detail) || typeof detail.backgroundColor !== "string" || detail.backgroundColor.length > 128
      || !("textColor" in detail) || typeof detail.textColor !== "string" || detail.textColor.length > 128) return;
    log(`appearance event dark=${detail.dark} bg=${detail.backgroundColor} text=${detail.textColor}`);
    latest = { dark: detail.dark, backgroundColor: detail.backgroundColor, textColor: detail.textColor };
    applyTheme(latest, "appearance");
  }

  const eventName = `host-message-${window.webview.id}`;
  Electrobun.events.on(eventName, updateAppearance);

  // ② 窗口聚焦/尺寸变化时重刷：Windows 重新激活或最大化会重绘标题栏，DWM 值偶发被系统重置。
  const reapply = () => { if (applied || latest) applyTheme(latest, "window-event"); };
  window.on("focus", reapply);
  window.on("resize", reapply);

  // ③ webview 首次加载完成后再补一次（此时 web 的 appearance 也基本就绪）。
  const onDomReady = () => { applyTheme(latest, "dom-ready"); };
  const webviewEvents = window.webview as unknown as { on?: (name: string, handler: () => void) => void; off?: (name: string, handler: () => void) => void };
  try { webviewEvents.on?.("dom-ready", onDomReady); } catch { /* 老版本 SDK 可能不支持 */ }

  window.on("close", () => {
    for (const timer of timers) clearTimeout(timer);
    Electrobun.events.off(eventName, updateAppearance);
    try { webviewEvents.off?.("dom-ready", onDomReady); } catch { /* ignore */ }
    log(`close windowId=${windowId}`);
    user32.close();
    dwm.close();
  });
}
