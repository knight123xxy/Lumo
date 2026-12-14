# lemo-engine 资源（M1 脚本）

根据 task-91 设计，把 [lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar)（v2.0.0）拆成两个运行时资源：

| 归档 | 内容 | 许可 | 分发方式 |
|---|---|---|---|
| `lemo-engine-<ver>.tar.zst` | `core/`、`tools/`、package/lock、requirements、LICENSE | MIT | 可随包或自托管（`app.lumoai.pro/resources/...`） |
| `lemo-styles-<ver>.tar.zst` | 99 个 `STYLE.md`/`DEMO.md`/`style.json` | **CC BY-NC 4.0** | **只能运行时由用户本机获取**，不随包 |

## 构建归档

```bash
node packages/lemo-engine/scripts/build-archives.mjs
# 或指定源码包：LEMO_SOURCE_TARBALL=/path/lemo-src.tar.gz node ...
# 产物：packages/lemo-engine/dist/{lemo-engine-2.0.0.tar.zst,lemo-styles-2.0.0.tar.zst,manifest.json}
```

## 安装依赖（把重依赖装进资源目录）

```bash
node packages/lemo-engine/scripts/install.mjs \
  --archive packages/lemo-engine/dist/lemo-engine-2.0.0.tar.zst \
  --target "$HOME/Library/Application Support/lumo/data/resources/lemo-engine@2.0.0" \
  --python python3.11
```

- 缓存重定向：`HOME`、`npm_config_cache`、`PIP_CACHE_DIR`、`UV_CACHE_DIR`、`PLAYWRIGHT_BROWSERS_PATH` 全部指向 `<target>/cache/`
- 依赖：`playwright-core` + `three` + headless chromium + Python venv（numpy/scipy/soundfile/soxr/pillow/fonttools）
- 磁盘 ≈400MB；安装完成写 `install.json`

## 环境前提

- Node ≥ 20、ffmpeg ≥ 7、Python ≥ 3.11（或 uv）
- 网络：npm（npmjs/npmmirror）、Playwright 浏览器 CDN
