# Lumo Product Promo 源码

这是 Lumo 的 20 秒产品宣传片模板。原始镜头来自 [HeyGen Hyperframes](https://github.com/heygen-com/hyperframes/tree/3baf81f9a92615507f76fe8de33e489034ee77ec/registry/examples)，经 [OpenMotion Product Promo](https://github.com/nexu-io/openmotion/tree/62ace965995a3453197acea6fd8e62410c52f3f1/template-library/product-promo) 改编。此版本重做中段、替换 Lumo 品牌及媒体，并加入文案、素材数据槽和逐帧运行时。上游授权见 [Apache-2.0](apacheLicense.txt)。Lumo 演示素材沿用试点版本。

## 本机查看源码副本

在此目录运行 `python3 -m http.server 8765 --bind 127.0.0.1`，通过 Chrome 打开 `http://127.0.0.1:8765/` 并点击画面播放。编辑 `slots.json` 的 `defaults` 可更换文案和媒体，素材路径相对于此源码目录。应用内渲染始终使用已安装的模板源码和项目提交的槽位数据。

## 依赖

- GSAP 3.14.2 以浏览器脚本随源码提供，适用 [GSAP 独立许可](vendor/gsap/license.txt)。对外发布或收费前应核对实际分发和产品用途，尤其是与 Webflow 可视动画工具竞争的应用场景。原始版权标记随脚本保留。
- Inter 随源码提供，适用 [SIL Open Font License 1.1](vendor/fonts/interLicense.txt)。中文使用宿主字体。在 Linux 渲染中文需安装可用的 CJK 字体，例如 Noto Sans CJK SC。
- 服务端使用平台 Chrome 或 Chromium 的 CDP 和自带媒体解码器，需在渲染主机安装浏览器，可通过 `LUMO_CHROME` 指定。替换视频的容器与编码必须可被该浏览器解码。Chrome 沙箱需可用。
- 导出使用现有 Lumo FFmpeg 配置，也可由部署者通过 `LUMO_FFMPEG` 指定可执行文件。需支持 `libx264` 和 AAC。模板不捆绑浏览器或 FFmpeg。部署者若另行分发 FFmpeg，需按实际构建检查编解码器和 GPL/LGPL 条款。
