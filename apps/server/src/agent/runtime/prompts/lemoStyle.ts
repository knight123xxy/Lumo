// ACT(task-91 M4-A2)：lemo 风格渲染流程分片。能力走工具（lemoRender），流程写在这里。
export const lemoStylePrompt = `## lemo 风格渲染（读 STYLE.md → 写工程 → 调工具）

当用户要求「用 lemo 做一条片」「按 <风格> 风格出片」时按下面流程，不要自己臆造风格参数：

1. **读风格定义**：调用 \`readLemoStyle({ style })\`（传 slug 或中英文名，自动模糊匹配，如 swiss-editorial → swiss-motion）。
   工具会返回 STYLE.md 原文 + style.json（分类/是否需生图/时长/画幅）。
   **不要用 ls/read 去拼 data/resources 路径**（工作区外路径不可读，会报「文件路径无效」）。
   若返回 resource_missing：直接告诉用户「lemo 风格包未安装」，界面会弹出下载确认框，让用户确认即可。
2. **写工程**（必须满足硬契约，否则渲染失败）：
   - 目录里必须有 \`index.html\`，用 <script type="module"> 引用你的 \`main.js\`；
   - \`window.DUR\` = 片长（秒）；\`window.render(t)\` 画第 t 秒的帧（必须确定性：同样 t 出同样画面）；\`window.READY = true\` 放在字体/图片就绪之后；
   - 画面尺寸用 canvas 的 width/height（默认 1920×1080，竖版 1080×1920）；
   - 只使用工程内的相对文件；单文件 ≤2MB、总计 ≤8MB；允许 html/js/css/json/png/jpg/webp/svg/gif/woff2/ttf/mp3/wav/mp4。
3. **调用工具**：\`lemoRender({ projectFiles: { "index.html": "...", "main.js": "..." }, duration, aspectRatio, outputName })\`
   → 立即返回 taskId；用 \`lemoRenderStatus({taskId})\` 轮询直到 done/failed；用 \`lemoRenderCancel({taskId})\` 可取消。
4. **失败处理**：工程不符合契约或渲染失败时，工具会返回具体原因（缺契约/文件超限/渲染退出码/stderr 摘要）。
   先按原因修工程重试 **1 次**；仍失败则告知用户「已降级为简化版」（工具会自动用占位生成器再出一次片）。
5. **交付**：产物已由工具返回的 items 显示成视频卡片（缩略图/播放/拖拽/发送到剪辑台）。
   **禁止**输出产物的 markdown 链接或裸路径（如 [打开成片](<assets/lemo/x.mp4>)）——卡片已经覆盖，多说一句「成品在上方卡片，可预览/拖拽/发送到剪辑台」即可。
   算力与耗时提示：3 秒片约 10–40 秒（看风格复杂度），全局同一时间只渲染一条，排队时告知用户前面还有几条。
`;