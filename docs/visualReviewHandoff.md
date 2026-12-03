# 308 开发 2：图形、视觉导演和双轨审片交接

基线 `59deb43`，交付分支 `dev2/308-visual-review`。`candidate/308-joint @ 99fbff3` 未改动。P1 未完成验收继续跟踪 `tfjf29gr`，不计入本次交付。

## 合入顺序

1. `e8db182` → `7a2f3e0`：场景规格、通用组件与图形图层，无额外镜头卡依赖。
2. `728566e`：苏伊士蓝图路线对照、剪纸切口两案，显式标注真实地图、材质等缺口。
3. `56ff348` → `0348829` → `1da365d`：按成片版本归档双轨报告、程序审片本地可用、AI 审片支持已有模型路由。
4. `e9591a5` → `4d1e915` → `5498881`：单段节拍、场景能力和视觉锚点校验、图层显隐。

联合预检采用 `99fbff3 + 5498881` 的隔离合并快照。合并无冲突，重新生成路由后服务端类型检查通过。在这个快照上实际调用 HTTP，列出两种视觉方案，并对苏伊士 563 帧四镜样片生成每镜六项程序检查，报告按版本读回一致。

## 接口和验收样例

- `POST /api/filmWorkflow/visualDirections`：输入 `directory`，读取 `directions`、能力列表及 `proposalRevision`。选择后调用 `draftShots`（`visualDirector: true`、`styleId`），保存 `style`/`shots` 时带上 `expectedProposalRevision`，再用新版本确认。切换候选不改写脚本或事实卡。两案 `s3` 各 150 帧完整解码：[蓝图](<../../visual308.NssZNZ/blueprint.mp4>) · [剪纸](<../../visual308.NssZNZ/paper-cut.mp4>)。HTTP 修改 `s3` 后，`s1/s2/s4` 指纹与素材路径不变，前后归档各 563 帧完整解码。
- `POST /api/filmWorkflow/review`：输入 `directory`、`versionId`，需要 AI 时再传 `judgement: true` 和已授权路由的 `providerId`、`modelId`。通过 `getVersion` 读回同版本的 `review`。每项程序检查保留证据和状态，不能验证时不标通过。参见[隔离合并快照报告](<../../jointHttp308.Edt9RB/workspaces/suez/filmWorkflow/review-39f29794-09f2-41db-9728-68cbc711f3d5.json>)。
- 节拍成片证据：[96 BPM](<../../tempoAv308.Cw1YEp/bpm96.mp4>) 与 [120 BPM](<../../tempoAv308.Cw1YEp/bpm120.mp4>) 的显字和音效分别同落第 57、60 帧。程序轨另用明确画面切换验证了 [0 帧通过](<../../hitReview308.5gPKc1/report57.json>) 和 [5 帧偏差](<../../hitReview308.5gPKc1/report62.json>)。

## 工作台参考帧

两种方案的参考图均从已解码样片的镜内第 90 帧提取，分辨率为 1920 × 1080。[蓝图参考帧](<../../visualRefs308.SWhDPK/blueprint.png>) · [剪纸参考帧](<../../visualRefs308.SWhDPK/paper-cut.png>)

## 真实视觉模型审片结果

2026-12-04 用现有供应商 `ideamine` 的 `qwen3.8-flash` 对苏伊士归档 `39f29794` 发起真实 AI 审片（同一 `POST /api/filmWorkflow/review`，`judgement: true`）。实测 HTTP 200，`judgement.status = completed`，依据 6 张抽样画面给出 5 条建议，耗时约 70 秒。四条镜头的六项程序检查全部保留；建议分别落在 s1 两条、s2、s3、s4 各一条，帧段均在所属镜头区间内，属 `kind: judgement` 且未自动改动镜头。报告按版本保存，`getVersion` 读回与文件逐字段一致。

`qwen3.8-max` 首次尝试在内部 120 秒预算内未返回，记录为超时；换 `qwen3.8-flash` 后通过。这说明审片模型需在 120 秒内返回，较慢的视觉模型会以超时失败，需要更长预算时另行调整。

## 仍待验收

B3 的 AI 轨已取得真实视觉模型的成功回包与按版本读回（见上节）。剩余为工作台 B5 的呈现、桌面自然语言改镜，以及同包联合验收；这些不用服务端回执替代。
