// toolpepper-mcp: ToolPepper's video tools for AI assistants, over the Model Context Protocol (stdio).
// Everything runs on this computer; no file is uploaded anywhere.
import { promises as fs } from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { getEngine } from "./engine";
import { mergeVideos, resolvePath, videosIn } from "./merge";
import { editVideo } from "./edit";
import { cutAudio } from "./audio";
import { parseTime } from "../lib/audio-cut";

const VERSION = "0.1.4";
const server = new McpServer({ name: "toolpepper", version: VERSION });

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (e: unknown) => ({ ...text(`Error: ${e instanceof Error ? e.message : String(e)}`), isError: true });

/** A time as seconds (83.5) or text ("1:23.5", "1:02:05"). */
const time = (what: string) => z.union([z.number().nonnegative(), z.string()]).optional().describe(`${what}: seconds (e.g. 83.5) or "m:ss" (e.g. "1:23.5")`);
function seconds(v: number | string | undefined, name: string): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "number") return v;
  const t = parseTime(v);
  if (t === null || t < 0) throw new Error(`${name} "${v}" isn't a time; use seconds (83.5) or m:ss (1:23.5).`);
  return t;
}

/** Sends MCP progress notifications (at most once a second) when the client asked for them. */
function progressSender(extra: { _meta?: { progressToken?: string | number }; sendNotification: (n: any) => Promise<void> }, verb: string) {
  const token = extra._meta?.progressToken;
  let last = 0;
  return (done: number, total: number) => {
    if (token === undefined || Date.now() - last < 1000) return;
    last = Date.now();
    void extra
      .sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: Math.round(done * 10) / 10, total: Math.round(total * 10) / 10, message: `${verb}: ${Math.round((done / Math.max(total, 0.001)) * 100)}%` } })
      .catch(() => {});
  };
}

server.registerTool(
  "list_videos",
  {
    title: "List videos in a folder",
    description:
      "Lists the video files (MP4, MOV, M4V, WebM, MKV, AVI, 3GP) directly inside a folder on this computer, in name order, with each one's length, size and whether it has sound. Use it before merge_videos to check which videos will be joined and in what order.",
    inputSchema: { folder: z.string().describe("Full path of the folder, e.g. ~/Videos/trip") },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ folder }) => {
    try {
      const files = await videosIn(folder);
      if (!files.length) return text(`No video files found in ${folder}.`);
      const engine = getEngine();
      const rows: string[] = [];
      for (const [i, f] of files.entries()) {
        const st = await fs.stat(f);
        try {
          const info = await engine.probe(f);
          rows.push(`${i + 1}. ${path.basename(f)}: ${info.duration.toFixed(1)} s, ${info.width}×${info.height}, ${(st.size / 1e6).toFixed(1)} MB, ${info.hasAudio ? "with sound" : "no sound"}`);
        } catch {
          rows.push(`${i + 1}. ${path.basename(f)}: couldn't be read as a video`);
        }
      }
      return text(`${files.length} video(s) in ${folder}:\n${rows.join("\n")}`);
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "merge_videos",
  {
    title: "Merge videos into one MP4",
    description:
      "Joins several videos into one MP4, in order, on this computer (nothing is uploaded). Give either `files` (in the order to join them) or `folder` (every video in it, in name order). Videos of a different shape are fitted into the frame with black bars or a blurred background. Sound is kept; silent videos get silence so everything stays in sync. Never overwrites a file: the result is saved next to the first video as <first name>_merged.mp4 unless `output` is given. Same engine as the free Merge Videos tool at https://toolpepper.com/merge-videos.",
    inputSchema: {
      files: z.array(z.string()).min(2).optional().describe("Full paths of the videos, in the order to join them"),
      folder: z.string().optional().describe("Merge every video in this folder, in name order (used when `files` is not given)"),
      format: z
        .enum(["original", "reels", "instagram-post", "facebook-post"])
        .default("original")
        .describe("Frame shape: original = the first video's shape (max 1080p); reels = 9:16 (TikTok, Reels, Shorts); instagram-post = 4:5; facebook-post = 1:1"),
      background: z.enum(["black", "blur"]).default("black").describe("What fills the space around videos of another shape"),
      output: z.string().optional().describe("Full path for the result (.mp4). Default: next to the first video"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async ({ files, folder, format, background, output }, extra) => {
    try {
      const list = files?.length ? files : folder ? await videosIn(folder) : [];
      if (list.length < 2) return fail(new Error(folder && !files?.length ? `Found ${list.length} video(s) in ${folder}; need at least two.` : "Give `files` (two or more) or a `folder`."));
      const result = await mergeVideos({ files: list, format, background, output }, progressSender(extra, "Merging"));
      return text(
        [
          `Merged ${result.parts.length} videos into ${result.output}`,
          `${result.seconds} s, ${result.width}×${result.height}, ${result.sizeMB} MB (took ${result.tookSeconds} s with ${result.engine}).`,
          "Order:",
          ...result.parts.map((p, i) => `${i + 1}. ${path.basename(p.file)} (${p.duration} s)`),
        ].join("\n"),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "get_media_info",
  {
    title: "Video or audio file info",
    description: "Length, picture size (after rotation), file size and whether there is sound, for one video or audio file on this computer. Use it to plan trims, splits and cuts.",
    inputSchema: { file: z.string().describe("Full path of the file, e.g. ~/Videos/trip.mp4") },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ file }) => {
    try {
      const full = resolvePath(file);
      const st = await fs.stat(full).catch(() => null);
      if (!st?.isFile()) throw new Error(`File not found: ${full}`);
      const info = await getEngine().probe(full);
      return text(
        [
          `${path.basename(full)}: ${info.duration.toFixed(2)} s, ${(st.size / 1e6).toFixed(1)} MB`,
          info.hasVideo ? `Picture: ${info.width}×${info.height}` : "No picture (audio only)",
          info.hasAudio ? "Has sound" : "No sound",
        ].join("\n"),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "edit_video",
  {
    title: "Edit, split, convert or compress a video",
    description: [
      "ToolPepper's video editor on a file on this computer (nothing is uploaded). One call can do any mix of:",
      "trim (trim_start/trim_end); split into parts of split_seconds (e.g. 90 for WhatsApp Status, 60 for Shorts/Stories), with overlap and \"Part 1/3\" numbers;",
      "resize for TikTok/Reels/Shorts (format reels = 9:16), Instagram post (4:5) or square (1:1), fitting with black/colour bars or a blurred background, or filling (cropping);",
      "crop (crop.aspect and/or a box), rotate, mirror; change speed (0.5–2×);",
      "mute or change the volume, add music (with loop and fades); add a text caption and a logo/watermark;",
      "compress (quality, resolution, max_size_mb e.g. 25 for Discord/email, 64 for WhatsApp);",
      "and save as MP4, MP3 (just the sound) or GIF.",
      "Never overwrites: results are saved next to the video (or in output_folder) as <name>_edited.mp4, <name>_reels.mp4, <name>.mp3, <name>.gif, or <name>_clip_01.mp4… when split.",
      "Same engine as the free tools at https://toolpepper.com/video-tools.",
    ].join(" "),
    inputSchema: {
      file: z.string().describe("Full path of the video, e.g. ~/Videos/trip.mov"),
      trim_start: time("Start of the part to keep"),
      trim_end: time("End of the part to keep (default: the end)"),
      split_seconds: z.number().min(1).optional().describe("Split into parts this long (the last part may be shorter). Leave out for one video"),
      overlap: z.number().min(0).default(0).describe("Seconds each part repeats from the end of the previous one (at most half a part)"),
      part_numbers: z.union([z.boolean(), z.object({ prefix: z.string().max(20).default("Part"), position: z.enum(["top", "bottom"]).default("top") })]).default(false).describe('Show "Part 1/3" on each part when splitting. true, or { prefix, position }'),
      format: z.enum(["original", "reels", "instagram-post", "facebook-post"]).default("original").describe("Frame shape: original (keeps the shape); reels = 9:16 1080×1920 (TikTok, Reels, Shorts, Stories); instagram-post = 4:5 1080×1350; facebook-post = 1:1 1080×1080"),
      fit: z.enum(["fit", "fill"]).default("fit").describe("For a new shape: fit = whole picture with bars or blur around it; fill = fill the frame, cropping the edges"),
      background: z.enum(["color", "blur"]).default("color").describe("With fit: colour bars (background_color) or a blurred copy of the video"),
      background_color: z.string().default("#000000").describe("Bar colour as #rrggbb"),
      fill_position: z.number().min(0).max(1).default(0.5).describe("With fill: which part to keep, 0 = left/top, 0.5 = centre, 1 = right/bottom"),
      rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0).describe("Turn clockwise by this many degrees"),
      flip: z.boolean().default(false).describe("Mirror left to right (after rotating)"),
      crop: z
        .object({
          aspect: z.enum(["1:1", "4:5", "9:16", "16:9"]).optional().describe("Crop to this shape, as large as fits; centred unless a box is given"),
          x: z.number().min(0).max(1).optional(),
          y: z.number().min(0).max(1).optional(),
          width: z.number().min(0.05).max(1).optional(),
          height: z.number().min(0.05).max(1).optional(),
        })
        .optional()
        .describe("Area to keep. Box values are fractions (0–1) of the rotated picture: x,y = top-left corner. E.g. { aspect: \"1:1\" } or { x: 0, y: 0, width: 0.5, height: 1 } for the left half"),
      speed: z.number().min(0.5).max(2).default(1).describe("Playback speed, 0.5 (slow motion) to 2 (twice as fast); sound keeps its pitch"),
      mute: z.boolean().default(false).describe("Remove the original sound"),
      volume: z.number().min(0).max(1).default(1).describe("Volume of the original sound, 0–1"),
      music: z
        .object({
          file: z.string().describe("Full path of an audio (or video) file"),
          start: time("Where in the music to start"),
          end: time("Where in the music to stop"),
          volume: z.number().min(0).max(1).default(1),
          fade: z.boolean().default(false).describe("Fade the music in and out on each part"),
          loop: z.boolean().default(false).describe("Repeat the music if it's shorter than the video"),
        })
        .optional()
        .describe("Background music or voiceover, mixed with the original sound (set mute to replace it)"),
      text: z
        .object({
          text: z.string().max(100),
          position: z.enum(["top", "middle", "bottom"]).default("bottom"),
          size: z.enum(["s", "m", "l"]).default("m"),
          style: z.enum(["pill", "outline", "light"]).default("pill").describe("pill = white on a dark box; outline = white with a black outline; light = dark on a white box"),
        })
        .optional()
        .describe("A caption on the video (up to 100 characters, wraps to 4 lines)"),
      logo: z
        .object({
          file: z.string().describe("Full path of a PNG (transparent works best), JPG or WebP"),
          corner: z.enum(["tl", "tr", "bl", "br"]).default("tr").describe("Top-left, top-right, bottom-left, bottom-right"),
          size: z.enum(["s", "m", "l"]).default("m"),
          opacity: z.number().min(0.2).max(1).default(0.9),
        })
        .optional()
        .describe("A logo or watermark in a corner"),
      quality: z.enum(["small", "balanced", "high"]).default("balanced").describe("small = smaller file, high = sharper; for MP3: 128/192/320 kbps; for GIF: 240/360/480p at 10/12/15 fps"),
      resolution: z.enum(["full", "1080p", "720p", "480p"]).default("full").describe("Cap the picture's shorter side (never upscales)"),
      max_size_mb: z.number().optional().describe("MP4 only: keep each file under this many MB (e.g. 25 for Discord, 64 for WhatsApp); may lower the resolution"),
      save_as: z.enum(["mp4", "mp3", "gif"]).default("mp4").describe("mp4 = video; mp3 = only the sound; gif = silent animated GIF (keep it short)"),
      output_folder: z.string().optional().describe("Folder for the results (default: the video's folder)"),
      name: z.string().optional().describe("Start of the result file names (default: the video's name)"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (a, extra) => {
    try {
      const aspects: Record<string, number> = { "1:1": 1, "4:5": 4 / 5, "9:16": 9 / 16, "16:9": 16 / 9 };
      const labels = a.part_numbers === true ? { prefix: "Part", position: "top" as const } : a.part_numbers || undefined;
      const result = await editVideo(
        {
          file: a.file,
          trimStart: seconds(a.trim_start, "trim_start"),
          trimEnd: seconds(a.trim_end, "trim_end"),
          splitSeconds: a.split_seconds,
          overlap: a.overlap,
          partNumbers: labels,
          format: a.format,
          fit: a.fit,
          background: a.background,
          padColor: a.background_color,
          fillPosition: a.fill_position,
          rotate: a.rotate,
          flip: a.flip,
          crop: a.crop ? { ...a.crop, aspect: a.crop.aspect ? aspects[a.crop.aspect] : undefined } : undefined,
          speed: a.speed,
          mute: a.mute,
          volume: a.volume,
          music: a.music ? { ...a.music, start: seconds(a.music.start, "music.start"), end: seconds(a.music.end, "music.end") } : undefined,
          text: a.text,
          logo: a.logo,
          quality: a.quality,
          resolution: a.resolution === "full" ? null : Number(a.resolution.slice(0, -1)),
          maxSizeMB: a.max_size_mb,
          saveAs: a.save_as,
          outputFolder: a.output_folder,
          name: a.name,
        },
        progressSender(extra, "Exporting"),
      );
      const f = result.frame ? `, ${result.frame.width}×${result.frame.height}` : "";
      return text(
        [
          `Saved ${result.outputs.length} file(s)${f} (took ${result.tookSeconds} s with ${result.engine}):`,
          ...result.outputs.map((o) => `- ${o.file} (${o.seconds} s, ${o.sizeMB} MB; from ${o.start}–${o.end} s of the source)`),
          ...result.notes.map((n) => `Note: ${n}`),
        ].join("\n"),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "cut_audio",
  {
    title: "Cut an audio file",
    description:
      "ToolPepper's Audio Cutter on a file on this computer (nothing is uploaded): keep a part of an audio file (or a video's sound), or remove a part and join the rest; optional fade in/out; save as MP3, M4A (AAC) or WAV. E.g. make a ringtone, trim silence, cut a song. Never overwrites: saves <name>_cut.<format> next to the file unless `output` is given. Same engine as https://toolpepper.com/audio-cutter.",
    inputSchema: {
      file: z.string().describe("Full path of the audio or video file"),
      start: time("Start of the selection (default 0)"),
      end: time("End of the selection (default: the end)"),
      mode: z.enum(["keep", "remove"]).default("keep").describe("keep = save only the selection; remove = cut the selection out and join the rest"),
      fade_in: z.number().min(0).max(10).default(0).describe("Seconds of fade-in at the start of the result"),
      fade_out: z.number().min(0).max(10).default(0).describe("Seconds of fade-out at the end of the result"),
      format: z.enum(["mp3", "m4a", "wav"]).default("mp3"),
      quality: z.enum(["small", "balanced", "high"]).default("balanced").describe("MP3 128/192/320 kbps, M4A 96/160/256 kbps; WAV is uncompressed"),
      output: z.string().optional().describe("Full path for the result (default: next to the file)"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (a, extra) => {
    try {
      const r = await cutAudio(
        { file: a.file, start: seconds(a.start, "start") ?? 0, end: seconds(a.end, "end"), mode: a.mode, fadeIn: a.fade_in, fadeOut: a.fade_out, format: a.format, quality: a.quality, output: a.output },
        progressSender(extra, "Cutting"),
      );
      const sel = r.kept ?? r.removed!;
      return text(
        `Saved ${r.output} (${r.seconds} s, ${r.sizeMB} MB; ${r.kept ? "kept" : "removed"} ${sel.start.toFixed(1)}–${sel.end.toFixed(1)} s of ${r.sourceSeconds} s; took ${r.tookSeconds} s with ${r.engine}).`,
      );
    } catch (e) {
      return fail(e);
    }
  },
);

await server.connect(new StdioServerTransport());
console.error(`toolpepper-mcp ${VERSION} ready (${getEngine().name})`);
