// Runs FFmpeg for the MCP tools, on the user's own computer.
// Uses a native `ffmpeg` (FFMPEG_PATH, or `ffmpeg` on PATH) when there is one: it reads the files
// in place and is much faster. Otherwise it falls back to FFmpeg.wasm (the same engine the
// toolpepper.com website runs in the browser), which needs no install but keeps the files in memory.
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readStreamInfo } from "../lib/render";

export interface MediaInfo {
  duration: number;
  hasVideo: boolean;
  /** Display size, after any rotation stored in the file (e.g. iPhone portrait videos); 0 without a picture. */
  width: number;
  height: number;
  hasAudio: boolean;
  /** H.264 4:2:0 picture without rotation: removing only the sound can copy it (lib/render.ts canCopyPicture). */
  copyablePicture: boolean;
}
export type VideoInfo = MediaInfo;

export type Progress = (seconds: number) => void;

/** Reads duration, size and sound from `ffmpeg -i` output (the same for native and wasm). */
export function parseInfo(log: string): MediaInfo {
  const d = log.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  // Cover art in an MP3 shows up as a video stream too; it isn't a video.
  const v = log.match(/Stream #\d+:\d+[^\n]*Video:(?![^\n]*\(attached pic\))[^\n]*?(\d{2,5})x(\d{2,5})/);
  const hasAudio = /Stream #\d+:\d+[^\n]*Audio:/.test(log);
  if (!d || (!v && !hasAudio)) throw new Error("This file doesn't look like a video or audio file FFmpeg can read.");
  const duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  let width = v ? Number(v[1]) : 0;
  let height = v ? Number(v[2]) : 0;
  const rot = log.match(/rotation of (-?\d+(?:\.\d+)?) degrees|rotate\s*:\s*(-?\d+)/);
  const deg = rot ? Math.abs(Math.round(Number(rot[1] ?? rot[2]))) % 180 : 0;
  if (deg === 90) [width, height] = [height, width];
  return { duration, hasVideo: Boolean(v), width, height, hasAudio, copyablePicture: readStreamInfo(log).copyablePicture };
}

const timeIn = (line: string) => {
  const m = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

function findNativeFfmpeg(): string | null {
  for (const bin of [process.env.FFMPEG_PATH, "ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"]) {
    if (!bin) continue;
    try {
      if (spawnSync(bin, ["-version"], { stdio: "ignore" }).status === 0) return bin;
    } catch {
      /* not there */
    }
  }
  return null;
}

/**
 * One FFmpeg run. `args` name files by short virtual names; `inputs` and `outputs`
 * map those names to real paths on this computer. Outputs are never overwritten.
 */
export interface Job {
  args: string[];
  inputs: Record<string, string>;
  outputs: Record<string, string>;
}

export interface Engine {
  name: string;
  probe(file: string): Promise<MediaInfo>;
  run(job: Job, onProgress?: Progress): Promise<void>;
}

/** The error for an output FFmpeg left empty (it once happened under emulation and was reported as saved). */
function emptyOutput(file: string) {
  return new Error(`FFmpeg made an empty file for ${path.basename(file)}, so nothing was saved. Try again; if it keeps happening, install FFmpeg (e.g. "brew install ffmpeg").`);
}

/** After a native run: every output must exist and have content. An empty one is removed. */
async function checkOutputs(job: Job) {
  for (const file of Object.values(job.outputs)) {
    const size = await fs.stat(file).then((s) => s.size, () => -1);
    if (size > 0) continue;
    if (size === 0) await fs.rm(file, { force: true });
    throw size === 0 ? emptyOutput(file) : new Error(`FFmpeg finished but didn't make ${path.basename(file)}.`);
  }
}

class NativeEngine implements Engine {
  name: string;
  constructor(private bin: string) {
    this.name = `native FFmpeg (${bin})`;
  }
  probe(file: string) {
    return new Promise<MediaInfo>((resolve, reject) => {
      const p = spawn(this.bin, ["-hide_banner", "-nostdin", "-i", file]);
      let log = "";
      p.stderr.on("data", (d) => (log += d));
      p.on("error", reject);
      p.on("close", () => {
        try {
          resolve(parseInfo(log));
        } catch (e) {
          reject(e);
        }
      });
    });
  }
  run(job: Job, onProgress?: Progress) {
    const map = new Map(Object.entries({ ...job.inputs, ...job.outputs }));
    // "-n" (never overwrite) instead of any "-y" in the args.
    const real = job.args.filter((a) => a !== "-y").map((a) => map.get(a) ?? a);
    return new Promise<void>((resolve, reject) => {
      const p = spawn(this.bin, ["-hide_banner", "-nostdin", "-n", ...real]);
      let tail = "";
      p.stderr.on("data", (d) => {
        const s = String(d);
        tail = (tail + s).slice(-4000);
        const t = timeIn(s);
        if (t !== null) onProgress?.(t);
      });
      p.on("error", reject);
      p.on("close", (code) =>
        code === 0
          ? checkOutputs(job).then(resolve, reject)
          : reject(new Error(`FFmpeg failed (${code}): ${tail.split("\n").slice(-6).join(" ")}`)),
      );
    });
  }
}

// FFmpeg.wasm keeps every file in memory; past this it's better to install FFmpeg.
const WASM_MAX_BYTES = 1.5e9;

class WasmEngine implements Engine {
  name = "FFmpeg.wasm (no FFmpeg installed; slower)";
  private async core(onLine?: (l: string) => void) {
    const require = createRequire(import.meta.url);
    const createCore = require("@ffmpeg/core");
    const lines: string[] = [];
    const push = (l: string) => {
      lines.push(l);
      if (lines.length > 200) lines.shift();
      onLine?.(l);
    };
    const core = await createCore({});
    // @ffmpeg/core 0.12 sends FFmpeg's console output here (not to print/printErr).
    core.setLogger(({ message }: { message: string }) => push(message));
    return { core, lines };
  }
  async probe(file: string) {
    const { core, lines } = await this.core();
    const name = `in${path.extname(file)}`;
    core.FS.writeFile(name, await fs.readFile(file));
    core.exec("-hide_banner", "-i", name);
    return parseInfo(lines.join("\n"));
  }
  async run(job: Job, onProgress?: Progress) {
    let total = 0;
    for (const f of new Set(Object.values(job.inputs))) total += (await fs.stat(f)).size;
    if (total > WASM_MAX_BYTES)
      throw new Error(`These files add up to ${(total / 1e9).toFixed(1)} GB, too much for FFmpeg.wasm. Install FFmpeg (e.g. "brew install ffmpeg") and try again.`);
    const { core, lines } = await this.core((l) => {
      const t = timeIn(l);
      if (t !== null) onProgress?.(t);
    });
    for (const [name, file] of Object.entries(job.inputs)) core.FS.writeFile(name, await fs.readFile(file));
    const rc = core.exec(...job.args);
    if (rc !== 0) throw new Error(`FFmpeg failed (${rc}): ${lines.slice(-6).join(" ")}`);
    const results: [string, Uint8Array][] = [];
    for (const [name, file] of Object.entries(job.outputs)) {
      try {
        results.push([file, core.FS.readFile(name)]);
      } catch {
        throw new Error(`FFmpeg failed (${rc}): ${lines.slice(-6).join(" ")}`);
      }
    }
    for (const [file, data] of results) if (data.length === 0) throw emptyOutput(file);
    for (const [file, data] of results) await fs.writeFile(file, data, { flag: "wx" });
  }
}

let engine: Engine | null = null;
export function getEngine(): Engine {
  if (!engine) {
    const bin = process.env.TOOLPEPPER_WASM === "1" ? null : findNativeFfmpeg();
    engine = bin ? new NativeEngine(bin) : new WasmEngine();
  }
  return engine;
}
