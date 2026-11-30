import { createBrowserFfmpeg } from "@lumo/ffmpeg/browser";
import { translate } from "@lumo/i18n/vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { uid } from "./timelineModel";
import { atempoChain, probeMedia, runCommand } from "./timelineMedia";
import type { StockCredit, TimelineClip, TimelineProject, TimelineTrack } from "./timelineTypes";

export interface ExportOptions {
  directory: string;
  outputPath: string;
  width: number;
  height: number;
  videoBitrate: string; // 例如 "8M"
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  embedSubtitles?: boolean;
  normalizeAudio?: boolean;
}

interface InputSpec {
  clip: TimelineClip;
  kind: "video" | "image" | "audio";
  transparent?: boolean;
  // 叠化转场需要 alpha 通道与淡入，但声音照常保留。
  alpha?: boolean;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function escapeDrawtext(text: string) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/:/g, "\\:")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/%/g, "\\%")
    .replace(/\r?\n/g, " ");
}

function trackVisible(track: TimelineTrack) {
  return !track.hidden;
}

function subtitleTime(seconds: number) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const fields = [Math.floor(milliseconds / 3600000), Math.floor(milliseconds / 60000) % 60, Math.floor(milliseconds / 1000) % 60];
  return `${fields.map(value => String(value).padStart(2, "0")).join(":")},${String(milliseconds % 1000).padStart(3, "0")}`;
}

function projectDuration(project: TimelineProject) {
  let end = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.timelineStart + clip.timelineDuration);
  }
  return end;
}

export async function exportTimeline(project: TimelineProject, options: ExportOptions) {
  const { directory, outputPath, width, height, videoBitrate, signal, onProgress } = options;
  const duration = projectDuration(project);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(translate("时间线为空，请先添加片段"));
  const fps = project.fps || 30;
  // 多条视频轨按轨道顺序叠加：数组靠后的轨道盖在靠前的之上。
  const videoTracks = project.tracks.filter(track => track.type === "video" && trackVisible(track));
  const videoTrack = videoTracks[0];
  const audioTrack = project.tracks.find(track => track.type === "audio");
  const subtitleTrack = project.tracks.find(track => track.type === "subtitle");
  const textTrack = project.tracks.find(track => track.type === "text");
  const videoClips = videoTracks.flatMap(track => [...track.clips].sort((a, b) => a.timelineStart - b.timelineStart));
  const audioClips = audioTrack && trackVisible(audioTrack) && !audioTrack.muted ? [...audioTrack.clips].sort((a, b) => a.timelineStart - b.timelineStart) : [];
  // 任一条视频轨未被静音，就带入视频原声；静音轨道的声音单独排除。
  const mutedVideoClipIds = new Set(videoTracks.filter(track => track.muted).flatMap(track => track.clips.map(clip => clip.id)));
  const includeVideoAudio = videoTracks.some(track => !track.muted);
  const subtitleClips = subtitleTrack && trackVisible(subtitleTrack) ? subtitleTrack.clips : [];
  const textClips = textTrack && trackVisible(textTrack) ? textTrack.clips : [];
  if (!videoClips.length) throw new Error(translate("请先在视频轨添加至少一个片段"));

  const factory = await createBrowserFfmpeg(directory, signal);
  const audioSources = new Set<string>();
  if (includeVideoAudio) {
    for (const source of new Set(videoClips.filter(clip => clip.kind === "video").map(clip => clip.source))) {
      const media = await probeMedia(factory, source, signal);
      if (media.streams.some(stream => stream.codec_type === "audio")) audioSources.add(source);
    }
  }
  const command = factory();

  // 依次添加输入：先视频轨片段，再音频轨片段。
  const inputs: InputSpec[] = [];
  for (const clip of videoClips) inputs.push({ clip, kind: clip.kind === "image" ? "image" : "video", alpha: !!clip.transitionIn });
  for (const track of project.tracks.filter(track => track.type === "effect" && trackVisible(track))) {
    for (const clip of track.clips) inputs.push({ clip, kind: "video", transparent: true });
  }
  for (const clip of audioClips) inputs.push({ clip, kind: "audio" });
  for (const input of inputs) {
    const clip = input.clip;
    command.input(clip.source);
    if (input.transparent) command.inputOptions(["-c:v", "libvpx-vp9"]);
    if (input.kind === "image") {
      command.inputOptions(["-loop", "1", "-framerate", String(fps), "-t", String(clip.timelineDuration)]);
    } else {
      const trim = clip.outPoint - clip.inPoint;
      command.inputOptions(["-ss", String(clip.inPoint), "-t", String(trim)]);
    }
  }

  const graph: string[] = [];
  const videoLabels: { label: string; x: string; y: string }[] = [];
  const audioLabels: string[] = [];

  // 背景板：时长对齐时间线总长，片段间的空隙显示为黑场。
  graph.push(`color=c=black:s=${width}x${height}:r=${fps}:d=${duration},format=yuv420p[bg0]`);

  inputs.forEach((input, index) => {
    const clip = input.clip;
    if (input.kind === "video" || input.kind === "image") {
      const label = `v${index}`;
      const speedShift = input.kind === "video" ? `(PTS-STARTPTS)/${clip.speed}` : "PTS-STARTPTS";
      const filters: string[] = [`fps=${fps}`];
      if (clip.crop.enabled) {
        const left = clamp(clip.crop.left, 0, 0.9);
        const right = clamp(clip.crop.right, 0, 0.9);
        const top = clamp(clip.crop.top, 0, 0.9);
        const bottom = clamp(clip.crop.bottom, 0, 0.9);
        filters.push(`crop=iw*${(1 - left - right).toFixed(4)}:ih*${(1 - top - bottom).toFixed(4)}:iw*${left.toFixed(4)}:ih*${top.toFixed(4)}`);
      }
      filters.push(`eq=brightness=${clip.filter.brightness.toFixed(3)}:contrast=${(1 + clip.filter.contrast).toFixed(3)}:saturation=${(1 + clip.filter.saturation).toFixed(3)}`);
      if (clip.filter.preset === "warm") filters.push("colorbalance=rs=.15:gs=.05:bs=-.15");
      else if (clip.filter.preset === "cold") filters.push("colorbalance=rs=-.15:gs=-.05:bs=.15");
      else if (clip.filter.preset === "mono") filters.push("hue=s=0");
      const alphaOutput = input.transparent || input.alpha;
      // 画中画：按片段缩放算目标尺寸，位置在 overlay 时按归一化中心换算。
      const transform = clip.transform;
      const scaleFactor = transform && transform.scale < 1 ? transform.scale : 1;
      const targetWidth = Math.max(2, Math.round((width * scaleFactor) / 2) * 2);
      const targetHeight = Math.max(2, Math.round((height * scaleFactor) / 2) * 2);
      filters.push(`scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease`, `pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2${alphaOutput ? ":color=black@0" : ""}`, "setsar=1", alphaOutput ? "format=yuva420p" : "format=yuv420p");
      if (input.transparent) filters.push(`trim=duration=${(clip.outPoint - clip.inPoint).toFixed(4)}`);
      // 转场片段提前 transition 秒开始，并在该窗口内从透明淡入。
      // fade 必须放在 setpts 之后，st 才是时间线时间；放前面会按源素材时间计算，
      // 且 alpha fade 会让 st 之前的整段变透明（第二段会整段消失）。
      const transition = clip.transitionIn;
      const offset = transition ? Math.min(transition.duration, clip.timelineStart) : 0;
      filters.push(`setpts=${speedShift}+${(clip.timelineStart - offset).toFixed(4)}/TB`);
      if (transition && offset > 0) filters.push(`fade=t=in:st=${(clip.timelineStart - offset).toFixed(4)}:d=${offset.toFixed(4)}:alpha=1`);
      graph.push(`[${index}:v]${filters.join(",")}[${label}]`);
      const centerX = transform?.x ?? 0.5;
      const centerY = transform?.y ?? 0.5;
      videoLabels.push({
        label,
        x: String(Math.round(centerX * width - targetWidth / 2)),
        y: String(Math.round(centerY * height - targetHeight / 2)),
      });
    } else {
      const label = `a${index}`;
      const trim = clip.outPoint - clip.inPoint;
      const filters = [
        `atrim=duration=${trim.toFixed(4)}`,
        "asetpts=PTS-STARTPTS",
        atempoChain(clip.speed),
        `volume=${clip.volume.toFixed(3)}`,
      ];
      if (clip.fadeIn > 0) filters.push(`afade=t=in:st=0:d=${clip.fadeIn.toFixed(3)}`);
      if (clip.fadeOut > 0) filters.push(`afade=t=out:st=${Math.max(0, clip.timelineDuration - clip.fadeOut).toFixed(3)}:d=${clip.fadeOut.toFixed(3)}`);
      filters.push(`adelay=${Math.round(clip.timelineStart * 1000)}:all=1`);
      graph.push(`[${index}:a]${filters.join(",")}[${label}]`);
      audioLabels.push(label);
    }
  });

  // 视频片段叠加到黑场背景（后置片段覆盖前置），空隙保留黑场。
  let background = "bg0";
  for (let index = 0; index < videoLabels.length; index++) {
    const next = `bg${index + 1}`;
    const entry = videoLabels[index]!;
    graph.push(`[${background}][${entry.label}]overlay=${entry.x}:${entry.y}:eof_action=pass:repeatlast=0[${next}]`);
    background = next;
  }

  // 视频片段的原始音频（若有）。
  if (includeVideoAudio) {
    inputs.forEach((input, index) => {
      if (input.transparent || input.kind !== "video" || !audioSources.has(input.clip.source) || mutedVideoClipIds.has(input.clip.id) || input.clip.detachedAudio) return;
      const clip = input.clip;
      const trim = clip.outPoint - clip.inPoint;
      const filters = [
        `atrim=duration=${trim.toFixed(4)}`,
        "asetpts=PTS-STARTPTS",
        atempoChain(clip.speed),
        `volume=${clip.volume.toFixed(3)}`,
        `adelay=${Math.round(clip.timelineStart * 1000)}:all=1`,
      ];
      graph.push(`[${index}:a]${filters.join(",")}[va${index}]`);
      audioLabels.push(`va${index}`);
    });
  }

  // ACT: 可切换字幕使用 MP4 字幕轨，系统 FFmpeg 无 drawtext 也能导出。
  const embeddedClips = options.embedSubtitles ? subtitleClips.filter(clip => clip.text.trim()) : [];
  const burnIns: string[] = [];
  let videoLabel = background;
  for (const clip of options.embedSubtitles ? [] : subtitleClips) {
    burnIns.push(`drawtext=text='${escapeDrawtext(clip.text)}':fontsize=48:fontcolor=white:borderw=2:bordercolor=black:x=(w-text_w)/2:y=h-th-72:enable='between(t,${clip.timelineStart.toFixed(3)},${(clip.timelineStart + clip.timelineDuration).toFixed(3)})'`);
  }
  for (const clip of textClips) {
    burnIns.push(`drawtext=text='${escapeDrawtext(clip.text)}':fontsize=72:fontcolor=white:borderw=3:bordercolor=black:x=(w-text_w)/2:y=96:enable='between(t,${clip.timelineStart.toFixed(3)},${(clip.timelineStart + clip.timelineDuration).toFixed(3)})'`);
  }
  if (burnIns.length) {
    graph.push(`[${videoLabel}]${burnIns.join(",")}[vout]`);
    videoLabel = "vout";
  }

  let audioLabel: string | undefined;
  if (audioLabels.length === 1) {
    audioLabel = audioLabels[0];
  } else if (audioLabels.length > 1) {
    graph.push(`[${audioLabels.join("][")}]amix=inputs=${audioLabels.length}:duration=longest:normalize=0[aout]`);
    audioLabel = "aout";
  }
  if (audioLabel && options.normalizeAudio) {
    graph.push(`[${audioLabel}]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[normalizedAudio]`);
    audioLabel = "normalizedAudio";
  }

  const files = useWorkspaceFiles(directory);
  let subtitlePath: string | undefined;
  try {
    if (embeddedClips.length) {
      const srt = [...embeddedClips].sort((left, right) => left.timelineStart - right.timelineStart).map((clip, index) => {
        const text = clip.text.replace(/\r/g, "").split("\n").filter(line => line.trim()).join("\n");
        return `${index + 1}\n${subtitleTime(clip.timelineStart)} --> ${subtitleTime(clip.timelineStart + clip.timelineDuration)}\n${text}\n`;
      }).join("\n");
      const path = `exports/${uid("subtitles")}.srt`;
      await files.write(path, srt, true);
      subtitlePath = path;
      command.input(path).inputFormat("srt");
    }
    command.complexFilter(graph.join(";"));
    command.output(outputPath);
    command.map(`[${videoLabel}]`);
    if (audioLabel) command.map(`[${audioLabel}]`);
    if (subtitlePath) command.outputOptions(["-map", `${inputs.length}:s:0`, "-c:s", "mov_text", "-disposition:s:0", "default"]);
    command.videoCodec("libx264").format("mp4");
    if (audioLabel) command.audioCodec("aac").audioBitrate(192);
    command.duration(duration).outputOptions(["-b:v", videoBitrate, "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]);
    await runCommand(command, signal, onProgress);
    const output = await probeMedia(factory, outputPath, signal);
    const video = output.streams.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
    const seconds = Number(output.format.duration);
    if (!video || video.width !== width || video.height !== height || !Number.isFinite(seconds) || Math.abs(seconds - duration) > 0.25
      || (audioLabel && !output.streams.some(stream => stream.codec_type === "audio"))
      || (subtitlePath && !output.streams.some(stream => stream.codec_type === "subtitle"))) {
      throw new Error(translate("导出文件未通过检查，请核对分辨率、时长、音轨和字幕设置"));
    }
  } finally {
    if (subtitlePath) await files.remove(subtitlePath).catch(() => {});
  }
  const credits = new Map<string, StockCredit>();
  for (const { clip } of inputs) {
    const credit = clip.sourceInfo ?? project.assets.find(asset => asset.path === clip.source)?.sourceInfo;
    if (credit) credits.set(`${credit.provider}:${credit.assetId ?? credit.sourcePage}`, credit);
  }
  return [...credits.values()];
}
