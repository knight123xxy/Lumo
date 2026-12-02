# 305 共用帧级渲染计划

歌词 MV 的 `preview`、`editScene`、`export` 和 `getVersion` 返回 `renderPlan`。计划和歌词工程版本一起保存。旧版本可继续读取，可能缺少 `renderPlan`。科普的 `get` 返回当前方案的 `renderPlan`，其中 `versionId` 对应 `proposalRevision`。镜头制作状态随工程读取更新。`sample` 和 `export` 使用各自的产物 ID，返回本次合成使用的 `renderPlan`，可从 `get` 的 `sample.renderPlan` 和 `export.renderPlan` 读回。新生成的科普产物可通过 `POST /api/filmWorkflow/getVersion`（`directory`、`versionId`）读回当时的渲染计划、分镜、脚本、风格及相关事实卡和来源。旧版本快照可能缺少 `facts` 和 `sources`。用 `sceneId` 在 `shots` 中定位原镜头。回跳须使用样片或整片的产物 UUID。当前草稿的 `proposalRevision` 用于确认和查询进度。早期产物保留原有路径字段，缺少版本快照时读取接口返回 `404`。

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

科普的画面轨引用无声单镜文件，素材起点为 0。新单镜的素材帧数按镜头时长向上取整，可覆盖整片原时码和样片重排后的帧区间。合成按计划裁切，不足一帧的旧素材仍可补齐末帧。样片按所选镜头顺序从第 0 帧拼接，整片沿用工程时间轴。旁白与音效在各镜头内裁切，音效起点向上对齐帧边界。草稿计划的 `audio[]` 结尾表示镜头内可用上限。新版样片和成片会探测素材时长，将分轨交接区间裁到素材可用的整帧范围。短于一帧的素材保留一个入轨帧，播放仍以源文件的实际时长为准。早期归档仍可能记录镜头内的可用上限。`getVersion` 在 FFmpeg 可用且素材可读时会按实长收窄返回区间，保留磁盘中的归档内容。

科普 `save` 返回 `invalidatedShotIds` 和 `invalidatedNarrationShotIds`。事实卡变化沿脚本的 `factIds` 和镜头的 `lineIds` 找到受影响的镜头，使旧画面与配音引用失效。关联的屏显文字、镜头参数和口播文案由编辑者或 Agent 在同一次修订中更新，再确认新方案。未引用该事实的镜头可沿用原素材。

服务端的歌词 MV 和科普镜头共用 `executeSceneRender`，由它调度 Chrome 取帧和 FFmpeg 编码。各题材提供场景绘制回调，MV 沿用歌词画面缓存。歌词 MV 的预览及导出、科普样片及整片均调用 `executeRenderPlan`。执行器从帧级计划读取音轨源起点、裁切区间和落点。歌词 MV 传入场景帧流，科普合成复用已经渲染的镜头文件，按计划硬切拼接。整片导出沿用已确认样片计划中的镜头素材。若对应渲染记录不可用，需要重新生成并确认样片。早期无渲染计划的样片沿用现有镜头选取规则。
