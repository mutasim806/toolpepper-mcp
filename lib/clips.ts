// Shared with the toolpepper.com website, which uses the same code: change it there and sync.
import type { Clip } from "@/types";

// A leftover tail shorter than this is folded into the previous clip instead of
// becoming its own sliver (e.g. an 18.4s video split at 18s stays one clip).
const MIN_TAIL_SECONDS = 1;

export interface ClipPlan {
  duration: number;
  // The part of the video to use; trimEnd null = the video's end.
  trimStart: number;
  trimEnd: number | null;
  // Clip length in seconds; null = no split, the whole trimmed range as one clip.
  split: number | null;
  // Seconds each part repeats from the end of the previous one, so a series
  // posted as separate Stories/Statuses flows without a hard cut.
  overlap: number;
}

/** The usable [start, end] of the video after trimming, clamped to its length. */
export function trimRange(plan: Pick<ClipPlan, "duration" | "trimStart" | "trimEnd">) {
  const start = Math.min(Math.max(0, plan.trimStart), plan.duration);
  const end = Math.min(plan.trimEnd ?? plan.duration, plan.duration);
  return { start, end: Math.max(start, end) };
}

/**
 * Build a list of virtual clips by slicing the trimmed timeline mathematically.
 * No video processing occurs here — only timestamp calculations.
 */
export function buildClips(plan: ClipPlan): Clip[] {
  if (!Number.isFinite(plan.duration) || plan.duration <= 0) return [];
  const { start: from, end: to } = trimRange(plan);
  const total = to - from;
  if (total <= 0) return [];
  const split = plan.split === null ? total : plan.split;
  if (!Number.isFinite(split) || split <= 0) return [];
  // Overlap can't eat more than half a clip, or parts would mostly repeat.
  const overlap = Math.min(Math.max(0, plan.overlap), split / 2);

  const clips: Clip[] = [];
  let cursor = from;
  let index = 1;

  while (cursor < to) {
    let end = Math.min(cursor + split, to);
    if (to - end < MIN_TAIL_SECONDS) end = to;
    const start = index === 1 ? cursor : Math.max(from, cursor - overlap);
    clips.push({
      id: `clip-${index}-${start.toFixed(2)}`,
      index,
      start,
      end,
      duration: end - start,
      status: "idle",
      progress: 0,
    });
    cursor = end;
    index += 1;
  }

  return clips;
}

/** Clips that "Download all" exports — every clip the user hasn't skipped. */
export function includedClips(clips: Clip[]): Clip[] {
  return clips.filter((c) => !c.skipped);
}

/**
 * "Part n of total" for a clip, counted over the clips being exported, so
 * skipping one renumbers the rest. A skipped clip downloaded on its own is
 * numbered as if it were part of the series.
 */
export function partNumber(clips: Clip[], clip: Clip): { n: number; total: number } {
  const included = includedClips(clips);
  const before = included.filter((c) => c.index < clip.index).length;
  return { n: before + 1, total: included.length + (clip.skipped ? 1 : 0) };
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
}

/** The video's name without its extension — the default start of clip file names. */
export function videoBaseName(videoName: string): string {
  const dot = videoName.lastIndexOf(".");
  return dot > 0 ? videoName.slice(0, dot) : videoName;
}

/** `base` overrides the video's name when the user picked their own file name. */
export function clipFilename(
  videoName: string,
  clip: Clip,
  suffix?: string,
  base?: string,
  ext: string = "mp4",
): string {
  const safe = sanitizeFilename(base?.trim() || videoBaseName(videoName)) || "clip";
  const tag = suffix ? `_${suffix}` : "";
  return `${safe}_clip_${String(clip.index).padStart(2, "0")}${tag}.${ext}`;
}
