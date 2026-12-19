// Same code as the toolpepper.com website uses: when you change it, keep both copies in step.
export type OutputFormatId =
  "original" | "reels" | "instagram-post" | "facebook-post";

export type FitMode = "fit" | "crop";

export interface OutputFormat {
  id: OutputFormatId;
  label: string;
  ratio: string;
  // null = keep the source resolution.
  width: number | null;
  height: number | null;
}

// Each platform's recommended upload resolution. TikTok, Instagram and Facebook
// all use the same 9:16 frame for short-form video, so they share one "Reels" preset.
export const OUTPUT_FORMATS: OutputFormat[] = [
  {
    id: "original",
    label: "Original",
    ratio: "Source",
    width: null,
    height: null,
  },
  {
    id: "reels",
    label: "Reels",
    ratio: "9:16 · TikTok, Instagram, Facebook",
    width: 1080,
    height: 1920,
  },
  {
    id: "instagram-post",
    label: "Instagram Post",
    ratio: "4:5",
    width: 1080,
    height: 1350,
  },
  {
    id: "facebook-post",
    label: "Facebook Post",
    ratio: "1:1",
    width: 1080,
    height: 1080,
  },
];

// How each format is drawn (fit/fill, background, crop) lives in lib/render.ts.
export function getOutputFormat(id: OutputFormatId): OutputFormat {
  return OUTPUT_FORMATS.find((f) => f.id === id) ?? OUTPUT_FORMATS[0];
}

export const DEFAULT_PAD_COLOR = "#000000";

/** Accepts only #rrggbb, since the value is spliced into an FFmpeg filter string. */
export function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

// Export "Resolution" caps on the frame's shorter side; null keeps the size
// the format gives (1080 wide for social formats, the source for Original).
export const RESOLUTIONS = [null, 1080, 720, 480] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

/** Scales a frame down (never up) so its shorter side is at most `cap`, keeping even sides for H.264. */
export function capFrame(size: { width: number; height: number }, cap: number | null) {
  const short = Math.min(size.width, size.height);
  if (!cap || short <= cap) return size;
  const k = cap / short;
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { width: even(size.width), height: even(size.height) };
}

// What a download is: the edited video, only its sound as an MP3, or a silent animated GIF.
export const SAVE_AS = ["mp4", "mp3", "gif"] as const;
export type SaveAs = (typeof SAVE_AS)[number];
/** What one download is called in buttons and messages. */
export const SAVE_AS_NOUN: Record<SaveAs, string> = { mp4: "video", mp3: "MP3", gif: "GIF" };
