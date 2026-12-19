// Same code as the toolpepper.com website uses: when you change it, keep both copies in step.
// "Fit under" size for MP4 exports: each clip is kept under this many MB by
// capping the bitrate (the Quality setting still applies below the cap, so
// simple videos stay smaller). 1 MB = 1,000,000 bytes, the smaller reading, so
// a file is also under the limit where 1 MB means 1,048,576 bytes.

// Quick picks in the Export tab; any other size can be typed in.
export const TARGET_SIZES = [10, 20, 25, 50, 100] as const;
export const TARGET_MIN_MB = 1;
export const TARGET_MAX_MB = 2000;

// Room for the MP4 container and for the encoder going a little over the cap.
const SAFETY = 0.92;
// Below this the picture breaks up into blocks; the editor suggests splitting instead.
export const MIN_USEFUL_VIDEO_KBPS = 150;
const MIN_VIDEO_KBPS = 60;

export interface BitrateCap {
  videoKbps: number;
  audioKbps: number;
}

/** Bitrates that keep a clip of `seconds` (after speed changes) under `targetMb`. */
export function bitrateCap(targetMb: number, seconds: number, hasAudio: boolean): BitrateCap {
  // The encoder's buffer can hold up to one extra second of video, so count it.
  const totalKbps = (targetMb * 8000 * SAFETY) / (Math.max(seconds, 0.1) + 1);
  // Sound gets a fair share but never more than it needs.
  const audioKbps = !hasAudio ? 0 : totalKbps >= 1000 ? 128 : totalKbps >= 400 ? 96 : 64;
  const videoKbps = Math.max(MIN_VIDEO_KBPS, Math.floor(totalKbps - audioKbps));
  return { videoKbps, audioKbps };
}

/**
 * Largest shorter side that still looks clean at this bitrate: squeezing a
 * 1080p picture into a small file looks worse than a sharp 480p one.
 * null = no extra limit.
 */
export function resolutionForBitrate(videoKbps: number): number | null {
  if (videoKbps >= 2500) return null;
  if (videoKbps >= 1200) return 720;
  if (videoKbps >= 500) return 480;
  return 360;
}

/** The smaller of the user's Resolution choice and the size-based limit. */
export function combinedResolution(user: number | null, bySize: number | null): number | null {
  if (user === null) return bySize;
  if (bySize === null) return user;
  return Math.min(user, bySize);
}
