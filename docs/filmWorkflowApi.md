# 299／303 知识讲解工作台接口

所有操作使用 `POST /api/filmWorkflow/<操作>`，沿用工作区请求头 `x-lumo-workspace: 1`、同源校验和 `{ code, data, message }` 响应。请求均包含当前项目的绝对 `directory`。项目内媒体统一使用相对路径，时间以毫秒计。

| 操作 | 追加请求字段 | 成功响应 `data` |
|---|---|---|
| `get` | 无 | 当前工程及 `proposalRevision`。首次读取空工程时不落盘。 |
| `topics` | 可选 `domain` | `topics` 和推荐来源 `source`。当前为内置候选。 |
| `styles` | 无 | `styles`，每项包含配色、字体、质感、动效和文字样例。 |
| `save` | 可选 `plan`、`sources`、`facts`、`script`、`style`、`shots` 和 `stages` | 保存后的工程及 `proposalRevision`。省略字段沿用原值，传入数组会替换对应数组。 |
| `draftShots` | `styleId` | `style`、`shots`。使用已保存的逐句脚本和目标时长。审阅后用 `save` 保存。 |
| `confirmProposal` | `proposalRevision` | 工程及确认后的 `confirmedProposal`。提交用户刚审阅的版本号。镜头须连续覆盖成片时长，每句脚本须关联至少一镜。 |
| `renderShot` | `shotId` | `shotId`、`output`、`attempt`。生成样片前先渲染代表镜头。 |
| `sample` | `shotIds`（1–6 个，按播放顺序传入）、可选 `narrationPaths` | `output`、`shotIds`、`durationMs`。生成新版后需重新确认，工程会清除当前整片引用。 |
| `confirmSample` | 当前样片的 `output` | 工程，含 `sample.confirmedAt`。 |
| `resumeShots` | 当前已确认样片的 `output` | `reused` 和 `rendered` 两组镜头 ID。每镜结束后单独保存。 |
| `export` | 当前已确认样片的 `output`、可选 `narrationPaths` | `output`、`shotIds`、`durationMs`。工程的 `export` 保存成片引用、实际使用的旁白路径和 `clips`。每项记录镜头 ID、成片起止时间、实际使用的镜头视频及可选旁白。旧工程可能尚无 `clips`。 |

先保存脚本、资料、风格和分镜，再展示当前方案。确认成功后可渲染代表镜头并合成样片。用户确认样片后调用 `resumeShots`，然后调用 `export`。工作台可在续跑期间读取 `get`。`activeRenders` 列出当前方案正在制作的镜头，`renders` 保留已保存的成功和失败记录。制作中状态随请求结束而清除，同一镜头重复发起制作会返回 `409`。遇到失败后可用当前确认样片再次续跑，已有可用镜头会复用。

界面用 `get` 读回 `confirmedProposal`、`sample`、`renders` 和 `export`。方案内容变化后需重新确认新的 `proposalRevision`。受影响镜头需要重渲，涉及样片的变动需要重生成和确认样片。遇到 `409` 先重新读取工程并展示接口返回的原因。脚本引用的待核实数字会使方案确认返回 `422`。缺少 FFmpeg 返回 `424`。

镜头、样片和整片沿用 `plan.ratio`。横屏输出 1920×1080，竖屏输出 1080×1920。旧镜头记录缺少画幅字段时按横屏处理，竖屏工程需要重新渲染这些镜头。

镜头配音使用 `narrate`，显式传 `providerId`、`modelId`、`voice` 和可选 `shotIds`。接口按脚本旁白逐镜生成，结果写入工程的 `narrations`，合成时优先使用。该操作会调用用户已配置的语音模型并计入算力，只在用户明确要求配音时调用；未配置供应商 API Key 时返回 `400`，方案未确认返回 `409`。

`narrationPaths` 是镜头 ID 到项目内音频相对路径的映射，如 `{"shot-1":"assets/narration.aiff"}`。样片中已确认的旁白沿用，其他镜头可在整片导出时补充。无旁白的时段使用静音。当前接口使用项目内已有旁白文件。

镜头可用 `sound` 指定项目内音效：`path` 为相对路径，`atMs` 为相对该镜起点的落点，必须小于镜头时长。落点越界时方案确认和合成均返回 `422`。音效与旁白同时存在时混音，并限制峰值。导出工程的 `export.clips[].effect` 记录本次使用的音效与落点。
