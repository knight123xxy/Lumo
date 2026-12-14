# lemo M5 机器可验留证（2026-12-15）

> 全部由 `lemoRender` 工具直接调用（不经 Agent），数据目录使用同版本安装产物
> （`lemo-engine@2.0.0` + `lemo-styles@2.0.0`，来自生产 URL 安装）。
> 本目录只留证据，未改代码。

## 汇总表

| # | 项 | 证据文件 | 结果 |
|---|---|---|---|
| 1 | 横版 16:9 / 3s | `source-horizontal.json` | ✅ 1920×1080 / 3.000s / h264+aac（见该 json 的 width/height 与下方 probe 同源） |
| 2 | **竖版 9:16 / 3s** | `vertical-1080x1920.mp4`（411KB）+ `probe-vertical-1080x1920.json` | ✅ **1080×1920 / 3.000s / h264+aac / 24fps** |
| 3 | 排队 | `queue.json` | ✅ first `position=0,ahead=0`；second **`position=1,ahead=1`**；两条均 `done` |
| 4 | 取消 | `cancel.json` | ✅ `cancelled`；取消前后 `pgrep -fl chrome-headless-shell` 均为空数组，**残留 0** |
| 5a | 缺资源 | `failure-resource-missing.json` | ✅ `resource_missing`，resources=`lemo-engine`,`lemo-styles` |
| 5b | 坏风格 | `failure-style-not-found.json` | ✅ `style_not_found`（含 12 个可用风格样例） |
| 5c | 坏工程 | `failure-project-invalid.json` | ✅ `project_invalid`（缺 `window.DUR`，渲染前返回） |

### 每条渲染的 `.source.json` 关键字段
| 文件 | mode | aspectRatio | durationSeconds | renderSeconds | reviewRounds | keptRound |
|---|---|---|---|---|---|---|
| `source-horizontal.json` | template | 16:9 | 3 | 36.3 | []（测试数据目录无视觉模型，评审跳过） | – |
| `source-vertical.json` | template | 9:16 | 3 | 25.8 | [] | – |
| `source-queue-first.json` | template | 16:9 | 3 | 25.6 | [] | – |
| `source-queue-second.json` | template | 16:9 | 3 | 22.8 | [] | – |

> 说明：本批留证用的数据目录**没有视觉模型配置**，所以 `reviewRounds` 为空、`phase` 会注明「自检不可用，未评分」；
> 评审与回退保护的行为证据见 `.delivery-notes/lemo-samples/README.md` 与提交 `b419cd1`（newsreel 47→33，keptRound=1）。
> 取消的任务不会产出 source.json（符合预期：取消即不落产物），因此第 4 项的实物证据是 `cancel.json` 的返回与进程快照。

## 复现命令

```bash
# 前置：数据目录里已安装 lemo-engine + lemo-styles（设置 → 外部资源）
cd .local/dev3P319
LUMO_DATA_DIR=<数据目录> NODE_ENV=production bun -e '
  const { createAgentTools } = await import("./apps/server/src/agent/tools/index.ts");
  const tools = await createAgentTools("/tmp/lumo-m5-ws", undefined, undefined, false);
  const render = tools.find(t => t.name === "lemoRender");
  const status = tools.find(t => t.name === "lemoRenderStatus");
  const out = await render.execute("h", { style: "art-deco", script: "NEW ARRIVAL", duration: 3, aspectRatio: "9:16", outputName: "my-vertical" });
  console.log(JSON.stringify(out.details));
  // 轮询 status.execute("w", { taskId: out.details.taskId }) 直到 done
'

# 竖版校验
ffprobe -v error -show_entries format=duration:stream=width,height,codec_name -of json <项目>/assets/lemo/my-vertical.mp4

# 取消残留检查
pgrep -fl chrome-headless-shell   # 取消后应为空

# 失败矩阵：空数据目录 → resource_missing；不存在的 style → style_not_found；
#          projectFiles 缺 window.DUR → project_invalid
```

## 原始返回样本（节选）
```json
// queue.json
{"enqueueResponses":{"first":{"position":0,"ahead":0},"second":{"position":1,"ahead":1}},
 "finalStates":{"first":"done","second":"done"}}

// cancel.json
{"cancelResponse":{"status":"cancelled"},"statusAfterCancel":{"state":"cancelled","phase":"已取消"},
 "chromeProcessesBefore":[],"chromeProcessesAfter":[],"chromeResidualCount":0}
```
