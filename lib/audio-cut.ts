// Shared with the toolpepper.com website, which uses the same code: change it there and sync.
/**
 * Audio Cutter: the pure part (no browser APIs), so it can be checked against
 * the real FFmpeg.wasm core in Node. Cuts a part out of an audio file (or the
 * sound of a video): keeps the selection, or removes it and joins the rest,
 * with optional fades, saved as MP3, M4A (AAC) or WAV.
 */

export type CutMode = "keep" | "remove";
export type AudioFormat = "mp3" | "m4a" | "wav";
export type AudioQuality = "small" | "balanced" | "high";

export interface AudioCutOptions {
  /** Selection in seconds of the source. */
  start: number;
  end: number;
  mode: CutMode;
  /** Fade lengths in seconds (0 = none), at the start and end of the result. */
  fadeIn: number;
  fadeOut: number;
  format: AudioFormat;
  quality: AudioQuality;
}

export const AUDIO_FORMATS: { value: AudioFormat; label: string; mime: string; hint: string }[] = [
  { value: "mp3", label: "MP3", mime: "audio/mpeg", hint: "Plays everywhere" },
  { value: "m4a", label: "M4A (AAC)", mime: "audio/mp4", hint: "Smaller at the same quality; iPhone and Mac friendly" },
  { value: "wav", label: "WAV", mime: "audio/wav", hint: "Uncompressed, for editing elsewhere; large files" },
];

/** Bitrate per Quality, for MP3 and M4A. WAV is uncompressed. */
export const AUDIO_BITRATE: Record<AudioFormat, Record<AudioQuality, string> | null> = {
  mp3: { small: "128k", balanced: "192k", high: "320k" },
  m4a: { small: "96k", balanced: "160k", high: "256k" },
  wav: null,
};

export const FADE_OPTIONS = [0, 1, 2, 3, 5] as const;

/** Shortest piece we cut, so a slip of the handles can't make an empty file. */
export const MIN_CUT_SECONDS = 0.1;

const num = (n: number) => String(Math.round(n * 1000) / 1000);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The selection made valid for a source of this length: inside it, start before end, at least MIN_CUT_SECONDS. */
export function normalizeSelection(start: number, end: number, duration: number) {
  const s = clamp(Math.min(start, end), 0, Math.max(0, duration - MIN_CUT_SECONDS));
  const e = clamp(Math.max(start, end), s + MIN_CUT_SECONDS, duration);
  return { start: s, end: e };
}

/** How long the result is: the selection, or everything except it. */
export function outputDuration(o: Pick<AudioCutOptions, "start" | "end" | "mode">, duration: number) {
  const { start, end } = normalizeSelection(o.start, o.end, duration);
  return o.mode === "keep" ? end - start : start + (duration - end);
}

/** Fades never overlap: each takes at most half the result. */
const fadeLengths = (o: Pick<AudioCutOptions, "fadeIn" | "fadeOut">, length: number) => ({
  fi: Math.min(o.fadeIn, length / 2),
  fo: Math.min(o.fadeOut, length / 2),
});

/** Where a moment of the source lands in the result (the preview uses it to apply the fades). */
export function resultTime(t: number, o: Pick<AudioCutOptions, "start" | "end" | "mode">) {
  if (o.mode === "keep") return t - o.start;
  return t < o.start ? t : t - (o.end - o.start);
}

/** Volume (0–1) at a moment of the result, matching the afade filters below. */
export function fadeGain(at: number, length: number, o: Pick<AudioCutOptions, "fadeIn" | "fadeOut">) {
  const { fi, fo } = fadeLengths(o, length);
  let g = 1;
  if (fi > 0) g = Math.min(g, Math.max(0, at / fi));
  if (fo > 0) g = Math.min(g, Math.max(0, (length - at) / fo));
  return g;
}

function fades(o: AudioCutOptions, length: number): string[] {
  const { fi, fo } = fadeLengths(o, length);
  const out: string[] = [];
  if (fi > 0) out.push(`afade=t=in:st=0:d=${num(fi)}`);
  if (fo > 0) out.push(`afade=t=out:st=${num(Math.max(0, length - fo))}:d=${num(fo)}`);
  return out;
}

function codecArgs(o: AudioCutOptions): string[] {
  const rate = AUDIO_BITRATE[o.format]?.[o.quality];
  if (o.format === "mp3") return ["-c:a", "libmp3lame", "-b:a", rate!];
  if (o.format === "m4a") return ["-c:a", "aac", "-b:a", rate!, "-movflags", "+faststart"];
  return ["-c:a", "pcm_s16le"];
}

/**
 * FFmpeg arguments for one cut. `duration` is the source's length (from the
 * browser), used to place the removed part and the fade-out.
 */
export function buildAudioCutArgs(input: string, output: string, duration: number, opts: AudioCutOptions): string[] {
  const { start, end } = normalizeSelection(opts.start, opts.end, duration);
  const length = outputDuration({ ...opts, start, end }, duration);
  const fx = fades(opts, length);
  // Only the first sound track; pictures (video, cover art) are dropped.
  const common = ["-vn", "-sn", "-dn", "-map_metadata", "-1"];

  if (opts.mode === "keep") {
    // A filter trim, not `-ss` before the input: seeking into an MP3 that way
    // leaves ~70 ms of silence at the start of the cut (measured).
    const af = [`atrim=start=${num(start)}:end=${num(end)}`, "asetpts=PTS-STARTPTS", ...fx].join(",");
    return ["-i", input, "-map", "0:a:0", ...common, "-af", af, ...codecArgs(opts), "-y", output];
  }

  // Remove the selection: join what's before and after it.
  const parts: string[] = [];
  if (start >= MIN_CUT_SECONDS) parts.push(`[0:a:0]atrim=end=${num(start)},asetpts=PTS-STARTPTS[a${parts.length}]`);
  if (duration - end >= MIN_CUT_SECONDS) parts.push(`[0:a:0]atrim=start=${num(end)},asetpts=PTS-STARTPTS[a${parts.length}]`);
  if (parts.length === 0) throw new Error("Nothing would be left after removing the selection");
  const joined = parts.length === 2 ? "[a0][a1]concat=n=2:v=0:a=1" : "[a0]anull";
  const graph = [...parts, `${joined}${fx.length ? `,${fx.join(",")}` : ""}[out]`].join(";");
  return ["-i", input, "-filter_complex", graph, "-map", "[out]", ...common, ...codecArgs(opts), "-y", output];
}

/** "song.mp3" → "song_cut.mp3" (or .m4a/.wav). */
export function cutFileName(source: string, format: AudioFormat) {
  const base = source.replace(/\.[^.]+$/, "") || "audio";
  return `${base}_cut.${format}`;
}

/** 83.25 → "1:23.3"; 3725 → "1:02:05.0". */
export function formatTime(seconds: number) {
  const t = Math.max(0, seconds);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = (t % 60).toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "1:23.3", "83.3", "1:02:05" → seconds; null when it isn't a time. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length > 3 || parts.some((p) => p === "" || isNaN(Number(p)))) return null;
  return parts.reduce((t, p) => t * 60 + Number(p), 0);
}
