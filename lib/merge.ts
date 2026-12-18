// Shared with the toolpepper.com website, which uses the same code: change it there and sync.
// Joining several videos into one MP4. Pure FFmpeg argument building (no
// browser APIs), so it can be tested against the real FFmpeg core in Node;
// lib/merge-run.ts runs it in the browser.

export interface MergePart {
  /** File name in FFmpeg's virtual file system. */
  input: string;
  /** Length in seconds, as the browser reports it. */
  duration: number;
  hasAudio: boolean;
}

// Every part is turned into the same frame rate and sound format, which the
// concat filter needs; 30 fps suits phone and screen videos alike.
export const MERGE_FPS = 30;
const SAMPLE_RATE = 48000;
// One step sharper than the editor's "Balanced", because the result is often
// edited and exported again.
export const MERGE_CRF = 20;

const num = (n: number) => String(Math.round(n * 1000) / 1000);

// Blurring a full frame is slow in WebAssembly; blur a small copy and scale it
// up instead, like the editor's blurred background (lib/render.ts).
const BLUR_DOWNSCALE = 8;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** What fills the space around a part whose shape differs from the frame. */
export type MergeBackground = "black" | "blur";

/**
 * Scales each part into `size` (black bars or a blurred copy of the part where
 * its shape differs), gives every part a sound track (silence for silent ones,
 * so the parts stay in sync) and joins them in order.
 */
export function buildMergeArgs(
  parts: MergePart[],
  size: { width: number; height: number },
  output: string,
  background: MergeBackground = "black",
): string[] {
  if (parts.length < 2) throw new Error("Choose at least two videos to merge");
  const { width: w, height: h } = size;
  const withSound = parts.some((p) => p.hasAudio);
  const inputs: string[] = [];
  const graph: string[] = [];
  const joined: string[] = [];

  parts.forEach((p, i) => {
    inputs.push("-i", p.input);
    const tail = `setsar=1,fps=${MERGE_FPS},format=yuv420p,trim=duration=${num(p.duration)},setpts=PTS-STARTPTS[v${i}]`;
    if (background === "blur") {
      const bw = even(w / BLUR_DOWNSCALE);
      const bh = even(h / BLUR_DOWNSCALE);
      graph.push(
        `[${i}:v]split[bs${i}][fs${i}]`,
        `[bs${i}]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=6:2,scale=${w}:${h}[bg${i}]`,
        `[fs${i}]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2[fg${i}]`,
        `[bg${i}][fg${i}]overlay=(W-w)/2:(H-h)/2,${tail}`,
      );
    } else {
      graph.push(
        `[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
          `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,${tail}`,
      );
    }
    joined.push(`[v${i}]`);
    if (withSound) {
      graph.push(
        p.hasAudio
          ? // Padded or cut to the picture's length, so the next part's sound starts on time.
            `[${i}:a]aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,` +
              `apad,atrim=duration=${num(p.duration)},asetpts=PTS-STARTPTS[a${i}]`
          : `anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=duration=${num(p.duration)},` +
              `aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`,
      );
      joined.push(`[a${i}]`);
    }
  });
  graph.push(`${joined.join("")}concat=n=${parts.length}:v=1:a=${withSound ? 1 : 0}[vout]${withSound ? "[aout]" : ""}`);

  return [
    ...inputs,
    "-filter_complex", graph.join(";"),
    "-map", "[vout]",
    ...(withSound ? ["-map", "[aout]", "-c:a", "aac"] : ["-an"]),
    "-c:v", "libx264",
    "-preset", "ultrafast",
    "-crf", String(MERGE_CRF),
    "-movflags", "+faststart",
    output,
  ];
}
