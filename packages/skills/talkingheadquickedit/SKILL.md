---
name: talkingheadquickedit
description: 在当前项目的内置时间线内处理口播停顿、生成可编辑字幕并导出 MP4。适合已经导入口播视频的剪辑项目。
metadata:
  version: "1.0.0"
  displayName: 口播快剪
  author: Lumo
---

# 口播快剪

1. 调用 `readTimeline` 读取当前时间线，优先根据选区和用户描述定位口播片段。片段不明确时先询问。需要导出 MP4 时，工程须有可见的视频轨片段。
2. 对未裁切且未变速的口播片段，按用户要求调用 `tightenTimelineSpeech`。使用 `tighten` 缩短沉默，使用 `speedUp` 加速停顿。等待页面确认，保留原素材。他处片段位置保持原位。
3. 停顿处理结束后用同一片段 ID 调用 `subtitleTimelineSpeech`。此操作需要浏览器支持音频识别。字幕覆盖处理后的片段区间，整段文字可在字幕轨编辑。已有重叠字幕时请用户先核对。
4. 用户要求交付 MP4 时，调用 `exportTimelineMp4` 并等待页面确认。报告返回的项目相对路径和各步骤结果。用户取消或工具失败时说明当前进度，避免无条件重试。
