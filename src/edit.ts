// edit_video: the website's video editor (Trim & split, Resize & rotate, Crop, Text & logo,
// Music, Export) on a file on this computer. The FFmpeg command comes from the same pure
// builders the website uses (lib/render.ts buildClipArgs, lib/clips.ts buildClips…), and the
// per-clip steps below follow lib/process.ts processClip, so results match toolpepper.com.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildClips, clipFilename, partNumber, sanitizeFilename, trimRange, videoBaseName } from "../lib/clips";
import { clampCrop, cropForAspect, cropPixels, croppedSize, isFullCrop, orientedSize, type CropRect } from "../lib/crop";
import { capFrame, getOutputFormat, isHexColor, type OutputFormatId, type SaveAs } from "../lib/formats";
import { partLabelText, type CaptionSettings, type LabelPosition, type LogoStyle, type OverlaySpec } from "../lib/overlays";
import {
  GIF_SETTINGS,
  NoAudioError,
  buildClipArgs,
  canCopyPicture,
  buildGifPaletteArgs,
  buildLoopExtractArgs,
  musicForClip,
  type BackgroundStyle,
  type Quality,
  type RenderSettings,
  type Rotation,
} from "../lib/render";
import { bitrateCap, combinedResolution, resolutionForBitrate, TARGET_MAX_MB, TARGET_MIN_MB } from "../lib/target-size";
import { getEngine, type MediaInfo } from "./engine";
import { freeOutputPath, resolvePath } from "./merge";
import { loadLogo, renderOverlayPngs } from "./overlays";

export interface EditRequest {
  file: string;
  trimStart?: number;
  trimEnd?: number;
  /** Seconds per part; undefined = one clip. */
  splitSeconds?: number;
  overlap?: number;
  format: OutputFormatId;
  fit: "fit" | "fill";
  background: BackgroundStyle;
  padColor: string;
  fillPosition: number;
  rotate: Rotation;
  flip: boolean;
  /** Fractions (0–1) of the picture after rotating and mirroring, and/or an aspect to crop to. */
  crop?: { aspect?: number; x?: number; y?: number; width?: number; height?: number };
  speed: number;
  mute: boolean;
  volume: number;
  music?: { file: string; start?: number; end?: number; volume: number; fade: boolean; loop: boolean };
  text?: CaptionSettings;
  partNumbers?: { prefix: string; position: LabelPosition };
  logo?: { file: string } & LogoStyle;
  quality: Quality;
  resolution: number | null;
  maxSizeMB?: number;
  saveAs: SaveAs;
  outputFolder?: string;
  name?: string;
}

export interface EditResult {
  outputs: { file: string; start: number; end: number; seconds: number; sizeMB: number }[];
  source: MediaInfo;
  frame: { width: number; height: number } | null;
  engine: string;
  tookSeconds: number;
  notes: string[];
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Checks the request against what the website allows, with messages an assistant can act on. */
function validate(r: EditRequest, info: MediaInfo) {
  if (!info.hasVideo) throw new Error("This file has no picture. For audio files, use cut_audio.");
  if (r.speed < 0.5 || r.speed > 2) throw new Error("speed must be between 0.5 and 2.");
  if (r.volume < 0 || r.volume > 1) throw new Error("volume must be between 0 and 1 (1 = unchanged).");
  if (r.music && (r.music.volume < 0 || r.music.volume > 1)) throw new Error("music volume must be between 0 and 1.");
  if (r.logo && (r.logo.opacity < 0.2 || r.logo.opacity > 1)) throw new Error("logo opacity must be between 0.2 and 1.");
  if (r.splitSeconds !== undefined && r.splitSeconds < 1) throw new Error("split_seconds must be at least 1.");
  if (r.maxSizeMB !== undefined && (r.maxSizeMB < TARGET_MIN_MB || r.maxSizeMB > TARGET_MAX_MB))
    throw new Error(`max_size_mb must be between ${TARGET_MIN_MB} and ${TARGET_MAX_MB}.`);
  if (r.padColor && !isHexColor(r.padColor)) throw new Error('background_color must look like "#000000".');
  if (r.text && !r.text.text.trim()) throw new Error("text is empty.");
  if (r.text && r.text.text.length > 100) throw new Error("text can be at most 100 characters.");
}

/** The crop rectangle in fractions, from an aspect ("square, centred") and/or a box. */
function cropRect(r: EditRequest, source: MediaInfo): CropRect | null {
  if (!r.crop) return null;
  const box: CropRect = { x: r.crop.x ?? 0, y: r.crop.y ?? 0, w: r.crop.width ?? 1, h: r.crop.height ?? 1 };
  const picture = orientedSize(source, r.rotate);
  const rect = r.crop.aspect ? cropForAspect(r.crop.aspect, picture, r.crop.width ? box : null) : clampCrop(box);
  return isFullCrop(rect) ? null : rect;
}

export async function editVideo(req: EditRequest, onProgress?: (done: number, total: number) => void): Promise<EditResult> {
  const file = resolvePath(req.file);
  const st = await fs.stat(file).catch(() => null);
  if (!st?.isFile()) throw new Error(`File not found: ${file}`);
  const engine = getEngine();
  const source = await engine.probe(file);
  validate(req, source);
  const notes: string[] = [];

  const plan = { duration: source.duration, trimStart: req.trimStart ?? 0, trimEnd: req.trimEnd ?? null, split: req.splitSeconds ?? null, overlap: req.overlap ?? 0 };
  const clips = buildClips(plan);
  if (!clips.length) throw new Error(`Nothing to export: check trim_start/trim_end (the video is ${round(source.duration)} s long).`);
  if (clips.length > 200) throw new Error(`That would make ${clips.length} parts; use a longer split_seconds (at most 200 parts).`);
  const { start: timelineStart } = trimRange(plan);

  const format = getOutputFormat(req.format);
  const gif = req.saveAs === "gif";
  const audioOnly = req.saveAs === "mp3";
  const crop = audioOnly ? null : cropRect(req, source);
  if (gif && clips.some((c) => c.duration / req.speed > 15)) notes.push("GIFs longer than 15 s get large; consider trimming or splitting.");
  if (req.maxSizeMB && req.saveAs !== "mp4") notes.push("max_size_mb only applies to MP4, so it was ignored.");

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "toolpepper-"));
  const ext = path.extname(file);
  const inputs: Record<string, string> = { [`input${ext}`]: file };
  const written: string[] = [];
  const started = Date.now();
  try {
    // Music: the chosen range of the audio file, cut into a loopable WAV when looping.
    let musicInput: string | undefined;
    let musicRange: { start: number; end: number } | null = null;
    if (req.music && !gif) {
      const mFile = resolvePath(req.music.file);
      const mInfo = await engine.probe(mFile);
      if (!mInfo.hasAudio) throw new Error(`No sound in the music file ${mFile}.`);
      const start = Math.min(Math.max(0, req.music.start ?? 0), mInfo.duration);
      const end = Math.min(req.music.end ?? mInfo.duration, mInfo.duration);
      if (end - start < 0.5) throw new Error("The music range is too short (under 0.5 s).");
      musicRange = { start, end };
      if (req.music.loop) {
        const loop = path.join(tmp, "music_loop.wav");
        await engine.run({ args: buildLoopExtractArgs(`music${path.extname(mFile)}`, start, end, "music_loop.wav"), inputs: { [`music${path.extname(mFile)}`]: mFile }, outputs: { "music_loop.wav": loop } });
        inputs["music_loop.wav"] = loop;
        musicInput = "music_loop.wav";
      } else {
        musicInput = `music${path.extname(mFile)}`;
        inputs[musicInput] = mFile;
      }
    }
    const logoImage = req.logo && !audioOnly ? await loadLogo(resolvePath(req.logo.file)) : null;

    const outDir = req.outputFolder ? resolvePath(req.outputFolder) : path.dirname(file);
    await fs.mkdir(outDir, { recursive: true });
    const videoName = path.basename(file);
    const tag = req.saveAs === "mp4" && req.format !== "original" ? req.format : undefined;
    const base = sanitizeFilename(req.name?.trim() || videoBaseName(videoName)) || "video";

    const totalOut = clips.reduce((t, c) => t + c.duration / req.speed, 0);
    let doneOut = 0;
    const outputs: EditResult["outputs"] = [];
    let lastFrame: { width: number; height: number } | null = null;

    for (const clip of clips) {
      const outDuration = clip.duration / req.speed;
      const music = musicRange ? musicForClip(clip.start, timelineStart, req.speed, musicRange, req.music!) : null;
      const part = partNumber(clips, clip);
      const spec: OverlaySpec = {
        label: req.partNumbers && part.total > 1 ? { text: partLabelText(req.partNumbers.prefix, part.n, part.total), position: req.partNumbers.position } : null,
        caption: req.text ?? null,
        logo: logoImage ? { corner: req.logo!.corner, size: req.logo!.size, opacity: req.logo!.opacity, image: logoImage as unknown as ImageBitmap } : null,
      };

      // Same sizing as processClip: "Fit under" caps the bitrate and may lower the resolution;
      // GIFs get their small size per quality; Original at full size is passed through.
      const hasAudio = (source.hasAudio && !req.mute && req.volume > 0) || Boolean(music && music.remaining > 0);
      const cap = req.saveAs === "mp4" && req.maxSizeMB ? bitrateCap(req.maxSizeMB, outDuration, hasAudio) : null;
      const videoCap = cap ? combinedResolution(req.resolution, resolutionForBitrate(cap.videoKbps)) : req.resolution;
      const frameCap = gif ? Math.min(req.resolution ?? Infinity, GIF_SETTINGS[req.quality].side) : videoCap;
      const frame = audioOnly
        ? null
        : format.width && format.height
          ? capFrame({ width: format.width, height: format.height }, frameCap)
          : capFrame(croppedSize(source, req.rotate, crop), frameCap);
      lastFrame = frame;
      const size = frame && (gif || format.width || frameCap) ? frame : null;

      const clipInputs = { ...inputs };
      const overlays: { x: number; y: number }[] = [];
      const overlayFiles: string[] = [];
      if (frame && (spec.label || spec.caption || spec.logo)) {
        for (const [i, o] of (await renderOverlayPngs(spec, frame)).entries()) {
          const name = `overlay_${i}.png`;
          const real = path.join(tmp, `c${clip.index}_${name}`);
          await fs.writeFile(real, o.data);
          clipInputs[name] = real;
          overlayFiles.push(name);
          overlays.push({ x: o.x, y: o.y });
        }
      }

      const settings: RenderSettings = {
        format,
        size,
        fit: req.fit === "fill" ? "crop" : "fit",
        background: req.background,
        padColor: req.padColor,
        cropFocus: req.fillPosition,
        rotation: req.rotate,
        flip: req.flip,
        crop: crop ? cropPixels(crop, orientedSize(source, req.rotate)) : null,
        speed: req.speed,
        quality: req.quality,
        bitrateCap: cap,
        saveAs: req.saveAs,
        sourceHasAudio: source.hasAudio,
        muteOriginal: req.mute,
        originalVolume: req.volume,
        music,
        overlays,
      };
      // Only the sound removed from the whole video: copy the picture instead of re-encoding it.
      settings.copyPicture = source.copyablePicture && canCopyPicture(settings, clip, source.duration);

      const outName = clips.length === 1
        ? req.saveAs === "mp4" ? `${base}_${tag ?? "edited"}.mp4` : `${base}.${req.saveAs}`
        : clipFilename(videoName, clip, tag, req.name, req.saveAs);
      const output = await freeOutputPath(path.join(outDir, outName));
      const progress = (t: number) => onProgress?.(doneOut + Math.min(t, outDuration), totalOut);
      try {
        let palette: string | undefined;
        if (gif) {
          palette = path.join(tmp, `c${clip.index}_palette.png`);
          await engine.run({ args: buildGifPaletteArgs(settings, clip, { input: `input${ext}`, overlays: overlayFiles, output: "palette.png" }), inputs: clipInputs, outputs: { "palette.png": palette } });
          clipInputs["palette.png"] = palette;
        }
        let args: string[];
        try {
          args = buildClipArgs(settings, clip, { input: `input${ext}`, music: musicInput, overlays: overlayFiles, palette: palette ? "palette.png" : undefined, output: `out.${req.saveAs}` });
        } catch (e) {
          if (e instanceof NoAudioError)
            throw new Error(source.hasAudio ? "No sound to save as MP3: the original sound is muted. Set mute to false or add music." : "This video has no sound track, so there's nothing to save as MP3.");
          throw e;
        }
        await engine.run({ args, inputs: clipInputs, outputs: { [`out.${req.saveAs}`]: output } }, progress);
        written.push(output);
      } catch (e) {
        await fs.unlink(output).catch(() => {}); // don't leave a half-written file behind
        throw e;
      }
      doneOut += outDuration;
      onProgress?.(doneOut, totalOut);
      const size2 = (await fs.stat(output)).size;
      outputs.push({ file: output, start: round(clip.start, 2), end: round(clip.end, 2), seconds: round(outDuration), sizeMB: round(size2 / 1e6, 2) });
    }
    return { outputs, source, frame: lastFrame, engine: engine.name, tookSeconds: round((Date.now() - started) / 1000), notes };
  } catch (e) {
    // A failed part fails the whole edit; the parts already made stay, and are named in the error.
    if (written.length) throw new Error(`${e instanceof Error ? e.message : String(e)} (finished before the error: ${written.join(", ")})`);
    throw e;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
