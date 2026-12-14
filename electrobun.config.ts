import type { ElectrobunConfig } from "./.hutch/devkit/api/config/ElectrobunConfig";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// ACT(task-65)：版本号规则 2.<交付次版本>.0（如交付 v6.28 → 2.28.0）。
// 优先 LUMO_APP_VERSION（构建脚本注入），否则读 release-latest/308/BUILD.json 的 deliveryVersion，
// 都没有才回退 2.0.0（此前一直显示 v2.0.0 就是因为没人注入）。
// ACT(task-94)：Windows 构建机常常没有 repo 旁的 release-latest，导致回退 2.0.0；
// 这里按多个候选路径找 BUILD.json（repo 的父/祖父目录、cwd 的同级），找不到才回退。
export function resolveAppVersion(): string {
  const explicit = process.env.LUMO_APP_VERSION?.trim();
  if (explicit) return explicit;
  const repoRoot = fileURLToPath(new URL(".", import.meta.url));
  const roots = [repoRoot, process.cwd(), resolve(repoRoot, ".."), resolve(process.cwd(), "..")];
  const candidates = new Set<string>();
  for (const root of roots) {
    for (const rel of ["release-latest/308/BUILD.json", "../release-latest/308/BUILD.json", "../../release-latest/308/BUILD.json", "BUILD.json", "308/BUILD.json"]) {
      candidates.add(resolve(root, rel));
    }
  }
  for (const file of candidates) {
    try {
      const buildInfo = JSON.parse(readFileSync(file, "utf8")) as { deliveryVersion?: string };
      const match = /^v?\d+\.(\d+)/.exec(String(buildInfo.deliveryVersion ?? ""));
      if (match) return `2.${match[1]}.0`;
    } catch { /* 继续找 */ }
  }
  return "2.0.0";
}

const startupTarget = process.platform === "darwin" ? (process.arch === "x64" ? "macX64" : "macArm64")
  : process.platform === "win32" && process.arch === "x64" ? "windowsX64" : undefined;
export const desktopTarget = process.platform === "darwin" ? (process.arch === "x64" ? "macX64" : "macArm64")
  : process.platform === "linux" ? (process.arch === "x64" ? "linuxX64" : "linuxArm64")
  : process.arch === "arm64" ? "windowsArm64" : "";

export default {
  app: {
    name: "Lumo",
    identifier: "local.lumo.desktop",
    version: resolveAppVersion(),
    urlSchemes: ["lumo"],
  },
  build: {
    mainProcess: "bun",
    // ACT: Photon、anydoc 与沙盒依赖保留运行时目录，避免 WASM/Worker 引用构建机路径。
    bun: {
      entrypoint: "apps/desktop/src/bootstrap.ts", minify: true,
      define: { "process.env.VITE_LUMO_ACCOUNT_SERVICE_URL": JSON.stringify(process.env.VITE_LUMO_ACCOUNT_SERVICE_URL ?? "") },
      external: ["@silvia-odwyer/photon-node", "@firecrawl/anydoc", "@firecrawl/anydoc-wasm", "just-bash"],
      ...(process.platform === "darwin" && process.env.LUMO_EXTERNAL_RUNTIME === "1" ? {
        alias: { "electrobun/main": fileURLToPath(new URL("./build/desktop/runtime/electrobunMain.js", import.meta.url)) },
      } : {}),
    },
    copy: {
      // ACT: OpenFilm 运行时固定放 build/openFilmStudio/bundle；存在就随包发布，
      // 不再依赖调用方先导出环境变量（批次3：build.ts 负责把它准备好）。
      ...((process.env.LUMO_OPENFILM_BUNDLE_DIR
        || existsSync(fileURLToPath(new URL("./build/openFilmStudio/bundle", import.meta.url)))) ? {
        [process.env.LUMO_OPENFILM_BUNDLE_DIR
          ?? fileURLToPath(new URL("./build/openFilmStudio/bundle", import.meta.url))]: "openFilmStudio",
      } : {}),
      "build/desktop/ffmpeg/ffmpegWorker.js": "bun/ffmpegWorker.js",
      "build/desktop/sandbox/sandboxProcess.js": "bun/sandboxProcess.js",
      "apps/server/src/utils/showcase/renderCards.mjs": "bun/renderCards.mjs",
      "build/desktop/node_modules": "bun/node_modules",
      "build/desktop/photon": "bun/node_modules/@silvia-odwyer/photon-node",
      ...(process.platform === "win32" ? {
        "build/desktop/protocol/startupLauncher.exe": "startupLauncher.exe",
        "build/desktop/protocol/protocolLauncher.exe": "protocolLauncher.exe",
        "build/desktop/protocol/saveFileDialog.exe": "saveFileDialog.exe",
        "build/desktop/protocol/updateHelper.exe": "updateHelper.exe",
        "build/desktop/protocol/runtimeDownloader.exe": "runtimeDownloader.exe",
      } : {}),
      ...(process.platform === "win32" && process.arch === "x64" ? {
        "build/desktop/startup/windowsSplashWorker.js": "startup/windowsSplashWorker.js",
      } : {}),
      ...(process.platform === "linux" ? {
        "build/desktop/linux/linuxLauncher.js": "linuxLauncher.js",
      } : {}),
      "build/web": "views/mainview",
      "build/mcp": "mcp",
      "build/tools": "tools",
      // ACT: 团队暂不打包，恢复时取消注释。
      // "build/agents": "agents",
      "build/nodes": "nodes",
      // ACT：按 config 文件自身位置解析源文件（cwd 无关；electrobun 子进程 cwd 不保证是仓库根，
      // 相对路径 existsSync 会误判 false → copy 条目静默丢失）。build/asr 由 desktop build 在打包前就绪。
      ...(existsSync(fileURLToPath(new URL(`./packages/asr/whisper/bin/${process.platform}-${process.arch}/whisper-cli`, import.meta.url)))
        ? { "build/asr": "asr" } : {}),
      "build/ext": "ext",
      // ACT(task-73)：4 个 Toonflow 时代内置技能已删除，画布知识迁入系统提示词；
      // 目录不存在时不能再声明 copy，否则打包阶段报 CopySourceMissing。
      ...(existsSync("packages/skills") ? { "packages/skills": "skills" } : {}),
      ...(startupTarget ? {
        "packages/startup/assets/startup.json": "startup/startup.json",
        "packages/startup/assets/license.txt": "startup/license.txt",
        [`packages/startup/assets/${startupTarget}`]: `startup/${startupTarget}`,
      } : {}),
    },
    buildFolder: process.env.LUMO_DESKTOP_BUILD_FOLDER || "build/desktop/app",
    artifactFolder: `build/desktop/artifacts${desktopTarget ? `/${desktopTarget}` : ""}`,
    win: {
      icon: "packages/assets/logo.ico",
      autoGrantPermissions: ["microphone", "notifications"],
    },
    mac: {
      icons: "packages/assets/logo.iconset",
      createDmg: false,
      entitlements: { "com.apple.security.device.audio-input": true },
      // ACT: CI 同时开启签名与公证；本地未配置凭据时仍可构建未签名包。
      codesign: process.env.macCodesign === "1",
      notarize: process.env.macCodesign === "1",
    },
    linux: {
      icon: "packages/assets/logo.iconset/icon_256x256.png",
    },
  },
  release: {
    // ACT: 构建基线和补丁固定取 GitHub；客户端更新源由设置单独控制，默认官方源。
    baseUrl: `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${process.env.GITHUB_REPOSITORY || "knight123xxy/Lumo"}/releases/latest/download`,
    // ACT: 常规构建不访问更新服务器；release:desktop 显式开启增量构建。
    generatePatch: process.env.generateUpdatePatch === "1",
  },
  ...(process.platform === "darwin" ? {
    scripts: {
      postBuild: "apps/desktop/scripts/localizeMac.ts",
      postWrap: "apps/desktop/scripts/localizeMac.ts",
    },
  } : process.platform === "win32" ? {
    scripts: { postBuild: "apps/desktop/scripts/restoreWindowsRuntime.ts" },
  } : {}),
} satisfies ElectrobunConfig;
