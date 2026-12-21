// End-to-end for edit_video, cut_audio and get_media_info: starts dist/index.js over stdio (like an
// AI app would), runs every editor feature on short test clips and checks each result by probing it.
// Media: TEST_MEDIA (default ~/.toolpepper/media). Results stay in the printed folder for a look.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createCanvas } from "@napi-rs/canvas";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const media = process.env.TEST_MEDIA || path.join(os.homedir(), ".toolpepper/media");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tp-mcp-edit-"));
const copy = async (from, to) => (await fs.copyFile(path.join(media, from), path.join(dir, to)), path.join(dir, to));
const video = await copy("tos-10s.mov", "trip.mov"); // 10 s, 1920×800, with sound
const webm = await copy("tos-6s.webm", "short.webm");
const song = await copy("song.mp3", "song.mp3");
// A logo: an orange circle on a transparent background.
const logoCanvas = createCanvas(200, 200);
const lc = logoCanvas.getContext("2d");
lc.fillStyle = "#ff6a00";
lc.beginPath();
lc.arc(100, 100, 90, 0, Math.PI * 2);
lc.fill();
const logo = path.join(dir, "logo.png");
await fs.writeFile(logo, await logoCanvas.encode("png"));

const client = new Client({ name: "test", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [process.env.SERVER || new URL("../dist/index.js", import.meta.url).pathname], env: { ...process.env } }));
console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));

const show = (r) => r.content.map((c) => c.text).join("\n");
let ok = true;
const check = (cond, msg) => { console.log((cond ? "PASS " : "FAIL ") + msg); if (!cond) ok = false; };
const call = async (name, args) => {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 30 * 60 * 1000, onprogress: () => {} });
  console.log(`\n[${name}] ${((Date.now() - t) / 1000).toFixed(1)} s\n${show(r)}`);
  return r;
};
const info = async (file) => {
  const r = show(await client.callTool({ name: "get_media_info", arguments: { file } }));
  const m = r.match(/: ([\d.]+) s/);
  const p = r.match(/Picture: (\d+)×(\d+)/);
  return { seconds: m ? Number(m[1]) : NaN, width: p ? Number(p[1]) : 0, height: p ? Number(p[2]) : 0, sound: /Has sound/.test(r) };
};
const near = (a, b, tol = 0.35) => Math.abs(a - b) <= tol;
const files = (r) => [...show(r).matchAll(/^- (.+) \([\d.]+ s,/gm)].map((m) => m[1]);

const src = await info(video);
check(src.width === 1920 && src.height === 800 && src.sound && near(src.seconds, 10, 0.1), `get_media_info: ${JSON.stringify(src)}`);

// 1. Trim, split with overlap and part numbers, Reels with a blurred background, text and logo.
let r = await call("edit_video", {
  file: video, trim_start: "0:01", trim_end: 9, split_seconds: 3, overlap: 0.5, part_numbers: true,
  format: "reels", background: "blur", text: { text: "Tears of Steel, split by an AI assistant", position: "bottom", style: "outline" },
  logo: { file: logo, corner: "tr", size: "s" },
});
let out = files(r);
check(!r.isError && out.length === 3, `split into 3 parts: ${out.map((f) => path.basename(f)).join(", ")}`);
for (const [i, f] of out.entries()) {
  const m = await info(f);
  check(m.width === 1080 && m.height === 1920 && m.sound && near(m.seconds, [3, 3.5, 2.5][i]), `part ${i + 1}: 1080×1920, ${m.seconds} s, sound`);
}

// 1b. Only the sound removed from the whole video: the picture is copied (same size, no re-encode).
{
  const t0 = Date.now();
  const r1 = await call("edit_video", { file: video, mute: true });
  const secs = (Date.now() - t0) / 1000;
  const f = files(r1)[0];
  const m1 = f ? await info(f) : {};
  const mb = f ? (await fs.stat(f)).size / 1e6 : 0;
  const srcMB = (await fs.stat(video)).size / 1e6;
  check(!r1.isError && m1.width === 1920 && m1.height === 800 && !m1.sound && near(m1.seconds, 10, 0.1) && secs < 3 && mb > srcMB * 0.8 && mb <= srcMB,
    `mute only = picture copied: ${m1.width}×${m1.height}, ${m1.seconds} s, sound ${m1.sound}, ${mb.toFixed(2)} of ${srcMB.toFixed(2)} MB, ${secs.toFixed(1)} s`);
}

// 2. Crop square, rotate, mirror, 2× speed, muted, 720p.
r = await call("edit_video", { file: video, crop: { aspect: "1:1" }, rotate: 90, flip: true, speed: 2, mute: true, resolution: "720p" });
out = files(r);
let m = out[0] ? await info(out[0]) : {};
check(!r.isError && m.width === 720 && m.height === 720 && !m.sound && near(m.seconds, 5), `crop+rotate+speed+mute: ${m.width}×${m.height}, ${m.seconds} s, sound ${m.sound}`);

// 3. Fill a square frame from the left, with looping music replacing the sound, high quality.
r = await call("edit_video", { file: video, format: "facebook-post", fit: "fill", fill_position: 0, mute: true, music: { file: song, start: 2, end: 5, loop: true, fade: true, volume: 0.8 }, quality: "high", name: "trip square" });
out = files(r);
m = out[0] ? await info(out[0]) : {};
check(!r.isError && m.width === 1080 && m.height === 1080 && m.sound && near(m.seconds, 10) && /trip_square_facebook-post\.mp4$/.test(out[0]), `fill + looping music: ${path.basename(out[0] ?? "")} ${m.width}×${m.height}, ${m.seconds} s, sound ${m.sound}`);

// 4. Compress under 1 MB.
r = await call("edit_video", { file: video, max_size_mb: 1 });
out = files(r);
const bytes = out[0] ? (await fs.stat(out[0])).size : Infinity;
check(!r.isError && bytes < 1e6, `max_size_mb 1: ${(bytes / 1e6).toFixed(2)} MB`);

// 5. Sound only, as MP3, slowed down.
r = await call("edit_video", { file: video, save_as: "mp3", speed: 0.5, trim_end: 4 });
out = files(r);
m = out[0] ? await info(out[0]) : {};
check(!r.isError && out[0]?.endsWith("trip.mp3") && m.sound && m.width === 0 && near(m.seconds, 8), `MP3: ${m.seconds} s`);

// 6. GIF from a WebM with a caption, colour bars in 4:5.
r = await call("edit_video", { file: webm, save_as: "gif", quality: "small", format: "instagram-post", background_color: "#ffffff", text: { text: "GIF", position: "top", style: "light" } });
out = files(r);
m = out[0] ? await info(out[0]) : {};
check(!r.isError && out[0]?.endsWith(".gif") && m.width === 240 && m.height === 300, `GIF: ${m.width}×${m.height}`);

// 7. Errors an assistant can act on.
r = await call("edit_video", { file: video, save_as: "mp3", mute: true });
check(r.isError && /muted/.test(show(r)), "MP3 of a muted video explains why");
r = await call("edit_video", { file: song });
check(r.isError && /cut_audio/.test(show(r)), "an audio file points to cut_audio");
r = await call("edit_video", { file: "trip.mov" });
check(r.isError && /full path/.test(show(r)), "relative paths are refused");

// 8. Audio Cutter: keep a part with fades as M4A; remove a part as WAV.
r = await call("cut_audio", { file: song, start: "0:02", end: 7.5, fade_in: 1, fade_out: 2, format: "m4a" });
m = await info(path.join(dir, "song_cut.m4a"));
check(!r.isError && near(m.seconds, 5.5, 0.1), `cut_audio keep: ${m.seconds} s`);
const songLen = (await info(song)).seconds;
r = await call("cut_audio", { file: song, start: 1, end: 3, mode: "remove", format: "wav" });
m = await info(path.join(dir, "song_cut.wav"));
check(!r.isError && near(m.seconds, songLen - 2, 0.1), `cut_audio remove: ${m.seconds} s of ${songLen} s`);
r = await call("cut_audio", { file: song, start: 1, end: 2 });
check(!r.isError && /song_cut\.mp3/.test(show(r)), "cut_audio default MP3");

await client.close();
console.log(ok ? "\nALL PASS" : "\nSOME FAILED", "| folder:", dir);
process.exit(ok ? 0 : 1);
