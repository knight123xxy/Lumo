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

## 仍待验收

B3 已用真实成片和受控回包验证抽帧、建议定位、越界重试与按版本归档；缺少模型凭据时返回 `unverified`。**真实视觉模型的成功回包尚未取得**。下一次验收在已有授权且支持 JPEG 输入的路由上，针对苏伊士版本请求 AI 审片；核对返回 `judgement.status: completed`，如有建议，检查抽样帧证据与镜头、半开帧段匹配，并读回相同报告。B5、桌面自然语言改镜及同包联合验收单独记录，不用服务端回执替代。
