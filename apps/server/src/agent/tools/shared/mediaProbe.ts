import { createWorkspaceFfmpeg } from "@/utils/ffmpeg";

/** 用本机 FFprobe 读素材可裁长度：取音/视频轨最短时长 + 向下取整 10ms（task-55）。 */
export async function probeMediaDuration(cwd: string, path: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const ffmpeg = await createWorkspaceFfmpeg(cwd, signal);
  return await new Promise<number>((done, fail) => {
    // 回调参数用库自带的 FfprobeData 推导（不要在这里强标自定义类型：duration 实际是 string）。
    ffmpeg.ffprobe(path, (error: Error | null, metadata) => {
      if (error) { fail(error); return; }
      // ACT(task-55)：容器 format.duration 常大于实际可裁长度（音频轨比视频轨长、edit list），
      // 直接当 outPoint 会被 Studio 判越界。取音/视频轨里**最短**的时长，再向下取整到 10ms。
      const streamDurations = (metadata?.streams ?? [])
        .filter(stream => stream.codec_type === "video" || stream.codec_type === "audio")
        .map(stream => Number(stream.duration))
        .filter(duration => Number.isFinite(duration) && duration > 0);
      const formatDuration = Number(metadata?.format?.duration);
      const candidate = streamDurations.length ? Math.min(...streamDurations) : formatDuration;
      if (!Number.isFinite(candidate) || candidate <= 0) { fail(new Error("无法读取素材时长")); return; }
      done(Math.floor(candidate * 100) / 100);
    });
  });
}
