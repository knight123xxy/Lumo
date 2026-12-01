# 知识讲解成片验收样本

299／303 知识讲解流水线在 dev2 工作树跑通后的产物，均由 `apps/server/src/utils/filmWorkflow` 的接口经真实 HTTP 请求生成，画面和声音全部由代码渲染与 FFmpeg 合成，视频生成模型调用数为 0。

| 文件 | 题目 | 画幅 | 时长 | 说明 |
|---|---|---|---|---|
| `lightning-16x9.mp4` | 闪电离你有多远？ | 1920×1080 | 24 秒 | 自带题目路径，剪纸科普风格，四镜 |
| `moon-9x16.mp4` | 月亮离我们到底多远？ | 1080×1920 | 18 秒 | 空题推荐路径，暗金数据风格，三镜竖屏 |

`lightning-project.json`、`moon-project.json` 是对应工程文件，包含计划、来源、事实卡、脚本、风格卡、镜头和成片逐镜来源，可重开继续编辑。

## 复现方式

1. 在 `apps/server` 运行 `bun run routes` 与 `bun run typecheck`。
2. 以临时数据目录启动服务，逐项调用 `POST /api/filmWorkflow/*`：`save` → `styles` → `draftShots` → `confirmProposal` → `renderShot` → `sample` → `confirmSample` → `resumeShots` → `export`。
3. 旁白使用项目内已有音频（如 `samples/lightning-paper/rain-and-thunder.wav`）。样片已确认镜头的旁白在整片导出时不可替换，其余镜头可在导出时补充。

接口字段与状态流转见 `docs/filmWorkflowApi.md`。

## 已知限制

- 旁白来自项目内已有音频文件；自动配音接口需要用户已配置语音供应商 API Key。
- 镜头配方目前是四种可运行版式，复杂动效未做。
- 空题推荐来自内置候选列表，不是模型实时生成。