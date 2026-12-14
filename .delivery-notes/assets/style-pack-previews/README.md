# StylePack 预览素材归档（2026-12-06 设计交付物）

产品本机独有、**从未进入 git 仓库**的历史设计资产。2026-12-14 按 Lead 批准归档一次（tar.zst），
避免散装 9.4MB mp4 长期裸放丢失；**不再提交散装 mp4**。

## 内容
- `style-pack-previews-20261206.tar.zst`：`StylePack对比/` 全量（54 个风格预览 mp4 + `contact-sheet.png` + 其他）
- `SHA256SUMS`：tar 校验和
- 解包：`zstd -d style-pack-previews-20261206.tar.zst -c | tar -xf -`

## 与风格目录的对应关系
- 风格目录（`apps/web/src/pages/workspace/panels/timeline/videoStyles.ts`）：**80 个风格**
- 预览 mp4：**54 个**，其中与目录 slug 匹配 **50 个**
- 不在目录中的文件（4 个，未使用）：eva-t13-tech-blue, eva-t21-minimal, 镜头-eva-t13, 镜头-eva-t21
- 无预览视频的 slug（30 个）：swiss-motion, hologram-hud, data-physical, teardown, lidar-survey, satellite-briefing, game-show, pixel-diorama, glitch-digital, synthwave-neon, microgame, hd-2d, glass-material, soft-3d-toy, liquid-shader, tilt-shift-miniature, backrooms, brick-toy, glass-product, lowpoly-island, white-model, soft-organic, microscope, midcentury-toon, scifi-toon, archive-lighttable, mixed-media-era, kino-montage, city-symphony, visual-investigation

## 已接入产品的产物
`apps/web/public/stylePreviews/<slug>.webp`：50 张（320×180、WebP quality 82，总计约 171 KB），
由本归档中的 mp4 离线抽帧生成，接入方式见 `videoStyles.ts` 末尾 `stylePreviews` 映射。

## 抽帧方法（可复现）
1. 用 ffprobe 取每个 mp4 时长；
2. 在 **20% / 40% / 60%** 三个位置抽帧（不取第 0 帧：开头多为黑场/入场动画）；
3. 对三帧算平均亮度与对比度（std），选「亮度 ≥8 且 std 最高」的一帧（std 高 = 画面有内容）；
4. 三帧都近黑(<8)则放弃该风格，UI 回落 CSS 渐变并标注「预览待补」；
5. 输出 WebP 320×180、quality 82。

## 复现命令（参考）
```bash
tar --zstd -xf style-pack-previews-20261206.tar.zst   # 或 zstd -d ... | tar -xf -
# 抽帧脚本逻辑见本 README 上述 5 步；质量闸门：std>=12、色彩数>=40
```
