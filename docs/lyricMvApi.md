# 301 歌词 MV 歌曲分析接口

`POST /api/lyricMv/analyze` 沿用工作区鉴权。请求字段为 `directory`（项目绝对目录）、`audioPath`（项目内音频相对路径）、可选 `lrcPath`（项目内 LRC 相对路径）和可选 `range: { startMs, endMs }`。

成功响应的 `data` 返回音频与 LRC 引用、`durationMs`、`range`、`rangeSource`、`lyricsStatus`、`offsetMs` 与 `cues`。所有时间均为原曲毫秒，`endMs` 为区间结束边界。`rangeSource` 为 `custom` 或 `suggested`。推荐段使用第一条之后仍有至少 12 秒的歌词起点，回退到原曲开头。界面显示「推荐片段」。

每条歌词为 `{ startMs, endMs, text }`。同时支持同一行的多个时间戳，应用 LRC 偏移并将时间限制在歌曲内。空歌词行可结束前一条字幕。返回的歌词覆盖原曲，自选区间用于确认和试听。

可用 `timedLyrics` 传入 1–200 条 `{ startMs, endMs, text }`，作为 LRC 的替代输入。区间使用原曲毫秒，须在歌曲内且互不重叠。两种歌词来源同时传入会返回 400。两者都省略时返回 `lyricsStatus: "missing"` 和空数组。选段无效返回 400，LRC 无可用时间戳或媒体无法读取返回 422，缺少媒体工具返回 424，探测超时返回 504。

## 创意方案

`POST /api/lyricMv/propose` 接收相同的项目及素材字段，`range` 必填。可传 `style`（`pixel`、`paper`、`editorial` 或 `neon`）和非负整数 `round`。默认返回四种视觉方向。指定风格时返回该风格的四个处理方式。`round` 用于轮换内置处理方式，同风格四案会调整展示顺序。

响应附加 `plans`，每案含 `id`、`style`、`name`、`treatment`、`description` 和 `example`。四案共用所选范围内第一条相交歌词，`example` 的起止时间裁切到选段内。没有相交歌词时返回选段时间，省略 `text`。当前产物为内置方案文本，用于选择与渲染。

## 有声预览

`POST /api/lyricMv/preview` 接收 `directory`、`audioPath`、可选 `lrcPath`、必填 `range`，以及选中方案的 `style` 和 `treatment`（0–3）。预览从所选原曲起点开始，最多渲染 12 秒。歌词按原曲毫秒匹配，画面在歌词变化时切换，所选风格决定字体、色板和边框。无 LRC 时可渲染原声及风格背景。

成功返回 `versionId`、项目内 `output`（H.264/AAC MP4 相对路径）、实际渲染的原曲 `range` 和 `durationMs`。`selection` 保留完整选段，`projectPath` 指向本次预览版本的记录。调用方可用现有工作区素材读取接口播放。

`scenes` 包含歌词场景和无歌词间隔。每个场景保存 `id`、相对预览起点的 `startMs` 和 `endMs`、原曲时码 `sourceStartMs` 和 `sourceEndMs`，以及 `text`。保存 `versionId` 后，重开项目可用 `POST /api/lyricMv/getVersion` 传入 `{ directory, versionId }` 读回原版本。

## 编辑场景

`POST /api/lyricMv/editScene` 接收 `{ directory, versionId, sceneId, text }`。`text` 最多 2000 字符，传空字符串可清除该场景歌词。成功返回同结构的新预览版本，`parentVersionId` 指向编辑前的版本。两版均可独立读回。场景 ID、时码、音轨和其余歌词沿用源版本。编辑时按版式和歌词复用项目内已有的场景画面。只为缺少可用缓存的画面抓图，再按当前版本的完整区间编码新 MP4。未知场景返回 404。

## 完整选段导出

`POST /api/lyricMv/export` 接收 `{ directory, versionId }`，从指定版本导出其 `selection` 覆盖的完整原曲区间。预览内的场景修改随版本保留，预览之后的场景从原始 LRC 或版本保存的 `timedLyrics` 补齐。成功返回 `kind: "export"` 的新版本，包含项目内 H.264/AAC MP4 路径和可重开的场景记录。原预览仍可按其版本 ID 读取。
