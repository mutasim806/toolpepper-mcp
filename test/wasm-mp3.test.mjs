// MP3 with the built-in FFmpeg.wasm (TOOLPEPPER_WASM=1, even where FFmpeg is installed). Under x86-64
// emulation its MP3 encoder (LAME) sometimes crashed or wrote an empty file; this checks real machines.
// No media needed: it writes a 6-second WAV of tones and noise, then cuts it to MP3 a few times.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "tp-mcp-mp3-"));
const wav = join(dir, "tone.wav");
{
  const rate = 44100, seconds = 6, ch = 2, n = rate * seconds;
  const b = Buffer.alloc(44 + n * ch * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * ch * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * ch * 2, 28); b.writeUInt16LE(ch * 2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * ch * 2, 40);
  let seed = 1;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const v = 0.3 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * Math.sin(2 * Math.PI * 1760 * t * (1 + t / 6)) + 0.15 * noise();
    for (let c = 0; c < ch; c++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * (c ? 0.8 : 1))) * 32767), 44 + (i * ch + c) * 2);
  }
  writeFileSync(wav, b);
}

const client = new Client({ name: "wasm-mp3-test", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [process.env.SERVER || fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    env: { ...process.env, TOOLPEPPER_WASM: "1" },
  }),
);
let fails = 0;
for (const [i, quality] of ["balanced", "high", "small"].entries()) {
  const out = join(dir, `cut_${i}.mp3`);
  const r = await client.callTool({ name: "cut_audio", arguments: { file: wav, start: 0.5, end: 5, format: "mp3", quality, output: out } }, undefined, { timeout: 300000 });
  const text = r.content.map((c) => c.text).join(" ");
  const info = r.isError ? null : await client.callTool({ name: "get_media_info", arguments: { file: out } });
  const secs = info && !info.isError ? Number((info.content[0].text.match(/([\d.]+) s/) || [])[1]) : NaN;
  const size = r.isError ? 0 : statSync(out).size;
  const ok = !r.isError && size > 1000 && Math.abs(secs - 4.5) < 0.2;
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} MP3 ${quality}: ${ok ? `${secs} s, ${size} bytes` : text.slice(0, 300)}`);
}
await client.close();
console.log(fails ? `FAILED ${fails} of 3 (platform: ${process.platform} ${process.arch})` : `ALL PASS (platform: ${process.platform} ${process.arch})`);
process.exit(fails ? 1 : 0);
