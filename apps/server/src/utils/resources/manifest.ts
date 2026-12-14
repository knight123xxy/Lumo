// ACT(task-87)：外部资源内置清单。sha256/size/URL 全部写死在这里（不接受运行时下发），
// 远端若要改版本只能随客户端升级——MVP 的安全选择。

export type ResourceKind = "model" | "binary" | "archive" | "data";

export type ResourceManifest = {
  id: string;
  /** 展示名 */
  name: string;
  kind: ResourceKind;
  version: string;
  /** 下载后落盘的文件名（payload 内） */
  fileName: string;
  /** 字节数（用于确认弹窗、磁盘检查、进度总量） */
  size: number;
  /** 固定校验值；绝不采用服务端返回的 hash */
  sha256: string;
  /** 按顺序尝试：第一个失败自动切备用 */
  urls: readonly string[];
  license: string;
  /** 许可补充说明（确认框展示，如「仅个人/非商业使用」） */
  licenseNote?: string;
  /** 安装后预估占用（字节，含解包/依赖），UI 提前告知用户 */
  installSize?: number;
  /** 归档资源的安装器（下载后执行的动作） */
  installer?: "lemo-engine";
  homepage: string;
  description: string;
  /** true 表示同能力可能有更大/更小的可选版本 */
  optional?: boolean;
};

const WHISPER_LICENSE = "MIT（whisper.cpp 代码 / OpenAI Whisper 模型）";
const WHISPER_HOMEPAGE = "https://github.com/ggerganov/whisper.cpp";

/** whisper.cpp 的 ggml 模型：主用 hf-mirror，备用 huggingface.co（国内网络主备切换）。 */
const whisperMirrors = (file: string) => [
  `https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/${file}`,
  `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${file}`,
];

export const builtinResources: readonly ResourceManifest[] = [
  {
    id: "asr-whisper-model-small-q5_1",
    name: "Whisper 语音模型 · Small（量化）",
    kind: "model",
    version: "1.0.0",
    fileName: "ggml-small-q5_1.bin",
    size: 190_085_487,
    sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    urls: whisperMirrors("ggml-small-q5_1.bin"),
    license: WHISPER_LICENSE,
    homepage: WHISPER_HOMEPAGE,
    description: "Small 模型的 5-bit 量化版，约 181 MB；中文识别明显好于 Tiny，是默认转写质量档。",
  },

  {
    id: "lemo-engine",
    name: "lemo 渲染引擎（代码 + 依赖清单）",
    kind: "archive",
    version: "2.0.0",
    fileName: "lemo-engine-2.0.0.tar.zst",
    size: 12_078_720,
    sha256: "8daa3cecda9ddfbb703e7705291095ab145b5839883bf1312689249e67cc1ea6",
    urls: ["https://app.lumoai.pro/resources/lemo-engine/2.0.0/lemo-engine-2.0.0.tar.zst"],
    license: "MIT（lemo-opuscar 引擎代码）",
    installer: "lemo-engine",
    installSize: 260 * 1024 * 1024,
    homepage: "https://github.com/lemomo-ai/lemo-opuscar",
    description: "lemo-opuscar 渲染引擎（Node + 无头 Chromium）。下载后自动安装渲染依赖（仅第一次，装完约 260MB），之后渲染无需联网。",
  },
  {
    id: "lemo-styles",
    name: "lemo 风格文档（99 种）",
    kind: "archive",
    version: "2.0.0",
    fileName: "lemo-styles-2.0.0.tar.zst",
    size: 834_071,
    sha256: "95636cd674a021e18bacda6a61a8a3efdbf25fb109611e0ca26773207400c074",
    urls: ["https://app.lumoai.pro/resources/lemo-styles/2.0.0/lemo-styles-2.0.0.tar.zst"],
    license: "CC BY-NC 4.0",
    licenseNote: "仅限个人/非商业使用；商业产品内置或再分发需向 lemo 作者取得商业许可。Lumo 不分发这些文档，由你的电脑从官方来源获取。",
    homepage: "https://github.com/lemomo-ai/lemo-opuscar",
    description: "99 种 lemo 风格的说明文档与元数据（STYLE.md/DEMO.md/style.json）。不含 demo 成片与海报。",
  },
  {
    id: "asr-whisper-cli",
    name: "Whisper 转写引擎（whisper-cli）",
    kind: "binary",
    version: "2.0.0",
    fileName: "whisper-cli",
    size: 1905280,
    sha256: "f96930fb7a2ad72256a5700ba2de9c08fff53ae4ce5fa0fd1acb7046d983d463",
    // 主机托管后启用；未托管的平台会返回「本平台尚未提供 ASR 二进制」
    urls: [
      "https://app.lumoai.pro/resources/asr-whisper-cli/2.0.0/whisper-cli-darwin-x64",
    ],
    license: "MIT（whisper.cpp）",
    homepage: "https://github.com/ggml-org/whisper.cpp",
    description: "whisper.cpp 的最小 CLI（CPU 后端），用于本地语音转写；目前提供 darwin-x64 构建。",
    optional: true,
  },
  {
    id: "asr-whisper-model-tiny",
    name: "Whisper 语音模型 · Tiny（低配）",
    kind: "model",
    version: "1.0.0",
    fileName: "ggml-tiny.bin",
    size: 77_691_713,
    sha256: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21",
    urls: whisperMirrors("ggml-tiny.bin"),
    license: WHISPER_LICENSE,
    homepage: WHISPER_HOMEPAGE,
    description: "最小体积的 Whisper 多语言模型，约 75 MB；速度最快、精度一般，低配机器或快速草稿时可选。",
    optional: true,
  },
];

export const defaultResourceHosts: readonly string[] = [
  "hf-mirror.com",
  "huggingface.co",
  "github.com",
  "objects.githubusercontent.com",
  // HuggingFace 的文件实际由 Xet/CAS CDN 提供：hf-mirror 与 huggingface 都会 302 到 *.hf.co
  "hf.co",
  "app.lumoai.pro",
];

/** 允许清单：env LUMO_RESOURCE_HOSTS（逗号分隔）覆盖默认值；始终要求 https。 */
export function resourceHosts(env = process.env.LUMO_RESOURCE_HOSTS): readonly string[] {
  const configured = (env ?? "").split(",").map(item => item.trim().toLowerCase()).filter(Boolean);
  return configured.length ? configured : defaultResourceHosts;
}

export function findResource(id: string, version?: string): ResourceManifest | undefined {
  return builtinResources.find(item => item.id === id && (!version || item.version === version));
}
