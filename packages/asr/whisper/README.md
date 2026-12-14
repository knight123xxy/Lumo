# whisper.cpp 最小 CLI（Lumo ASR）

为 Lumo 的 `transcribeAudioToWords` 提供**逐 token 时间戳**输出，不依赖 whisper.cpp 的 examples/。

- 上游：whisper.cpp v1.9.6（MIT），CPU 后端
- 输出：`{ language, duration, segments: [{ start, end, text, tokens: [{ text, start, end, p }] }] }`
  （tokens 已做 UTF-8 跨 token 拼接，中文为逐字时间戳）
- 构建（macOS x64 示例，无 cmake 环境）：
  ```
  # 需要 whisper.cpp v1.9.6 源码
  # 编译 ggml 的 C/C++ 目标（ggml*.c、ggml-cpu/*.c/.cpp、threading、backend、x86 quants/repack/cpu-feats、aneforge、whisper.cpp）
  # 再加本目录 src/whisper-cli.cpp，链接 -framework Accelerate -framework Foundation
  ```
- 产物：`bin/<platform>-<arch>/whisper-cli`（darwin-x64 已构建；其他平台需要在对应平台构建）
- 说明：模型（ggml-*.bin）不在这里，走外部资源按需下载（`asr-whisper-model-*`）
