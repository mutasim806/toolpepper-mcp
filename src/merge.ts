// merge_videos: the website's Merge Videos tool (lib/merge.ts, same FFmpeg filter graph) on local files.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildMergeArgs, type MergeBackground } from "../lib/merge";
import { capFrame, getOutputFormat, type OutputFormatId } from "../lib/formats";
import { getEngine, type Progress, type VideoInfo } from "./engine";

export const VIDEO_EXTENSIONS = [".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".3gp"];
const MAX_SIDE = 1080;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export const expandHome = (p: string) => (p === "~" || p.startsWith("~/") ? path.join(os.homedir(), p.slice(1)) : p);

/** Absolute, normalised path; relative paths are refused so the assistant can't guess a location. */
export function resolvePath(p: string): string {
  const full = expandHome(p.trim());
  if (!path.isAbsolute(full)) throw new Error(`Use a full path (like ~/Videos/trip or /Users/you/Videos/trip), not "${p}".`);
  return path.normalize(full);
}

const naturalSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Video files directly inside `folder`, in natural name order (clip2 before clip10), skipping earlier "_merged" results. */
export async function videosIn(folder: string): Promise<string[]> {
  const dir = resolvePath(folder);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && !e.name.startsWith(".") && VIDEO_EXTENSIONS.includes(path.extname(e.name).toLowerCase()))
    // Earlier results of this tool, so merging a folder twice doesn't merge the first result in.
    .filter((e) => !/_merged( \(\d+\))?\.mp4$/i.test(e.name))
    .map((e) => e.name)
    .sort(naturalSort)
    .map((n) => path.join(dir, n));
}

/** The merged frame: a platform shape, or the first video's shape with the shorter side at most 1080. */
export function mergeFrame(first: { width: number; height: number }, format: OutputFormatId) {
  const f = getOutputFormat(format);
  if (f.width && f.height) return { width: f.width, height: f.height };
  const size = capFrame(first, MAX_SIDE);
  return { width: even(size.width), height: even(size.height) };
}

/** "<first>_merged.mp4" next to the first video, or "…_merged (2).mp4" if that exists: never overwrites. */
export async function freeOutputPath(wanted: string): Promise<string> {
  const ext = path.extname(wanted) || ".mp4";
  const base = wanted.slice(0, wanted.length - path.extname(wanted).length);
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? `${base}${ext}` : `${base} (${i})${ext}`;
    try {
      await fs.access(candidate);
    } catch {
      return candidate;
    }
  }
  throw new Error("Couldn't find a free file name for the result.");
}

export interface MergeRequest {
  files: string[];
  format: OutputFormatId;
  background: MergeBackground;
  output?: string;
}

export interface MergeResult {
  output: string;
  engine: string;
  seconds: number;
  sizeMB: number;
  width: number;
  height: number;
  parts: { file: string; duration: number }[];
  tookSeconds: number;
}

export async function mergeVideos(req: MergeRequest, onProgress?: (done: number, total: number) => void): Promise<MergeResult> {
  if (req.files.length < 2) throw new Error("Give at least two videos to merge.");
  if (req.files.length > 50) throw new Error("That's a lot of videos; merge at most 50 at a time.");
  const files = req.files.map(resolvePath);
  for (const f of files) {
    if (!VIDEO_EXTENSIONS.includes(path.extname(f).toLowerCase())) throw new Error(`Not a video file this tool merges: ${f}`);
    const st = await fs.stat(f).catch(() => null);
    if (!st?.isFile()) throw new Error(`File not found: ${f}`);
  }
  const engine = getEngine();
  const infos: VideoInfo[] = [];
  for (const f of files) {
    const info = await engine.probe(f);
    if (!info.hasVideo) throw new Error(`No picture in ${f}; merge_videos joins videos.`);
    infos.push(info);
  }

  const size = mergeFrame(infos[0], req.format);
  const total = infos.reduce((t, i) => t + i.duration, 0);
  const parts = infos.map((info, i) => ({ input: `in${i}${path.extname(files[i])}`, duration: info.duration, hasAudio: info.hasAudio }));
  const args = buildMergeArgs(parts, size, "out.mp4", req.background);

  const wanted = req.output
    ? resolvePath(req.output)
    : path.join(path.dirname(files[0]), `${path.basename(files[0], path.extname(files[0]))}_merged.mp4`);
  if (path.extname(wanted).toLowerCase() !== ".mp4") throw new Error("The output must be an .mp4 file.");
  await fs.mkdir(path.dirname(wanted), { recursive: true });
  const output = await freeOutputPath(wanted);

  const started = Date.now();
  const progress: Progress = (t) => onProgress?.(Math.min(t, total), total);
  try {
    const inputs = Object.fromEntries(parts.map((p, i) => [p.input, files[i]]));
    await engine.run({ args, inputs, outputs: { "out.mp4": output } }, progress);
  } catch (e) {
    await fs.unlink(output).catch(() => {}); // don't leave a half-written file behind
    throw e;
  }
  const st = await fs.stat(output);
  return {
    output,
    engine: engine.name,
    seconds: Math.round(total * 10) / 10,
    sizeMB: Math.round((st.size / 1e6) * 10) / 10,
    width: size.width,
    height: size.height,
    parts: files.map((f, i) => ({ file: f, duration: Math.round(infos[i].duration * 10) / 10 })),
    tookSeconds: Math.round((Date.now() - started) / 100) / 10,
  };
}
