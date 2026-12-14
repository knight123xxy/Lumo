// 预置的算力汇供应商脚本源码；启动时 seed 到本地 providers 目录。

export const ideamineProviderSource = `type MediaInput =
  | { type: "url"; url: string; mimeType?: string; name?: string }
  | { type: "base64"; data: string; mimeType: string; name?: string }
  | { type: "binary"; data: Uint8Array; mimeType: string; name?: string };

type MediaAsset = MediaInput & { mediaType: "image" | "video" | "audio" };

type VideoRequest = {
  model: string;
  prompt: string;
  images?: MediaInput[];
  firstFrame?: MediaInput;
  lastFrame?: MediaInput;
  duration?: number;
  ratio?: string;
  resolution?: string;
  other?: Record<string, unknown>;
};

type ImageRequest = {
  model: string;
  prompt: string;
  images?: MediaInput[];
  n?: number;
  ratio?: string;
  size?: string;
  other?: Record<string, unknown>;
};

type Context = {
  config: { apiKey?: string; apiUrl?: string };
  signal?: AbortSignal;
  saveTaskData?: (data: { [key: string]: unknown }) => Promise<void>;
  tool: { fetch: typeof fetch };
};

function baseUrl(config: { apiUrl?: string }): string {
  return (config.apiUrl || "https://api.ideamine.cn/v1").trim().replace(/\\/+$/, "");
}

function authHeaders(config: { apiKey?: string }): Record<string, string> {
  return { Authorization: "Bearer " + (config.apiKey || "").trim() };
}

// ACT: 算力汇图片接口只吃 size，不吃 ratio；这里把比例映射到最接近的尺寸（显式 size 优先）。
// 目前只把 1:1 / 16:9 / 9:16 作为可选档声明给界面，其余比例仍可按需映射（透传兜底）。
const ratioSizes: Record<string, string> = {
  "1:1": "1024x1024",
  "16:9": "1536x864",
  "9:16": "864x1536",
  "4:3": "1280x960",
  "3:4": "960x1280",
  "3:2": "1344x896",
  "2:3": "896x1344",
};

function ratioToSize(ratio?: string): string | undefined {
  if (!ratio) return undefined;
  const key = String(ratio).trim();
  if (ratioSizes[key]) return ratioSizes[key];
  const parts = key.split(":").map(Number);
  if (parts.length !== 2 || !parts.every((value) => Number.isFinite(value) && value > 0)) return undefined;
  const target = parts[0] / parts[1];
  let best: string | undefined;
  let bestDiff = Infinity;
  for (const [candidate, size] of Object.entries(ratioSizes)) {
    const [width, height] = candidate.split(":").map(Number);
    const diff = Math.abs(width / height - target);
    if (diff < bestDiff) { bestDiff = diff; best = size; }
  }
  return best;
}

const videoPrices: Record<string, { price: string; unit: string; tip: string }> = {
  // 2026-12-09 第二次同步：算力汇恢复 seedance-2.0 按秒，MiniMax-H3 从按次改为按秒，
  // seedance-2.0 的按次条目已下架。价格按 /api/pricing 的美元价 ×7 折算。
  "seedance-2.0-second": { price: "¥0.29", unit: "/秒", tip: "按秒计费" },
  "seedance-2.0-fast-second": { price: "¥0.22", unit: "/秒", tip: "按秒计费" },
  "seedance-2.0-mini-second": { price: "¥0.12", unit: "/秒", tip: "按秒计费" },
  "seedance-2.5-second": { price: "¥0.40", unit: "/秒", tip: "按秒计费" },
  "MiniMax-H3": { price: "¥0.15", unit: "/秒", tip: "按秒计费" },
  "MiniMax-H3-X3": { price: "¥0.90", unit: "/次", tip: "按次计费" },
  "MiniMax-H3-X3-Pro": { price: "¥0.73", unit: "/次", tip: "按次计费" },
  // 2026-12-11 第三次同步：按 /api/pricing 的 per_call 美元价 ×7 折算（HappyWan 1.5189873418、
  // HappyWan-Prime 2.2784810127、vidu-q2 0.6329113924）。渠道未公开规格，价格与时长/分辨率无关。
  "HappyWan": { price: "¥10.63", unit: "/次", tip: "按次计费" },
  "HappyWan-Prime": { price: "¥15.95", unit: "/次", tip: "按次计费" },
  "vidu-q2": { price: "¥4.43", unit: "/次", tip: "按次计费" },
};

const imagePrices: Record<string, { price: string; discount: string }> = {
  "gpt-image-2.5": { price: "¥0.019/张", discount: "官方0.7折" },
  "gpt-image-2.6": { price: "¥0.029/张", discount: "官方1.0折" },
  "qwen-image-plus": { price: "¥0.25/张", discount: "" },
  // 2026-12-11 同步：/api/pricing 的 per_call 美元价 0.253164557 × 7 = ¥1.77/次。
  "Kling-3.0-image": { price: "¥1.77/次", discount: "按次计费" },
};

export default {
  id: "ideamine",
  label: "算力汇（图片·视频）",
  version: "1.7.0",
  readme: "算力汇（api.ideamine.cn）OpenAI 兼容服务：Seedance 视频、gpt-image 图片。参考图需使用可公开读取的 URL。 [去注册](https://api.ideamine.cn/register) · [去充值](https://api.ideamine.cn/topup)",
  rules: [
    { type: "input", field: "apiUrl", title: "服务地址", value: "https://api.ideamine.cn/v1", props: { placeholder: "https://api.ideamine.cn/v1" } },
    { type: "input", field: "apiKey", title: "API Key", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
  ],
  models: [
    { id: "seedance-2.0-second", label: "Seedance 2.0（按秒）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "seedance-2.0-fast-second", label: "Seedance 2.0 Fast（按秒）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "seedance-2.0-mini-second", label: "Seedance 2.0 mini（按秒）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "seedance-2.5-second", label: "Seedance 2.5（按秒）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "MiniMax-H3", label: "MiniMax H3（按秒）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "MiniMax-H3-X3", label: "MiniMax H3 X3（按次）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["720p"] }] },
    { id: "MiniMax-H3-X3-Pro", label: "MiniMax H3 X3 Pro（按次）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["720p"] }] },
    // ACT: 2026-12-11 补录算力汇已上架、本地目录缺失的 3 个视频模型。规格（时长档/分辨率档/
    // 是否支持首帧与参考图）渠道与 /v1/models 均未公开，尚未实测，故先不声明 mode 与
    // durationResolutionMap：界面按文生视频+默认 5 秒/720p 提交，实测确认后再补档位。
    { id: "HappyWan", label: "HappyWan（按次·未实测）", type: "video" },
    { id: "HappyWan-Prime", label: "HappyWan Prime（按次·未实测）", type: "video" },
    { id: "vidu-q2", label: "Vidu Q2（按次·未实测）", type: "video" },
    { id: "gpt-image-2.5", label: "GPT Image 2.5", type: "image", mode: ["text"], imageSizes: ["1024x1024", "1536x864", "864x1536"], imageRatios: ["1:1", "16:9", "9:16"] },
    { id: "gpt-image-2.6", label: "GPT Image 2.6", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    // ACT: 2026-12-12 按算力汇 /v1/models 真实清单补齐图片档（此前只接 4 个）。
    // 每个新档都用 gpt-image-2.5 档价格实跑一张（2026-12-12，9 张共约 ¥0.17）实测：
    //  · gpt-image-2.5-flare 传 16:9 → 返回 1536x864（支持比例，声明 3 比例）
    //  · gpt-image-2.5 / 2.6 / 2.5-sunburst / 2.6-flare / 2.6-sunburst 传 16:9 → 返回 1024x1024
    //    （渠道忽略 size，只按 1:1 出图）→ 只声明 1:1，避免给用户假能力
    //  · qwen-image-plus / 2.0 / 2.0-pro / 2.1 / 3.0-pro 传 16:9 → 返回 1024x1024 → 只声明 1:1
    //  · z-image-turbo 默认出图正常（1024x1024）→ 只声明 1:1
    //  · qwen-image-3.0 调用返回 404「not configured for any group available to this request」
    //    → 该账号分组未开通，目录里不列（避免用户选中后必失败）
    { id: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare", type: "image", mode: ["text"], imageSizes: ["1024x1024", "1536x864", "864x1536"], imageRatios: ["1:1", "16:9", "9:16"] },
    { id: "gpt-image-2.5-sunburst", label: "GPT Image 2.5 Sunburst", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "gpt-image-2.6-flare", label: "GPT Image 2.6 Flare", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "gpt-image-2.6-sunburst", label: "GPT Image 2.6 Sunburst", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "qwen-image-plus", label: "Qwen Image Plus", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "qwen-image-2.0", label: "Qwen Image 2.0", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "qwen-image-2.0-pro", label: "Qwen Image 2.0 Pro", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "qwen-image-2.1", label: "Qwen Image 2.1", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "qwen-image-3.0-pro", label: "Qwen Image 3.0 Pro", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "z-image-turbo", label: "Z-Image Turbo", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    // ACT: 2026-12-11 补录 Kling-3.0-image：算力汇侧命名/Vendor(快手·可灵)/按次价都指向图片模型，
    // 且渠道没有任何其它 Kling 档位可作视频候选。类型与尺寸档未实测，先按图片模型接入，
    // 沿用适配器默认尺寸提交；实测确认后再补 imageSizes/imageRatios。
    { id: "Kling-3.0-image", label: "Kling 3.0 图片（按次·未实测）", type: "image" },
  ],
  async getPrice(this: Context, request: { type: string; model: string; resolution?: string }): Promise<{ price: string; tips: string } | null> {
    if (request.type === "video") {
      const p = videoPrices[request.model];
      if (!p) return null;
      return { price: p.price + p.unit, tips: p.tip };
    }
    if (request.type === "image") {
      const p = imagePrices[request.model];
      if (!p) return null;
      return { price: p.price, tips: p.discount || "按张计费" };
    }
    return null;
  },
  async getBalance(this: Context): Promise<{ balance: number; unit: string }> {
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("请填写 API Key");
    const response = await this.tool.fetch(baseUrl(this.config) + "/dashboard/billing/subscription", {
      headers: authHeaders(this.config),
      signal: this.signal,
    });
    if (!response.ok) throw new Error("余额查询失败，HTTP " + response.status);
    const result = (await response.json()) as { data?: { remaining_quota?: number; remain_quota?: number }; remaining_quota?: number; remain_quota?: number };
    const quota = result?.data?.remaining_quota ?? result?.data?.remain_quota ?? result?.remaining_quota ?? result?.remain_quota;
    if (typeof quota !== "number") throw new Error("余额接口未返回配额");
    return { balance: quota, unit: "quota" };
  },
  async generateImage(this: Context, request: ImageRequest): Promise<MediaAsset[]> {
    this.signal?.throwIfAborted();
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("请填写 API Key");
    const response = await this.tool.fetch(baseUrl(this.config) + "/images/generations", {
      method: "POST",
      headers: { ...authHeaders(this.config), "Content-Type": "application/json" },
      body: JSON.stringify({ model: request.model, prompt: request.prompt, n: request.n ?? 1, size: request.size ?? ratioToSize(request.ratio) ?? "1024x1024" }),
      signal: this.signal,
    });
    if (!response.ok) throw new Error("图片生成失败，HTTP " + response.status);
    const result = (await response.json()) as { data?: { url?: string; b64_json?: string }[] };
    const first = result.data?.[0];
    if (first?.url) return [{ mediaType: "image", type: "url", url: first.url }];
    if (first?.b64_json) return [{ mediaType: "image", type: "base64", data: first.b64_json, mimeType: "image/png" }];
    throw new Error("接口未返回图片结果");
  },
  async generateVideo(this: Context, request: VideoRequest): Promise<MediaAsset[]> {
    this.signal?.throwIfAborted();
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("请填写 API Key");
    const body: Record<string, unknown> = {
      model: request.model,
      prompt: request.prompt,
      seconds: String(request.duration ?? 5),
      aspect_ratio: request.ratio ?? "16:9",
      resolution: request.resolution ?? "720p",
    };
    const referenceImages = request.images?.filter((item) => item.type === "url") ?? [];
    if (referenceImages.length) body.reference_images = referenceImages.map((item) => (item as { url: string }).url);
    const create = await this.tool.fetch(baseUrl(this.config) + "/videos", {
      method: "POST",
      headers: { ...authHeaders(this.config), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: this.signal,
    });
    if (!create.ok) {
      const detail = await create.text().catch(() => "");
      // ACT: 算力汇按「令牌分组」放行视频渠道；分组不对时只回 503 和英文 no available channel，
      // 用户看不出是权限问题，这里直接说清是哪个模型、该改什么。
      // ACT: 404 的 model_not_found 同样是渠道没接这个模型，不是参数问题，按渠道提示。
      if ((create.status === 503 || create.status === 404) && /no available channel|model_not_found/i.test(detail)) {
        throw new Error("算力汇没有为当前令牌分组开通「" + request.model + "」；请在算力汇后台把令牌分组切到 lumo，或让算力汇给该分组开通这个模型后再试");
      }
      throw new Error("视频任务提交失败，HTTP " + create.status + (detail ? "：" + detail.slice(0, 200) : ""));
    }
    const created = (await create.json()) as { id?: string; task_id?: string };
    const taskId = created.id ?? created.task_id;
    if (!taskId) throw new Error("接口未返回任务 ID");
    await this.saveTaskData?.({ taskId });
    const deadline = Date.now() + 30 * 60 * 1000;
    while (true) {
      this.signal?.throwIfAborted();
      if (Date.now() > deadline) throw new Error("视频生成超时");
      const poll = await this.tool.fetch(baseUrl(this.config) + "/videos/" + taskId, { headers: authHeaders(this.config), signal: this.signal });
      if (!poll.ok) throw new Error("查询视频任务失败，HTTP " + poll.status);
      const state = (await poll.json()) as { status?: string; error?: { message?: string } };
      if (state.status === "completed" || state.status === "success") break;
      if (state.status === "failed") throw new Error(state.error?.message || "视频生成失败");
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    const content = await this.tool.fetch(baseUrl(this.config) + "/videos/" + taskId + "/content", { headers: authHeaders(this.config), signal: this.signal });
    if (!content.ok) throw new Error("下载视频失败，HTTP " + content.status);
    const bytes = new Uint8Array(await content.arrayBuffer());
    const base64 = Buffer.from(bytes).toString("base64");
    return [{ mediaType: "video", type: "base64", data: base64, mimeType: "video/mp4" }];
  },
};
`;

// 文本内置供应商版本的唯一来源：app.ts 的 seed 同步与 provider 字符串共用这一处。
// ACT: 之前 app.ts 与本文件各写一份（1.1.0 vs 1.0.0），升级时容易漏改，统一在这里。
export const ideamineTextSeedVersion = "1.2.0";

export const ideamineTextProviderSource = `export default {
  id: "ideamineText",
  label: "算力汇（文本）",
  version: "${ideamineTextSeedVersion}",
  readme: "算力汇（api.ideamine.cn）OpenAI 兼容文本模型。 [去注册](https://api.ideamine.cn/register) · [去充值](https://api.ideamine.cn/topup)",
  apiUrl: "https://api.ideamine.cn/v1",
  protocol: "openai-completions",
  rules: [
    { type: "input", field: "apiKey", title: "API Key", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
  ],
  models: [
    { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", type: "text", input: ["text"] },
    { id: "deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017", type: "text", input: ["text"] },
    { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", type: "text", input: ["text"] },
    { id: "glm-5.3", label: "GLM 5.3", type: "text", input: ["text"] },
    { id: "glm-5.3-flash", label: "GLM 5.3 Flash", type: "text", input: ["text"] },
    { id: "kimi-k3", label: "Kimi K3", type: "text", input: ["text"] },
    { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro", type: "text", input: ["text"] },
    { id: "qwen3.8-flash", label: "Qwen 3.8 Flash", type: "text", input: ["text"] },
    { id: "qwen3.8-max", label: "Qwen 3.8 Max", type: "text", input: ["text"] },
    { id: "qwen4-max", label: "Qwen 4 Max", type: "text", input: ["text"] },
    { id: "mimo-v2.6-flash", label: "MiMo V2.6 Flash", type: "text", input: ["text"] },
    { id: "mimo-v2.6-pro", label: "MiMo V2.6 Pro", type: "text", input: ["text"] },
    { id: "MiniMax-M3", label: "MiniMax M3", type: "text", input: ["text"] },
    { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash", type: "text", input: ["text"] },
    // task-85：视觉模型（用户自己的算力汇 key 实测 200，可读图评审）。平台子账号 default 组无上游路由，平台模式暂不可用。
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash（视觉）", type: "text", input: ["text", "image"] },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2（视觉）", type: "text", input: ["text", "image"] },
  ],
};
`;

export const siliconflowAudioProviderSource = `type MediaAsset = { mediaType: "audio"; type: "base64"; data: string; mimeType: string };

type AudioRequest = {
  model: string;
  text?: string;
  voice?: string;
  speed?: number;
  other?: Record<string, unknown>;
};

type Context = {
  config: { apiKey?: string };
  signal?: AbortSignal;
  tool: { fetch: typeof fetch };
};

export default {
  id: "siliconflowAudio",
  label: "硅基流动语音",
  version: "1.0.0",
  readme: "硅基流动（api.siliconflow.cn）语音合成：CosyVoice2 中文、MOSS TTSD。",
  rules: [
    { type: "input", field: "apiKey", title: "API Key", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
  ],
  models: [
    {
      id: "FunAudioLLM/CosyVoice2-0.5B",
      label: "CosyVoice2（中文）",
      type: "audio",
      voices: [
        { title: "anna", voice: "FunAudioLLM/CosyVoice2-0.5B:anna" },
        { title: "bella", voice: "FunAudioLLM/CosyVoice2-0.5B:bella" },
        { title: "alex", voice: "FunAudioLLM/CosyVoice2-0.5B:alex" },
      ],
    },
    { id: "fnlp/MOSS-TTSD-v0.5", label: "MOSS TTSD", type: "audio" },
  ],
  async generateAudio(this: Context, request: AudioRequest): Promise<MediaAsset[]> {
    this.signal?.throwIfAborted();
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("请填写 API Key");
    const text = request.text?.trim();
    if (!text) throw new Error("请输入要合成的文本");
    const response = await this.tool.fetch("https://api.siliconflow.cn/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: request.model,
        input: text,
        voice: request.voice || "FunAudioLLM/CosyVoice2-0.5B:anna",
        ...(request.speed ? { speed: request.speed } : {}),
      }),
      signal: this.signal,
    });
    if (!response.ok) throw new Error("语音合成失败，HTTP " + response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const base64 = Buffer.from(bytes).toString("base64");
    return [{ mediaType: "audio", type: "base64", data: base64, mimeType: "audio/mpeg" }];
  },
};
`;

// 算力汇文本供应商的 AI 文本系统定义。AI 文本（对话/Agent）读 settings.customProviders，不读 media providers 目录，故单独预置。
export const ideamineTextModels = [
  { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", input: ["text"] },
  { id: "deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017", input: ["text"] },
  { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", input: ["text"] },
  { id: "glm-5.3", label: "GLM 5.3", input: ["text"] },
  { id: "glm-5.3-flash", label: "GLM 5.3 Flash", input: ["text"] },
  { id: "kimi-k3", label: "Kimi K3", input: ["text"] },
  { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro", input: ["text"] },
  { id: "qwen3.8-flash", label: "Qwen 3.8 Flash", input: ["text"] },
  { id: "qwen3.8-max", label: "Qwen 3.8 Max", input: ["text"] },
  { id: "qwen4-max", label: "Qwen 4 Max", input: ["text"] },
  { id: "mimo-v2.6-flash", label: "MiMo V2.6 Flash", input: ["text"] },
  { id: "mimo-v2.6-pro", label: "MiMo V2.6 Pro", input: ["text"] },
  { id: "MiniMax-M3", label: "MiniMax M3", input: ["text"] },
  { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash", input: ["text"] },
  // task-85：视觉模型。平台模式（子账号 default 组）无上游路由，暂不可用；本地模式用用户自己的 key 可用。
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash（视觉）", input: ["text", "image"] },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2（视觉）", input: ["text", "image"] },
];

export const ideamineTextAiProvider = {
  id: "ideamineText",
  label: "算力汇（文本）",
  apiUrl: "https://api.ideamine.cn/v1",
  apiKey: "",
  protocol: "openai-completions" as const,
  models: ideamineTextModels,
};

// ACT: MiniMax 配音按 310 规格开受限例外：17 个音色白名单来自 2026-12-04 真实逐个实测，默认精英青年。
export const minimaxAudioProviderSource = `type MediaAsset = { mediaType: "audio"; type: "base64"; data: string; mimeType: string };

type AudioRequest = {
  model: string;
  text?: string;
  voice?: string;
  speed?: number;
  volume?: number;
  pitch?: number;
  other?: Record<string, unknown>;
};

type Context = {
  config: { apiKey?: string; apiUrl?: string };
  signal?: AbortSignal;
  tool: { fetch: typeof fetch };
};



export default {
  id: "minimaxAudio",
  label: "海螺语音",
  version: "1.0.0",
  readme: "MiniMax T2A 语音合成（api.minimax.chat）：逐句合成中文配音，17 个音色可选。单句超时 30 秒。",
  rules: [
    { type: "input", field: "apiUrl", title: "服务地址", value: "https://api.minimax.chat/v1", props: { placeholder: "https://api.minimax.chat/v1" } },
    { type: "input", field: "apiKey", title: "API Key", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
    { type: "input", field: "pricePerKChar", title: "每千字符单价（元）", value: "", props: { placeholder: "留空则不显示报价" } },
  ],
  models: [{ id: "speech-02-hd", label: "MiniMax Speech 02 HD", type: "audio", voices: [
      { group: "男声·青年", title: "青涩青年", voice: "male-qn-qingse" },
      { group: "男声·青年", title: "精英青年", voice: "male-qn-jingying" },
      { group: "男声·青年", title: "低沉男声", voice: "male-qn-badao" },
      { group: "男声·青年", title: "大学生男声", voice: "male-qn-daxuesheng" },
      { group: "女声", title: "少女音", voice: "female-shaonv" },
      { group: "女声", title: "御姐音", voice: "female-yujie" },
      { group: "女声", title: "成熟女声", voice: "female-chengshu" },
      { group: "女声", title: "甜美女声", voice: "female-tianmei" },
      { group: "主持/播报", title: "男主持", voice: "presenter_male" },
      { group: "主持/播报", title: "女主持", voice: "presenter_female" },
      { group: "有声书", title: "有声书男声", voice: "audiobook_male_1" },
      { group: "有声书", title: "有声书女声", voice: "audiobook_female_1" },
      { group: "童声", title: "机灵男孩", voice: "clever_boy" },
      { group: "童声", title: "可爱男孩", voice: "cute_boy" },
      { group: "童声", title: "乖巧女孩", voice: "lovely_girl" },
      { group: "多语", title: "英文优雅女声", voice: "English_Graceful_Lady" },
      { group: "多语", title: "英文知性讲述", voice: "English_Insightful_Speaker" },
    ] }],
  // ACT: 单价由配置提供，未配置时不给报价，避免编造上游价格。
  async getPrice(this: Context, request: AudioRequest) {
    const rate = Number(this.config.pricePerKChar);
    const chars = typeof request.text === "string" ? request.text.trim().length : 0;
    if (!Number.isFinite(rate) || rate <= 0 || !chars) return null;
    return { amount: Math.round(rate * chars / 1000 * 10000) / 10000, unit: "元" };
  },
  async generateAudio(this: Context, request: AudioRequest): Promise<MediaAsset[]> {
    this.signal?.throwIfAborted();
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("请填写 API Key");
    const text = request.text?.trim();
    if (!text) throw new Error("请输入要合成的文本");
    const voice = request.voice?.trim() || "male-qn-jingying";
    if (!["male-qn-qingse","male-qn-jingying","male-qn-badao","male-qn-daxuesheng","female-shaonv","female-yujie","female-chengshu","female-tianmei","presenter_male","presenter_female","audiobook_male_1","audiobook_female_1","clever_boy","cute_boy","lovely_girl","English_Graceful_Lady","English_Insightful_Speaker"].includes(voice)) throw new Error("该音色不可用，请重新选择");
    const baseUrl = (this.config.apiUrl?.trim() || "https://api.minimax.chat/v1").replace(/\\/+$/, "");
    // ACT: 单句 30 秒超时按 310 规格；失败重试与逐句缓存由上层按句编排。
    const timeout = AbortSignal.timeout(30000);
    const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout;
    const response = await this.tool.fetch(baseUrl + "/t2a_v2", {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: request.model || "speech-02-hd",
        text,
        stream: false,
        voice_setting: {
          voice_id: voice,
          speed: typeof request.speed === "number" ? request.speed : 1,
          vol: typeof request.volume === "number" ? request.volume : 1,
          pitch: typeof request.pitch === "number" ? request.pitch : 0,
        },
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3" },
      }),
      signal,
    });
    if (!response.ok) throw new Error("语音合成失败，HTTP " + response.status);
    const payload = await response.json();
    const status = payload?.base_resp?.status_code;
    if (typeof status === "number" && status !== 0) throw new Error("语音合成失败：" + (payload?.base_resp?.status_msg || status));
    const hex = payload?.data?.audio;
    if (typeof hex !== "string" || !/^[\\da-f]+$/i.test(hex)) throw new Error("语音合成未返回音频");
    return [{ mediaType: "audio", type: "base64", data: Buffer.from(hex, "hex").toString("base64"), mimeType: "audio/mpeg" }];
  },
};
`;

// 豆包语音合成（火山引擎 语音合成大模型 3.0 · 单向流式 HTTP）。
// 鉴权用控制台的 API Key（X-Api-Key）；路径里的 voice_id 只接受 3.0 音色，模型默认 doubao-seed-tts-3.0。
// 响应是 JSONL 事件流：ready / audio(base64 片段) / alignment / final / error，音频按序拼接。
export const doubaoAudioProviderSource = `type MediaAsset = { mediaType: "audio"; type: "base64"; data: string; mimeType: string };

type AudioRequest = {
  model: string;
  text?: string;
  voice?: string;
  speed?: number;
  volume?: number;
  pitch?: number;
  format?: string;
  sampleRate?: number;
  other?: Record<string, unknown>;
};

type Context = {
  config: { apiKey?: string; appId?: string; apiUrl?: string; voiceId?: string; modelId?: string; format?: string; sampleRate?: string; languageCode?: string; pricePerKChar?: string };
  signal?: AbortSignal;
  tool: { fetch: typeof fetch };
};

function toBytes(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

// ACT(task-89)：上游错误是英文且指向控制台字段，直接抛给用户看不懂；这里按类别转成可操作提示，
// 原始错误只写服务端日志（console.error），不丢失排查信息。
function readableError(detail: string) {
  if (/language_?code/i.test(detail) && /(unsupport|invalid|not support)/i.test(detail)) {
    return "豆包语音合成不支持当前语种：请在 设置 → 模型（音频分类）的「豆包语音合成」里把「语种」改为 auto 或留空后重试";
  }
  if (/(invalid x-api-key|unauthorized|app.?id.*(invalid|not match|mismatch)|grant.*mismatch|grant.*not found|saas storage|access.?token)/i.test(detail)) {
    return "豆包语音合成的 App ID / Access Token 不正确或已失效：请在 设置 → 模型（音频分类）的「豆包语音合成」里核对火山语音控制台的两件套（旧版单 API Key 请把 App ID 留空）";
  }
  if (/(voice|speaker).*(not|invalid|unsupported|no)/i.test(detail) || /resource.*not granted/i.test(detail) || /no permission/i.test(detail)) {
    return "当前账号没有该音色的权限：请换一个音色，或先在火山语音控制台开通/购买该音色";
  }
  if (/(quota|limit|too many|rate)/i.test(detail)) {
    return "豆包语音合成触发频率/额度限制：请稍后重试，或检查控制台额度";
  }
  return "语音合成失败：" + detail;
}

export default {
  id: "doubaoAudio",
  label: "豆包语音合成",
  version: "2.5.0",
  readme: "豆包（火山引擎语音合成大模型 3.0）单向流式合成：逐句合成中文配音。需要控制台的 App ID + Access Token（两件套，见 rules；老版单 API Key 仍兼容）与 3.0 音色 ID（voice_id）。单句超时 30 秒。按字数计费：每千字 0.2 元（每万字 2 元）。",
  rules: [
    { type: "input", field: "apiUrl", title: "服务地址", value: "https://voice.cn-beijing.volces.com", props: { placeholder: "https://voice.cn-beijing.volces.com" } },
    // ACT(task-89)：火山语音控制台发给用户的是「App ID + Access Token」（实测 3.0 单向流式要这两个头）。
    // 留空时退回旧的单 API Key（X-Api-Key）鉴权，老配置不破坏。
    { type: "input", field: "appId", title: "App ID（火山语音控制台）", value: "", props: { placeholder: "填了则用 App ID + Access Token 鉴权；留空用下面的 API Key" } },
    { type: "input", field: "apiKey", title: "Access Token / API Key", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
    { type: "input", field: "voiceId", title: "默认音色 voice_id", value: "", props: { placeholder: "3.0 音色 ID；留空则必须在节点里选择音色" } },
    { type: "input", field: "modelId", title: "模型", value: "doubao-seed-tts-3.0", props: { placeholder: "doubao-seed-tts-3.0" } },
    { type: "input", field: "format", title: "音频格式", value: "mp3", props: { placeholder: "mp3 / pcm / ogg_opus" } },
    { type: "input", field: "sampleRate", title: "采样率", value: "24000", props: { placeholder: "mp3/pcm 默认 24000；ogg_opus 固定 48000" } },
    { type: "input", field: "languageCode", title: "语种", value: "auto", props: { placeholder: "auto 或 zh-CN 等；方言可用 zh-CN-x-sichuan" } },
    { type: "input", field: "pricePerKChar", title: "每千字符单价（元）", value: "0.2", props: { placeholder: "0.2 = 每万字 2 元" } },
  ],
  // ACT: 音色 voice_id 取自火山官方「音色列表-TTS3.0」(docs.volcengine.com/docs/6561/2850786，
  // 2026-12-11 抓取)，是真实 id 不是猜的；本账号没有逐个跑过合成，未跑过的 title 标「未实测」。
  // sample 是同音色 2.0 版的官方样音（同 CDN，2026-12-11 校验 HTTP 200），用于 0 算力试听；
  // 3.0 版声线与 2.0 略有差异，样音只作选音色参考，不等于 3.0 合成效果。
  models: [{ id: "doubao-seed-tts-3.0", label: "豆包语音合成 3.0", type: "audio", audioFormats: ["mp3", "pcm", "ogg_opus"], audioSampleRates: [24000, 48000], voices: [
    { group: "中文", title: "小天 3.0（男声）", voice: "multi_male_taocheng_v3_uranus_bigtts", sample: "https://lf3-static.bytednsdoc.com/obj/eden-cn/lm_hz_ihsph/ljhwZthlaukjlkulzlp/portal/bigtts/zh_male_taocheng_uranus_bigtts.mp3" },
    { group: "中文", title: "流畅女声 3.0（女声·未实测）", voice: "multi_female_liuchangnv_v3_uranus_bigtts", sample: "https://lf3-static.bytednsdoc.com/obj/eden-cn/lm_hz_ihsph/ljhwZthlaukjlkulzlp/portal/bigtts/zh_female_liuchangnv_uranus_bigtts.mp3" },
    { group: "中文", title: "儒雅青年 3.0（男声·未实测）", voice: "multi_male_ruyaqingnian_v3_uranus_bigtts", sample: "https://lf3-static.bytednsdoc.com/obj/eden-cn/lm_hz_ihsph/ljhwZthlaukjlkulzlp/portal/bigtts/zh_male_ruyaqingnian_uranus_bigtts.mp3" },
    { group: "中文", title: "磁性解说男声 3.0（男声·未实测）", voice: "multi_male_cixingjieshuonan_v3_uranus_bigtts", sample: "https://lf3-static.bytednsdoc.com/obj/eden-cn/lm_hz_ihsph/ljhwZthlaukjlkulzlp/portal/bigtts/zh_male_cixingjieshuonan_uranus_bigtts.mp3" },
  ] }],
  // ACT: 这是我们的售价（每万字 2 元 = 每千字 0.2 元），不是上游成本；可在供应商设置里覆盖。
  async getPrice(this: Context, request: AudioRequest) {
    const configured = Number(this.config.pricePerKChar);
    const rate = Number.isFinite(configured) && configured > 0 ? configured : 0.2;
    const chars = typeof request.text === "string" ? request.text.trim().length : 0;
    if (!chars) return null;
    return { amount: Math.round(rate * chars / 1000 * 10000) / 10000, unit: "元" };
  },
  async generateAudio(this: Context, request: AudioRequest): Promise<MediaAsset[]> {
    this.signal?.throwIfAborted();
    const apiKey = this.config.apiKey?.trim();
    if (!apiKey) throw new Error("豆包语音合成未配置 Access Token / API Key，请在 设置 → 模型 → 媒体模型 → 豆包语音合成 里填写");
    // ACT(task-89)：火山语音控制台提供的是 App ID + Access Token 两件套；3.0 单向流式要 X-Api-App-Id + X-Api-Access-Key，
    // 单 API Key 是旧版鉴权（X-Api-Key），保留兼容。实测：三件套 200（ready+audio），旧 Bearer 401。
    const appId = this.config.appId?.trim();
    const authHeaders = appId
      ? { "X-Api-App-Id": appId, "X-Api-Access-Key": apiKey }
      : { "X-Api-Key": apiKey };
    const text = request.text?.trim();
    if (!text) throw new Error("请输入要合成的文本");
    if (text.length > 10000) throw new Error("文本超过 10000 字符上限，请分段合成");
    const voiceId = (request.voice?.trim() || this.config.voiceId?.trim() || "");
    if (!voiceId) throw new Error("请选择音色，或在供应商设置里填写默认 voice_id");
    const baseUrl = (this.config.apiUrl?.trim() || "https://voice.cn-beijing.volces.com").replace(/\\/+$/, "");
    // ACT: 生成请求里的 format/sampleRate 优先，缺省回退供应商设置（这样 UI 可以按次临时改格式）。
    const format = String(request.format ?? this.config.format ?? "mp3").trim().toLowerCase();
    if (!["mp3", "pcm", "ogg_opus"].includes(format)) throw new Error("音频格式只支持 mp3 / pcm / ogg_opus");
    const sampleRate = Number(request.sampleRate ?? this.config.sampleRate);
    const body: Record<string, unknown> = {
      text,
      model_id: request.model || this.config.modelId?.trim() || "doubao-seed-tts-3.0",
      language_code: this.config.languageCode?.trim() || "auto",
      output_format: { format, ...(Number.isFinite(sampleRate) && sampleRate > 0 ? { sample_rate: sampleRate } : {}) },
      voice_settings: {
        ...(typeof request.speed === "number" && request.speed > 0 ? { speed: request.speed } : {}),
        ...(typeof request.volume === "number" && request.volume > 0 ? { volume: request.volume } : {}),
        ...(typeof request.pitch === "number" ? { pitch: Math.max(-12, Math.min(12, Math.round(request.pitch))) } : {}),
      },
    };
    // ACT: 单句 30 秒超时按 310 规格；失败重试与逐句缓存由上层按句编排。
    const timeout = AbortSignal.timeout(30000);
    const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout;
    const response = await this.tool.fetch(baseUrl + "/api/v3/text-to-speech/" + encodeURIComponent(voiceId) + "/streaming", {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json",
        "X-Request-Id": "lumo-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8) },
      body: JSON.stringify(body),
      signal,
    });
    const raw = await response.text();
    // 失败时正文也是 JSONL 里的一行 error 事件，先解析再决定。
    if (!response.ok) {
      const first = raw.split("\\n").find(line => line.trim());
      let detail = "HTTP " + response.status;
      try { const parsed = JSON.parse(first || "{}"); detail = parsed?.error?.message || detail; } catch { /* 保留状态码 */ }
      console.error("[doubaoAudio] 语音合成失败（原始）：", detail);
      throw new Error(readableError(detail));
    }
    const chunks: Uint8Array[] = [];
    for (const line of raw.split("\\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let event: { event?: string; audio?: string; error?: { message?: string } };
      try { event = JSON.parse(trimmed); } catch { continue; }
      if (event.event === "error") {
        const detail = event.error?.message || "上游返回错误";
        console.error("[doubaoAudio] 语音合成失败（原始）：", detail);
        throw new Error(readableError(detail));
      }
      if (event.event === "audio" && typeof event.audio === "string" && event.audio) chunks.push(toBytes(event.audio));
      if (event.event === "final" && chunks.length) break;
    }
    if (!chunks.length) throw new Error("语音合成未返回音频");
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
    // ACT(task-89)：上游 pcm 是裸数据（无 WAV 头），直接存 .wav 会「Invalid data」——这里按 s16le 单声道补 RIFF 头，
    // 让无损格式真正可播（ffmpeg/剪辑台都按 WAV 读）。采样率取本次请求值，缺省 24000。
    let audio = merged;
    if (format === "pcm") {
      const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24000;
      const dataSize = merged.length;
      const header = new Uint8Array(44);
      const view = new DataView(header.buffer);
      const write = (offset: number, text: string) => { for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index)); };
      write(0, "RIFF");
      view.setUint32(4, 36 + dataSize, true);
      write(8, "WAVE");
      write(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);      // PCM
      view.setUint16(22, 1, true);      // 单声道
      view.setUint32(24, rate, true);
      view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true);      // block align
      view.setUint16(34, 16, true);     // 16 bit
      write(36, "data");
      view.setUint32(40, dataSize, true);
      audio = new Uint8Array(44 + dataSize);
      audio.set(header, 0);
      audio.set(merged, 44);
    }
    const mimeType = format === "mp3" ? "audio/mpeg" : format === "ogg_opus" ? "audio/ogg" : "audio/wav";
    return [{ mediaType: "audio", type: "base64", data: toBase64(audio), mimeType }];
  },
};
`;
