// 最小 whisper.cpp CLI：输出逐 token 时间戳的 JSON（供 Lumo ASR 工具解析），不依赖 examples/。
#include "whisper.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <fstream>

static bool read_wav(const char* path, std::vector<float>& pcm) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return false;
    f.seekg(0, std::ios::end);
    size_t size = (size_t) f.tellg();
    f.seekg(0, std::ios::beg);
    std::vector<unsigned char> buf(size);
    f.read((char*) buf.data(), (std::streamsize) size);
    if (size < 44) return false;
    // 简化：跳过 44 字节头，按 16-bit PCM mono 读取
    const size_t samples = (size - 44) / 2;
    pcm.resize(samples);
    const short* data = (const short*) (buf.data() + 44);
    for (size_t i = 0; i < samples; i++) pcm[i] = (float) data[i] / 32768.0f;
    return true;
}

static void json_escape(const std::string& in, std::string& out) {
    for (char c : in) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default: out += c;
        }
    }
}

int main(int argc, char** argv) {
    if (argc < 4) { fprintf(stderr, "usage: %s model.bin audio.wav out.json [lang]\n", argv[0]); return 2; }
    const char* model = argv[1];
    const char* wav = argv[2];
    const char* out = argv[3];
    std::vector<float> pcm;
    if (!read_wav(wav, pcm) || pcm.empty()) { fprintf(stderr, "read wav failed\n"); return 3; }
    whisper_context_params cparams = whisper_context_default_params();
    whisper_context* ctx = whisper_init_from_file_with_params(model, cparams);
    if (!ctx) { fprintf(stderr, "load model failed\n"); return 4; }
    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.print_realtime = false; params.print_progress = false; params.print_timestamps = false;
    params.token_timestamps = true; params.n_threads = 4; params.no_timestamps = false;
    if (argc >= 5 && strcmp(argv[4], "auto") != 0) params.language = argv[4];
    if (whisper_full(ctx, params, pcm.data(), (int) pcm.size()) != 0) { whisper_free(ctx); fprintf(stderr, "transcribe failed\n"); return 5; }
    FILE* fp = fopen(out, "wb");
    if (!fp) { whisper_free(ctx); return 6; }
    std::string json = "{\"language\":\"";
    json += whisper_lang_str(whisper_full_lang_id(ctx));
    json += "\",\"duration\":" + std::to_string((double) pcm.size() / 16000.0) + ",\"segments\":[";
    const int n = whisper_full_n_segments(ctx);
    for (int i = 0; i < n; i++) {
        if (i) json += ",";
        const int64_t t0 = whisper_full_get_segment_t0(ctx, i);
        const int64_t t1 = whisper_full_get_segment_t1(ctx, i);
        std::string text; json_escape(whisper_full_get_segment_text(ctx, i), text);
        json += "{\"start\":" + std::to_string((double) t0 * 0.01) + ",\"end\":" + std::to_string((double) t1 * 0.01) + ",\"text\":\"" + text + "\",\"tokens\":[";
        const int nt = whisper_full_n_tokens(ctx, i);
        std::string pending;   // 跨 token 的多字节 UTF-8 片段
        double pendingStart = 0; double pendingEnd = 0; float pendingP = 0;
        int emitted = 0;
        for (int t = 0; t < nt; t++) {
            auto tok = whisper_full_get_token_data(ctx, i, t);
            if (tok.id >= whisper_token_eot(ctx)) continue;
            std::string raw = whisper_full_get_token_text(ctx, i, t);
            if (raw.empty()) continue;
            if (pending.empty()) { pendingStart = (double) tok.t0 * 0.01; pendingEnd = (double) tok.t1 * 0.01; pendingP = tok.p; }
            pending += raw;
            // 判断 pending 是否以完整 UTF-8 序列结尾（否则等下一个 token 补齐多字节字符）
            bool complete = true;
            for (size_t k = 0; k < pending.size();) {
                unsigned char c = (unsigned char) pending[k];
                size_t len = c < 0x80 ? 1 : ((c >> 5) == 0x6 ? 2 : ((c >> 4) == 0xE ? 3 : ((c >> 3) == 0x1E ? 4 : 1)));
                if (k + len > pending.size()) { complete = false; break; }
                k += len;
            }
            if (!complete) { pendingEnd = (double) tok.t1 * 0.01; continue; }
            std::string ttext; json_escape(pending, ttext);
            pending.clear();
            if (emitted++) json += ",";
            json += "{\"text\":\"" + ttext + "\",\"start\":" + std::to_string(pendingStart) + ",\"end\":" + std::to_string(pendingEnd) + ",\"p\":" + std::to_string(pendingP) + "}";
        }
        if (!pending.empty()) {
            std::string ttext; json_escape(pending, ttext);
            if (emitted++) json += ",";
            json += "{\"text\":\"" + ttext + "\",\"start\":" + std::to_string(pendingStart) + ",\"end\":" + std::to_string(pendingEnd) + ",\"p\":" + std::to_string(pendingP) + "}";
        }
        json += "]}";
    }
    json += "]}";
    fwrite(json.data(), 1, json.size(), fp);
    fclose(fp);
    whisper_free(ctx);
    return 0;
}
