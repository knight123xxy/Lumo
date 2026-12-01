# 305 共用帧级渲染计划

歌词 MV 的 `preview`、`editScene`、`export` 和 `getVersion` 返回 `renderPlan`。计划和歌词工程版本一起保存。旧版本可继续读取，可能缺少 `renderPlan`。科普将沿用相同的结构。

| 字段 | 含义 |
|---|---|
| `schemaVersion`、`versionId`、`source` | 契约版本、工程版本 ID、工作流类型。场景回跳使用 `source`、`versionId` 和 `sceneId`。 |
| `fps`、`width`、`height`、`durationFrames` | 成片规格。首版为 30 fps，画幅以计划字段为准。 |
| `video[]` | 镜头区间、稳定 `sceneId`、内容指纹 `sceneRevision`、状态和可用视频的 `asset`。`sourceInFrame` 表示素材内的起点。 |
| `subtitles[]` | 字幕区间、关联镜头、文字和呈现方式。MV 的 `burnedIn` 已显示在成片中，编辑器可用这些数据定位，播放时无需二次叠加。 |
| `audio[]` | 分轨区间、项目相对路径、音频角色和源素材毫秒起点 `sourceInMs`。 |
| `output` | MP4、H.264、AAC。 |

时间线使用左闭右开区间 `[fromFrame, toFrame)`。毫秒边界按 `ceil(ms × fps / 1000)` 转帧，相邻镜头共用切点，短于一帧且未遇到采样点的镜头不进入帧级计划。首版采用硬切。MV 的 `video[].asset` 暂引用合成 MP4 的区间，入视频轨时应忽略其内嵌声音，使用 `audio[]` 的原曲轨。

预览仍取选段起始最多 12 秒。新版保存完整选段的镜头快照，导出按该快照扩展计划。修改一句歌词会保留镜头 ID，更新该镜的内容指纹。画面缓存沿用现有的样式与文字键。旧工程仍使用原有兼容路径。

计划中的视频帧数向上取整，最终视频可能比原曲选段长不到一帧。原曲仍按所选毫秒范围裁切。
