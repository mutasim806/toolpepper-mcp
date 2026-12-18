// cut_audio: the website's Audio Cutter (lib/audio-cut.ts buildAudioCutArgs) on a file on this computer.
import { promises as fs } from "node:fs";
import path from "node:path";
import { buildAudioCutArgs, cutFileName, normalizeSelection, outputDuration, type AudioCutOptions } from "../lib/audio-cut";
import { getEngine } from "./engine";
import { freeOutputPath, resolvePath } from "./merge";

export interface CutRequest extends Omit<AudioCutOptions, "end"> {
  file: string;
  end?: number;
  output?: string;
}

export async function cutAudio(req: CutRequest, onProgress?: (done: number, total: number) => void) {
  const file = resolvePath(req.file);
  const st = await fs.stat(file).catch(() => null);
  if (!st?.isFile()) throw new Error(`File not found: ${file}`);
  const engine = getEngine();
  const info = await engine.probe(file);
  if (!info.hasAudio) throw new Error("This file has no sound to cut.");
  if (req.start >= info.duration) throw new Error(`start is past the end (the file is ${info.duration.toFixed(1)} s long).`);
  const opts: AudioCutOptions = { ...req, end: req.end ?? info.duration };
  const sel = normalizeSelection(opts.start, opts.end, info.duration);
  const length = outputDuration({ ...opts, ...sel }, info.duration);

  const wanted = req.output ? resolvePath(req.output) : path.join(path.dirname(file), cutFileName(path.basename(file), req.format));
  if (path.extname(wanted).toLowerCase() !== `.${req.format}`) throw new Error(`The output must end in .${req.format}.`);
  await fs.mkdir(path.dirname(wanted), { recursive: true });
  const output = await freeOutputPath(wanted);

  const input = `input${path.extname(file)}`;
  const outName = `out.${req.format}`;
  const started = Date.now();
  try {
    await engine.run(
      { args: buildAudioCutArgs(input, outName, info.duration, opts), inputs: { [input]: file }, outputs: { [outName]: output } },
      (t) => onProgress?.(Math.min(t, length), length),
    );
  } catch (e) {
    await fs.unlink(output).catch(() => {});
    throw e;
  }
  return {
    output,
    seconds: Math.round(length * 10) / 10,
    kept: req.mode === "keep" ? sel : null,
    removed: req.mode === "remove" ? sel : null,
    sourceSeconds: Math.round(info.duration * 10) / 10,
    sizeMB: Math.round(((await fs.stat(output)).size / 1e6) * 100) / 100,
    engine: engine.name,
    tookSeconds: Math.round((Date.now() - started) / 100) / 10,
  };
}
