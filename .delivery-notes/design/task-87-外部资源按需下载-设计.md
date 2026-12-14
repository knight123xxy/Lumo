# task-87 设计：外部资源按需下载（不静默、可续传、可校验、可回滚）

> 状态：**待 Lead 审核**（本文只做设计，无代码改动）
> 关联：P0-3 真 ASR（whisper 模型）作为第一个落地案例；产品原话「用户要用这个功能了，使用之前判断一下，没有就去下载对应资源」。

## 1. 目标与非目标

**目标**
- 能力依赖的大体积外部资源（模型、二进制、素材包）在**首次使用该能力时**按需获取，不随安装包分发。
- 全程**用户可见、可控**：大小/来源/许可、进度、取消、断点续传、校验、删除、回滚。
- 作为 ASR 的承载：机制跑通即同时交付真 ASR（逐字时间轴）。

**非目标（本期不做）**
- 不做自动更新轮询（手动「检查更新」即可）；不做 P2P/多源镜像切换；不做后台静默预下载。
- 不复用插件市场（nodes/tools/skills）的安装通道——那套是代码插件，资源是二进制/模型，需独立目录、校验与版本策略。

## 2. 概念模型

```
ResourceManifest          内置清单（随包，代码里定义，不在运行时从网络取）
  id            稳定标识，如 asr-whisper-model-small
  name/label    展示名
  kind          model | binary | archive | data
  version       语义版本，如 1.0.0
  size          字节（用于确认弹窗与磁盘检查）
  sha256        固定校验值（清单内置，绝不采用服务端返回的 hash）
  url           下载地址（必须 https，主机需在允许清单）
  license/homepage/description
  platform?     darwin-x64 / darwin-arm64 / win32-x64 / linux-x64（二进制类必填）
  dependsOn?    资源依赖（如模型依赖 whisper-cli 二进制）

InstalledLayout（数据目录）
  data/resources/
  ├── registry.json                     已装清单 + active 指针（原子写）
  ├── asr-whisper-model-small@1.0.0/    版本化目录（多版本并存）
  │   ├── payload/                      文件本体（或解压产物）
  │   └── install.json                  { id, version, sha256, size, installedAt, sourceUrl, license }
  └── asr-whisper-model-small@0.9.0/    （回滚目标）
```

**状态机**：`missing → checking → awaiting-confirm → downloading → verifying → installing → installed`；任一步失败 → `failed(原因)`，`payload` 与 `.part` 清理策略见 §6；取消 → `cancelled`（保留 `.part` 供续传）。

**启用 ≠ 下载**：插件/能力可启用，资源仍可为 missing；只有**执行到该能力**才触发检查与确认（约束 6）。

## 3. 服务端 API（新增 `routes/resources/*`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/resources/list` | 合并「内置清单 + 已装状态」→ `{ id, label, kind, version, size, license, installed, installedVersion, active, updateAvailable }` |
| POST | `/api/resources/download` | `{ id, version }` 启动下载；**只接受已在内置清单中的条目**，返回 taskId；同一资源并发锁 |
| GET | `/api/resources/status?taskId=` | `{ state, receivedBytes, totalBytes, speed, resumed, error? }`（前端 500ms 轮询；后续可升级 SSE） |
| POST | `/api/resources/cancel` | `{ taskId }` → abort，保留 `.part` |
| POST | `/api/resources/activate` | `{ id, version }` 切换 active（回滚） |
| DELETE | `/api/resources/{id}@/{version}` | 删除指定版本（active 版本需先切换；删除前二次确认） |

**下载器（`utils/resources/downloader.ts`）**
1. HTTP Range 续传：已有 `<file>.part` 时带 `Range: bytes=N-`；服务端不回 206 → 丢弃 `.part` 重下（记录 `resumed=false`）。
2. 目标写入 `data/resources/.tmp/<id>@<version>/payload.part`（先写临时区，成功后原子 `rename` 到版本目录）。
3. 流式 sha256：边写边算，完成后与清单 sha256 比对；**不一致直接删除 payload + .part**，状态 failed「校验失败（文件可能不完整或被篡改）」。
4. 进度：每 200ms 上报 `{receivedBytes,totalBytes,speed}`；总大小以响应 content-length 或清单 size 为准（取二者一致性校验）。
5. 取消：AbortController；进程退出时保留 `.part` 与 registry 中 `incomplete` 标记，**重启后不自动续下载**（用户再次触发时续传）。
6. 磁盘：开始前检查剩余空间 ≥ size × 1.2 + 200MB；不足返回可读错误。
7. 解压（archive 类）：仅支持 zip/tar.zst；逐条目校验：拒绝 `..`、绝对路径、符号链接、>1000 个条目、解压总量 > 声明 size × 1.2；解压到临时目录后原子安装。

**安全**
- 仅 https；host 允许清单（默认：自有域名 + `huggingface.co` / `cdn-lfs.huggingface.co` / `hf-mirror.com` / `github.com` / `objects.githubusercontent.com`；可用 `LUMO_RESOURCE_HOSTS` 覆盖，**只允许追加，不允许放开任意域名**）。
- 禁止内网/本机地址、重定向 ≤3 跳且目标仍在允许清单内（复用 task-86 的 SSRF 防护实现，抽成 `utils/net/safeFetch.ts` 共用）。
- URL 与 sha256 **只能来自内置清单**；请求体不接受任意 URL（防止把资源机制变成下载器）。
- registry.json / install.json 写入走原子写；资源目录固定、不拼接用户输入。

## 4. 前端 UI

**A. 触发时确认（核心：绝不静默）**
- 能力入口预检：ASR/看图等按钮或工具结果里 `status:"resource_missing"` → 弹**通用资源确认框**：
  ```
  需要下载「Whisper 语音模型（small）」
  大小 181 MB · 来源 huggingface.co · 许可 MIT
  [下载并使用]  [取消]
  ```
  下载中显示进度条 + 速度 + 「取消」（取消后保留已下载部分，下次续传）。
- **工具侧不发起下载**：工具只返回结构化缺资源错误 + 该资源的展示信息，由界面弹确认框（约束 6）。

**B. 设置 → 外部资源**
表格：名称 | 版本 | 大小 | 来源/许可 | 状态（已装/未装/可更新）| 操作（下载/更新/切换版本/删除）。删除或下载中不允许切换工作区导致状态丢失（任务挂 server 侧，前端重连可查）。

## 5. 工具/能力集成（以 ASR 为例）

- 工具 `transcribeAudioToWords({ mediaPath | clipId })`：
  1. `checkResources(["asr-whisper-cli","asr-whisper-model-small"])`
  2. 缺失 → 返回 `{ status:"resource_missing", resources:[{id,label,size,license,host}], hint:"请在确认框中允许下载，或用设置→外部资源手动下载" }`（不抛裸错、不崩）
  3. 齐全 → 调本地 `whisper-cli -m <model> -f <wav> --output-json --word-th
     imestamps` → 解析逐字时间轴 → 写 `assets/transcripts/<name>.json` + `.srt`，返回路径给字幕轨/Agent 使用。
- 音频预处理：ffmpeg 统一转 16kHz mono wav（现有 workspace ffmpeg 能力）。
- **首个 MVP 资源**（建议）：`whisper.cpp` 的 `ggml-small-q5_1.bin`（约 181MB，MIT/多语言，word timestamps 支持好）；若担心国内网络，MVP 先用 `ggml-tiny`（~75MB）验证链路，再换 small。二进制 `whisper-cli` 按平台/架构各一条 manifest（~3-6MB，静态构建）。

## 6. 失败与恢复矩阵

| 场景 | 行为 |
|---|---|
| 用户取消 | 状态 cancelled；保留 `.part`；再次触发续传 |
| 网络中断 | 保留 `.part`；下次触发 Range 续传；重试 3 次指数退避（同 task-86） |
| sha 校验失败 | 删除 payload/.part，failed「校验失败」，提示重试（不静默重试，防止反复消耗流量） |
| 磁盘不足 | 开始前拒绝，给出所需/可用空间 |
| 解压越界 | 拒绝并删除临时目录，failed「压缩包包含不安全路径」 |
| 进程重启 | 不自动续；registry 保留 incomplete 信息，UI 显示「已下载 X%」并提供继续 |

## 7. 版本与回滚

- 安装目录按 `<id>@<version>`；`registry.json.active[id] = version`。
- 升级 = 装新版本 → 校验成功后切换 active（旧版本保留，UI 可删）。
- 回滚 = `activate` 旧版本（无需重新下载）。
- 删除 = 只能删非 active；active 需先切换或明确确认「删除后该能力不可用」。

## 8. 验收标准（MVP）

1. **不静默**：首次使用 ASR → 必弹确认框（含大小/来源/许可）；未确认前无任何网络下载请求（抓包/日志证明）。
2. **全链路**：确认 → 下载（进度可见）→ sha256 校验 → 安装 → `transcribeAudioToWords` 出逐字 SRT。
3. **续传**：下载中断（kill 进程/断网）→ 再次触发从断点继续（日志显示 Range 与 `resumed=true`）。
4. **取消**：取消后状态 cancelled，`.part` 保留，可续传。
5. **校验失败**：篡改/截断文件 → 删除并报「校验失败」（测试用错误 sha256 的测试清单条目）。
6. **未安装时工具不崩**：直接调用 ASR 工具 → 返回 `resource_missing` + 可操作提示。
7. **回滚**：装两个版本 → 切换 active → 工具使用旧版本成功。
8. 服务端 typecheck 0；现有工具（61 个）行为不变。

## 9. 需要 Lead/产品拍板的点

1. **资源清单来源**：内置在代码（安全、简单）✅ 建议；是否需要远端清单（可热更新资源版本）？我建议 **MVP 先内置**。
2. **下载源/镜像**：国内网络访问 huggingface 可能不稳。建议默认 `hf-mirror.com`（HF 官方镜像）或我们自己的 `app.lumoai.pro/resources` 反代；请给一个可长期用的域名。
3. **MVP 模型体积**：`ggml-tiny`(~75MB) 快速验证 vs `ggml-small-q5_1`(~181MB) 一步到位？建议 tiny 验证链路 + 同批支持 small 供用户选。
4. **是否允许用户自定义外部资源 URL**（自托管镜像）：安全上不建议；如需要，仅允许"完整清单文件导入 + sha256 固定"的高级模式。

## 10. 里程碑（预计 2-3 天 MVP）

- D1：manifest + registry + downloader（Range/续传/校验/取消/进度/磁盘检查）+ `/api/resources/*` + 自测脚本
- D2：前端「外部资源」列表 + 通用确认框 + 进度/取消；错误态与恢复
- D3：ASR 工具接入（ffmpeg 转码 + whisper-cli + 逐字 JSON/SRT）+ 全链路验收 + 设计文档回填
