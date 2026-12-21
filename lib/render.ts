// Same code as the toolpepper.com website uses: when you change it, keep both copies in step.
import { DEFAULT_PAD_COLOR, isHexColor, type FitMode, type OutputFormat, type SaveAs } from "./formats";

export type BackgroundStyle = "color" | "blur";
// Clockwise degrees.
export type Rotation = 0 | 90 | 180 | 270;
export type Quality = "small" | "balanced" | "high";

/** Everything that shapes one exported clip, independent of the store/UI. */
export interface RenderSettings {
  format: OutputFormat;
  // Final frame size: the format's size (possibly reduced by the Resolution
  // setting), or a reduced source size for Original; null = source unchanged.
  size: { width: number; height: number } | null;
  fit: FitMode;
  background: BackgroundStyle;
  padColor: string;
  // Where Fill crops from: 0 = left/top, 0.5 = center, 1 = right/bottom.
  cropFocus: number;
  rotation: Rotation;
  // Mirror left-right, applied after rotating.
  flip: boolean;
  // Area to keep, in pixels of the rotated and mirrored picture (even sizes); null = all of it.
  crop: { x: number; y: number; width: number; height: number } | null;
  speed: number;
  quality: Quality;
  // "Fit under" size: caps the video and sets the sound bitrate so the file stays
  // under it; the Quality (CRF) still applies below the cap. null = no cap.
  bitrateCap: { videoKbps: number; audioKbps: number } | null;
  // "mp3" drops the picture (and overlays) and encodes only the sound;
  // "gif" drops the sound and encodes the picture with a palette (two passes).
  saveAs: SaveAs;
  sourceHasAudio: boolean;
  muteOriginal: boolean;
  originalVolume: number;
  music: {
    // Seconds into the music file where this clip's audio starts. When looping,
    // it's an offset into the pre-extracted loop file instead.
    offset: number;
    // Seconds of music left for this clip; Infinity when looping.
    remaining: number;
    loop: boolean;
    volume: number;
    fade: boolean;
  } | null;
  // Where each overlay PNG (part number, text, logo) goes, in output pixels,
  // in the same order as RenderFiles.overlays.
  overlays: { x: number; y: number }[];
  // Copy the picture as it is instead of re-encoding it; set only when
  // canCopyPicture() says so and the source suits it (see its note).
  copyPicture?: boolean;
}

export interface RenderFiles {
  input: string;
  music?: string;
  overlays?: string[];
  // GIF only: the palette made by buildGifPaletteArgs, used by the second pass.
  palette?: string;
  output: string;
}

// Speeds outside atempo's single-filter range would need chaining; the UI only
// offers 0.5–2×.
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

// x264 constant-quality level per setting: lower is sharper and larger.
export const QUALITY_CRF: Record<Quality, number> = { small: 28, balanced: 23, high: 18 };
// MP3 bitrate per setting, for audio-only exports.
export const QUALITY_MP3_BITRATE: Record<Quality, string> = { small: "128k", balanced: "192k", high: "320k" };

// GIF size (shorter side, never upscaled) and frame rate per setting. GIFs
// store every frame as a full picture, so they stay small and short.
export const GIF_SETTINGS: Record<Quality, { side: number; fps: number }> = {
  small: { side: 240, fps: 10 },
  balanced: { side: 360, fps: 12 },
  high: { side: 480, fps: 15 },
};

/** Thrown when an audio-only export has no sound to save. */
export class NoAudioError extends Error {
  constructor() {
    super("No sound to save");
    this.name = "NoAudioError";
  }
}

const MUSIC_FADE_SECONDS = 1;
// Blurring a full 1080×1920 frame is slow in WebAssembly; blur a small copy
// and scale it up instead, which looks the same once blurred.
const BLUR_DOWNSCALE = 8;

const num = (n: number) => String(Math.round(n * 1000) / 1000);
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Rotation, mirroring, crop and speed, applied to the source before framing. */
function sourceFilters(s: RenderSettings): string[] {
  const f: string[] = [];
  if (s.rotation === 90) f.push("transpose=1");
  else if (s.rotation === 270) f.push("transpose=2");
  else if (s.rotation === 180) f.push("hflip", "vflip");
  if (s.flip) f.push("hflip");
  // The crop is chosen on the turned, mirrored picture, so it comes after both.
  if (s.crop) {
    const c = s.crop;
    f.push(`crop=${Math.round(c.width)}:${Math.round(c.height)}:${Math.round(c.x)}:${Math.round(c.y)}`);
  }
  if (s.speed !== 1) f.push(`setpts=PTS/${num(s.speed)}`);
  return f;
}

function videoChain(s: RenderSettings): string {
  const parts: string[] = [];
  const w = s.size?.width;
  const h = s.size?.height;
  const reframe = Boolean(s.format.width && s.format.height);
  const color = `0x${(isHexColor(s.padColor) ? s.padColor : DEFAULT_PAD_COLOR).slice(1)}`;
  const focus = Math.min(1, Math.max(0, s.cropFocus));
  const source = sourceFilters(s);
  const pre = source.length ? `${source.join(",")},` : "";

  if (!w || !h) {
    parts.push(`[0:v]${source.join(",") || "null"}[framed]`);
  } else if (!reframe) {
    // Original format at a lower resolution: same shape, just smaller.
    parts.push(`[0:v]${pre}scale=${w}:${h}[framed]`);
  } else if (s.fit === "crop") {
    parts.push(
      `[0:v]${pre}scale=${w}:${h}:force_original_aspect_ratio=increase,` +
        `crop=${w}:${h}:(iw-ow)*${num(focus)}:(ih-oh)*${num(focus)}[framed]`,
    );
  } else if (s.background === "blur") {
    const bw = even(w / BLUR_DOWNSCALE);
    const bh = even(h / BLUR_DOWNSCALE);
    parts.push(
      `[0:v]${pre}split[bgsrc][fgsrc]`,
      `[bgsrc]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},` +
        `boxblur=6:2,scale=${w}:${h}[bg]`,
      `[fgsrc]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2[framed]`,
    );
  } else {
    parts.push(
      `[0:v]${pre}scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
        `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:${color}[framed]`,
    );
  }

  let last = "[framed]";
  // Overlay inputs come after the source and the optional music.
  const firstOverlay = s.music ? 2 : 1;
  s.overlays.forEach((o, i) => {
    parts.push(`${last}[${firstOverlay + i}:v]overlay=${Math.round(o.x)}:${Math.round(o.y)}[ov${i}]`);
    last = `[ov${i}]`;
  });
  // yuv420p keeps clips playable on phones and in social apps whatever the source.
  parts.push(`${last}setsar=1,format=yuv420p[vout]`);
  return parts.join(";");
}

/** Returns the audio filter graph, or null when the clip should have no audio. */
function audioChain(s: RenderSettings, outDuration: number): string | null {
  const keepOriginal = s.sourceHasAudio && !s.muteOriginal && s.originalVolume > 0;
  const music = s.music && s.music.remaining > 0 ? s.music : null;
  if (!keepOriginal && !music) return null;

  const parts: string[] = [];
  if (keepOriginal) {
    const tempo = s.speed !== 1 ? `atempo=${num(s.speed)},` : "";
    parts.push(`[0:a]${tempo}volume=${num(s.originalVolume)}[orig]`);
  }
  if (music) {
    const filters = [`volume=${num(music.volume)}`];
    if (music.fade) {
      // Fade each part in and out, so every clip in a series starts and ends cleanly.
      const audible = Math.min(outDuration, music.remaining);
      filters.push(`afade=t=in:st=0:d=${MUSIC_FADE_SECONDS}`);
      if (audible > MUSIC_FADE_SECONDS * 2) {
        filters.push(
          `afade=t=out:st=${num(audible - MUSIC_FADE_SECONDS)}:d=${MUSIC_FADE_SECONDS}`,
        );
      }
    }
    // apad keeps the track running as silence if the music ends before the clip.
    filters.push("apad");
    parts.push(`[1:a]${filters.join(",")}[music]`);
  }

  if (keepOriginal && music) {
    parts.push("[orig][music]amix=inputs=2:duration=first:normalize=0[aout]");
  } else {
    parts[parts.length - 1] = parts[parts.length - 1].replace(/\[(orig|music)\]$/, "[aout]");
  }
  return parts.join(";");
}

// How close (seconds) a clip's ends must be to the video's to count as "the whole video".
const WHOLE_VIDEO_SLACK = 0.05;

/**
 * True when an export only removes the sound: an MP4 of the whole video with no
 * picture change, no "Smaller file" or size limit, and no sound left. Then the
 * picture can be copied as it is (seconds instead of a full re-encode, and the
 * exact same quality). The caller must also check the source picture is H.264
 * 4:2:0 without rotation metadata, so the copy plays everywhere a re-encode would.
 */
export function canCopyPicture(
  s: RenderSettings,
  clip: { start: number; duration: number },
  sourceDuration: number,
): boolean {
  return (
    s.saveAs === "mp4" &&
    !s.size &&
    !s.format.width &&
    s.rotation === 0 &&
    !s.flip &&
    !s.crop &&
    s.speed === 1 &&
    s.overlays.length === 0 &&
    !s.bitrateCap &&
    s.quality !== "small" &&
    audioChain(s, clip.duration) === null &&
    clip.start <= WHOLE_VIDEO_SLACK &&
    clip.start + clip.duration >= sourceDuration - WHOLE_VIDEO_SLACK
  );
}

/** What FFmpeg's stream listing (`ffmpeg -i file`) says about a source: sound, and a picture canCopyPicture can copy. */
export function readStreamInfo(log: string): { hasAudio: boolean; copyablePicture: boolean } {
  const hasAudio = /Stream #\d+:\d+.*: Audio:/.test(log);
  const video = log.match(/Stream #\d+:\d+.*: Video: (.*)/)?.[1] ?? "";
  const rotation = log.match(/displaymatrix: rotation of (-?[\d.]+)/)?.[1] ?? log.match(/\brotate\s*:\s*(-?\d+)/)?.[1];
  const copyablePicture =
    /^h264\b/.test(video) && /\byuv420p[(,\s]/.test(video) && (!rotation || Number(rotation) % 360 === 0);
  return { hasAudio, copyablePicture };
}

/**
 * Full FFmpeg argument list for one clip: the source seeked to the clip, the
 * optional music and overlay inputs, one filter graph for picture and sound,
 * and H.264/AAC output limited to the clip's length after speed changes.
 */
export function buildClipArgs(
  s: RenderSettings,
  clip: { start: number; duration: number },
  files: RenderFiles,
): string[] {
  const outDuration = clip.duration / s.speed;
  const music = s.music && s.music.remaining > 0 ? s.music : null;

  if (s.saveAs === "gif") return buildGifArgs(s, clip, files, "frames");
  if (s.copyPicture && s.saveAs === "mp4" && !audioChain(s, outDuration)) {
    // Whole video, picture untouched, sound removed: copy the picture stream.
    return ["-i", files.input, "-map", "0:v:0", "-c:v", "copy", "-an", "-movflags", "+faststart", files.output];
  }

  const inputs = ["-ss", num(clip.start), "-t", num(clip.duration), "-i", files.input];
  const audioOnly = s.saveAs === "mp3";
  if (music && files.music) {
    inputs.push(
      ...(music.loop ? ["-stream_loop", "-1"] : []),
      "-ss", num(music.offset),
      ...(music.loop ? [] : ["-t", num(music.remaining)]),
      "-i", files.music,
    );
  }
  // Overlays are pictures, so an MP3 has nothing to draw them on.
  const overlayFiles = audioOnly ? [] : (files.overlays ?? []).slice(0, s.overlays.length);
  for (const file of overlayFiles) inputs.push("-i", file);
  const finalSettings: RenderSettings = {
    ...s,
    music: music && files.music ? s.music : null,
    overlays: s.overlays.slice(0, overlayFiles.length),
  };

  const audio = audioChain(finalSettings, outDuration);
  if (audioOnly) {
    if (!audio) throw new NoAudioError();
    return [
      ...inputs,
      "-filter_complex", audio,
      "-map", "[aout]",
      "-t", num(outDuration),
      "-c:a", "libmp3lame",
      "-b:a", QUALITY_MP3_BITRATE[s.quality] ?? QUALITY_MP3_BITRATE.balanced,
      files.output,
    ];
  }
  const graph = [videoChain(finalSettings), audio].filter(Boolean).join(";");

  return [
    ...inputs,
    "-filter_complex", graph,
    "-map", "[vout]",
    ...(audio ? ["-map", "[aout]"] : ["-an"]),
    "-t", num(outDuration),
    "-c:v", "libx264",
    "-preset", "ultrafast",
    "-crf", String(QUALITY_CRF[s.quality] ?? QUALITY_CRF.balanced),
    // A one-second buffer keeps every stretch of the video near the cap, so the total stays under it.
    ...(s.bitrateCap
      ? ["-maxrate", `${s.bitrateCap.videoKbps}k`, "-bufsize", `${s.bitrateCap.videoKbps}k`]
      : []),
    ...(audio ? ["-c:a", "aac"] : []),
    ...(audio && s.bitrateCap?.audioKbps ? ["-b:a", `${s.bitrateCap.audioKbps}k`] : []),
    "-movflags", "+faststart",
    files.output,
  ];
}

/**
 * GIF export, pass 1: the clip's picture (same framing and overlays as a video)
 * reduced to the 256 colours that suit it best, saved as a palette image.
 */
export function buildGifPaletteArgs(
  s: RenderSettings,
  clip: { start: number; duration: number },
  files: RenderFiles,
): string[] {
  return buildGifArgs(s, clip, files, "palette");
}

function buildGifArgs(
  s: RenderSettings,
  clip: { start: number; duration: number },
  files: RenderFiles,
  pass: "palette" | "frames",
): string[] {
  const { fps } = GIF_SETTINGS[s.quality] ?? GIF_SETTINGS.balanced;
  const overlayFiles = (files.overlays ?? []).slice(0, s.overlays.length);
  // A GIF has no sound, so music never becomes an input and overlays start at 1.
  const final: RenderSettings = { ...s, music: null, overlays: s.overlays.slice(0, overlayFiles.length) };
  const inputs = ["-ss", num(clip.start), "-t", num(clip.duration), "-i", files.input];
  for (const file of overlayFiles) inputs.push("-i", file);
  const picture = videoChain(final);

  if (pass === "palette") {
    return [
      ...inputs,
      "-filter_complex", `${picture};[vout]fps=${fps},palettegen=stats_mode=diff[pal]`,
      "-map", "[pal]",
      "-frames:v", "1",
      files.output,
    ];
  }
  if (!files.palette) throw new Error("GIF palette missing");
  const paletteInput = 1 + overlayFiles.length;
  return [
    ...inputs,
    "-i", files.palette,
    "-filter_complex",
    `${picture};[vout]fps=${fps}[gifsrc];` +
      `[gifsrc][${paletteInput}:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[gif]`,
    "-map", "[gif]",
    "-t", num(clip.duration / s.speed),
    "-loop", "0",
    files.output,
  ];
}

/**
 * Where a clip's music starts and how much is left. Music plays in real time from
 * the start of the trimmed video, so a sped-up video reaches later music sooner.
 * `range` is the part of the music file to use; when looping, the offset is into
 * the cut loop file (buildLoopExtractArgs) instead.
 */
export function musicForClip(
  clipStart: number,
  timelineStart: number,
  speed: number,
  range: { start: number; end: number },
  opts: { volume: number; fade: boolean; loop: boolean },
): RenderSettings["music"] {
  const t = Math.max(0, (clipStart - timelineStart) / speed);
  const length = range.end - range.start;
  const base = { volume: opts.volume, fade: opts.fade };
  if (opts.loop && length > 0) return { ...base, offset: t % length, remaining: Infinity, loop: true };
  const offset = range.start + t;
  return { ...base, offset, remaining: range.end - offset, loop: false };
}

/** FFmpeg args that cut the chosen music range into a file that loops cleanly. */
export function buildLoopExtractArgs(input: string, start: number, end: number, output: string) {
  return ["-ss", num(start), "-t", num(end - start), "-i", input, "-vn", "-c:a", "pcm_s16le", output];
}
