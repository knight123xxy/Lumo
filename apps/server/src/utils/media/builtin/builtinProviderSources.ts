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

const videoPrices: Record<string, { byResolution: Record<string, string>; unit: string; discount: string }> = {
  "seedance-2.0-second": { byResolution: { "480p": "¥0.20", "720p": "¥0.40", "1080p": "¥0.95" }, unit: "/秒", discount: "官方4.0折" },
  "seedance-2.5-second": { byResolution: { "480p": "¥0.35", "720p": "¥0.60", "1080p": "¥1.70" }, unit: "/秒", discount: "官方4.0折" },
  "MiniMax-H3-X3": { byResolution: { "480p": "¥0.60", "720p": "¥0.73", "1080p": "¥0.85" }, unit: "/秒", discount: "官方4.9折" },
  "seedance-2.0-call": { byResolution: { "720p": "¥1.50" }, unit: "/次", discount: "" },
  "seedance-2.5-call": { byResolution: { "720p": "¥2.50" }, unit: "/次", discount: "" },
};

const imagePrices: Record<string, { price: string; discount: string }> = {
  "gpt-image-2.5": { price: "¥0.019/张", discount: "官方0.7折" },
  "gpt-image-2.6": { price: "¥0.029/张", discount: "官方1.0折" },
  "qwen-image-plus": { price: "¥0.25/张", discount: "" },
};

export default {
  id: "ideamine",
  label: "算力汇",
  version: "1.1.0",
  readme: "算力汇（api.ideamine.cn）OpenAI 兼容服务：Seedance 视频、gpt-image 图片。参考图需使用可公开读取的 URL。 [去注册](https://api.ideamine.cn/register) · [去充值](https://api.ideamine.cn/topup)",
  rules: [
    { type: "input", field: "apiUrl", title: "服务地址", value: "https://api.ideamine.cn/v1", props: { placeholder: "https://api.ideamine.cn/v1" } },
    { type: "input", field: "apiKey", title: "API Key", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
  ],
  models: [
    { id: "seedance-2.0-second", label: "Seedance 2.0（按秒）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "seedance-2.5-second", label: "Seedance 2.5（按秒）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "MiniMax-H3-X3", label: "MiniMax H3 X3", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["480p", "720p", "1080p"] }] },
    { id: "seedance-2.0-call", label: "Seedance 2.0（按次）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["720p"] }] },
    { id: "seedance-2.5-call", label: "Seedance 2.5（按次）", type: "video", mode: ["text", "singleImage"], durationResolutionMap: [{ duration: [5, 10], resolution: ["720p"] }] },
    { id: "gpt-image-2.5", label: "GPT Image 2.5", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "gpt-image-2.6", label: "GPT Image 2.6", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
    { id: "qwen-image-plus", label: "Qwen Image Plus", type: "image", mode: ["text"], imageSizes: ["1024x1024"], imageRatios: ["1:1"] },
  ],
  async getPrice(this: Context, request: { type: string; model: string; resolution?: string }): Promise<{ price: string; tips: string } | null> {
    if (request.type === "video") {
      const p = videoPrices[request.model];
      if (!p) return null;
      const unitPrice = p.byResolution[request.resolution || "720p"] || Object.values(p.byResolution)[0];
      return { price: unitPrice + p.unit, tips: p.discount || "按实际用量结算" };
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
      body: JSON.stringify({ model: request.model, prompt: request.prompt, n: request.n ?? 1, size: request.size ?? "1024x1024" }),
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
    if (!create.ok) throw new Error("视频任务提交失败，HTTP " + create.status);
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

export const ideamineTextProviderSource = `export default {
  id: "ideamineText",
  label: "算力汇（文本）",
  version: "1.0.0",
  readme: "算力汇（api.ideamine.cn）OpenAI 兼容文本模型。 [去注册](https://api.ideamine.cn/register) · [去充值](https://api.ideamine.cn/topup)",
  apiUrl: "https://api.ideamine.cn/v1",
  protocol: "openai-completions",
  rules: [
    { type: "input", field: "apiKey", title: "API Key", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
  ],
  models: [
    { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", type: "text" },
    { id: "deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017", type: "text" },
    { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", type: "text" },
    { id: "glm-5.3", label: "GLM 5.3", type: "text" },
    { id: "glm-5.3-flash", label: "GLM 5.3 Flash", type: "text" },
    { id: "kimi-k3", label: "Kimi K3", type: "text" },
    { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro", type: "text" },
    { id: "qwen3.8-flash", label: "Qwen 3.8 Flash", type: "text" },
    { id: "qwen3.8-max", label: "Qwen 3.8 Max", type: "text" },
    { id: "qwen4-max", label: "Qwen 4 Max", type: "text" },
    { id: "mimo-v2.6-flash", label: "MiMo V2.6 Flash", type: "text" },
    { id: "mimo-v2.6-pro", label: "MiMo V2.6 Pro", type: "text" },
    { id: "MiniMax-M3", label: "MiniMax M3", type: "text" },
    { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash", type: "text" },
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
  { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash" },
  { id: "deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017" },
  { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro" },
  { id: "glm-5.3", label: "GLM 5.3" },
  { id: "glm-5.3-flash", label: "GLM 5.3 Flash" },
  { id: "kimi-k3", label: "Kimi K3" },
  { id: "kimi-k3.1-pro", label: "Kimi K3.1 Pro" },
  { id: "qwen3.8-flash", label: "Qwen 3.8 Flash" },
  { id: "qwen3.8-max", label: "Qwen 3.8 Max" },
  { id: "qwen4-max", label: "Qwen 4 Max" },
  { id: "mimo-v2.6-flash", label: "MiMo V2.6 Flash" },
  { id: "mimo-v2.6-pro", label: "MiMo V2.6 Pro" },
  { id: "MiniMax-M3", label: "MiniMax M3" },
  { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash" },
];

export const ideamineTextAiProvider = {
  id: "ideamineText",
  label: "算力汇",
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

// 豆包语音合成（火山引擎语音技术 v1）。鉴权是 Access Token，另需控制台的应用 APP ID。
// 实测：只给 token 时接口回 「Missing required: app.appid」，说明 token 形态正确、缺 appid。
export const doubaoAudioProviderSource = `type MediaAsset = { mediaType: "audio"; type: "base64"; data: string; mimeType: string };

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
  config: { apiKey?: string; apiUrl?: string; appId?: string; cluster?: string; voiceType?: string; pricePerKChar?: string };
  signal?: AbortSignal;
  tool: { fetch: typeof fetch };
};

export default {
  id: "doubaoAudio",
  label: "豆包语音合成",
  version: "1.0.0",
  readme: "豆包（火山引擎语音技术 v1）语音合成：逐句合成中文配音。需要控制台的 APP ID 与 Access Token；音色填 voice_type，例如从控制台复制的音色 ID。单句超时 30 秒。",
  rules: [
    { type: "input", field: "apiUrl", title: "服务地址", value: "https://openspeech.bytedance.com", props: { placeholder: "https://openspeech.bytedance.com" } },
    { type: "input", field: "appId", title: "APP ID", value: "", props: { placeholder: "火山引擎控制台的应用 APP ID（数字）" } },
    { type: "input", field: "apiKey", title: "Access Token", value: "", props: { type: "password", showPassword: true, autocomplete: "off" } },
    { type: "input", field: "cluster", title: "集群", value: "volcano_tts", props: { placeholder: "volcano_tts" } },
    { type: "input", field: "voiceType", title: "默认音色 voice_type", value: "", props: { placeholder: "留空则必须在节点里选择音色" } },
    { type: "input", field: "pricePerKChar", title: "每千字符单价（元）", value: "", props: { placeholder: "留空则不显示报价" } },
  ],
  models: [{ id: "doubao-tts", label: "豆包语音合成", type: "audio" }],
  // ACT: 单价由配置提供，未配置时不给报价，避免编造上游价格。
  async getPrice(this: Context, request: AudioRequest) {
    const rate = Number(this.config.pricePerKChar);
    const chars = typeof request.text === "string" ? request.text.trim().length : 0;
    if (!Number.isFinite(rate) || rate <= 0 || !chars) return null;
    return { amount: Math.round(rate * chars / 1000 * 10000) / 10000, unit: "元" };
  },
  async generateAudio(this: Context, request: AudioRequest): Promise<MediaAsset[]> {
    this.signal?.throwIfAborted();
    const token = this.config.apiKey?.trim();
    if (!token) throw new Error("请填写 Access Token");
    const appId = this.config.appId?.trim();
    if (!appId) throw new Error("请填写 APP ID（火山引擎控制台 · 语音技术 · 应用管理）");
    const text = request.text?.trim();
    if (!text) throw new Error("请输入要合成的文本");
    const voiceType = (request.voice?.trim() || this.config.voiceType?.trim() || "");
    if (!voiceType) throw new Error("请选择音色，或在供应商设置里填写默认 voice_type");
    const baseUrl = (this.config.apiUrl?.trim() || "https://openspeech.bytedance.com").replace(/\\/+$/, "");
    const cluster = this.config.cluster?.trim() || "volcano_tts";
    const speed = typeof request.speed === "number" && request.speed > 0 ? request.speed : 1;
    // ACT: 单句 30 秒超时按 310 规格；失败重试与逐句缓存由上层按句编排。
    const timeout = AbortSignal.timeout(30000);
    const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout;
    const response = await this.tool.fetch(baseUrl + "/api/v1/tts", {
      method: "POST",
      headers: { Authorization: "Bearer;" + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        app: { appid: appId, token, cluster },
        user: { uid: "lumo" },
        audio: { voice_type: voiceType, encoding: "mp3", speed_ratio: Math.round(speed * 100) / 100 },
        request: { reqid: "lumo-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8), text, operation: "query" },
      }),
      signal,
    });
    // ACT: 上游失败时把它的 message 透出来，否则只剩一个 HTTP 状态码，排查 APP ID / 音色很费劲。
    const body = await response.json().catch(() => ({})) as { code?: number; message?: string; data?: string };
    if (!response.ok || (body.code && body.code !== 3000)) {
      throw new Error("语音合成失败：" + (body.message || ("HTTP " + response.status)));
    }
    if (body.code !== 3000 || typeof body.data !== "string" || !body.data) {
      throw new Error("语音合成失败：" + (body.message || ("code " + String(body.code))));
    }
    return [{ mediaType: "audio", type: "base64", data: body.data, mimeType: "audio/mpeg" }];
  },
};
`;
