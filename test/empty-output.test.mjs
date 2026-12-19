// The server must never report "Saved" for an empty file. A fake FFmpeg (FFMPEG_PATH) answers the
// probe like a real one but leaves every output empty, as FFmpeg.wasm once did under emulation.
// No media needed, so CI runs it too (not on Windows, where the fake can't be a shell script).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chmodSync, existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform === "win32") {
  console.log("SKIP on Windows");
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), "tp-mcp-empty-"));
const fake = join(dir, "fake-ffmpeg");
writeFileSync(
  fake,
  `#!/bin/sh
[ "$1" = "-version" ] && exit 0
for a in "$@"; do last="$a"; done
case " $* " in
  *" -n "*) : > "$last"; exit 0 ;;
  *) printf '  Duration: 00:00:10.00, start: 0.000000, bitrate: 128 kb/s\\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s\\n' >&2; exit 1 ;;
esac
`,
);
chmodSync(fake, 0o755);
writeFileSync(join(dir, "song.mp3"), "not really audio");

const client = new Client({ name: "empty-output-test", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [process.env.SERVER || fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    env: { ...process.env, FFMPEG_PATH: fake },
  }),
);
const r = await client.callTool({ name: "cut_audio", arguments: { file: join(dir, "song.mp3"), start: 1, end: 3 } });
await client.close();
const text = r.content.map((c) => c.text).join(" ");
const left = readdirSync(dir).filter((f) => f.startsWith("song_cut"));
const ok = r.isError && /empty file/.test(text) && !/Saved/.test(text) && left.length === 0 && existsSync(join(dir, "song.mp3"));
console.log(ok ? "PASS: empty output reported as an error and removed" : "FAIL");
console.log("  reply:", text.slice(0, 200), "| leftover:", left);
process.exit(ok ? 0 : 1);
