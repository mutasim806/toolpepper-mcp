// End-to-end: starts dist/index.js as an MCP server over stdio (like Claude Desktop would), lists a
// folder and merges it, then checks the result. Media: TEST_MEDIA (default ~/.toolpepper/media).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const media = process.env.TEST_MEDIA || path.join(os.homedir(), ".toolpepper/media");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tp-mcp-"));
// Two short clips of different shapes: a landscape one and one stored sideways (rotation metadata).
await fs.copyFile(path.join(media, "tos-10s.mov"), path.join(dir, "clip1.mov"));
await fs.copyFile(path.join(media, "tos-10s-sideways.mp4"), path.join(dir, "clip2.mp4"));
await fs.writeFile(path.join(dir, "notes.txt"), "not a video");

const client = new Client({ name: "test", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [process.env.SERVER || new URL("../dist/index.js", import.meta.url).pathname], env: { ...process.env } }));
const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => t.name).join(", "));

const show = (r) => r.content.map((c) => c.text).join("\n");
const list = await client.callTool({ name: "list_videos", arguments: { folder: dir } });
console.log("\n" + show(list));

let ok = true;
const check = (cond, msg) => { console.log((cond ? "PASS " : "FAIL ") + msg); if (!cond) ok = false; };
for (const [format, background] of [["original", "black"], ["reels", "blur"]]) {
  const t = Date.now();
  const r = await client.callTool({ name: "merge_videos", arguments: { folder: dir, format, background } }, undefined, { timeout: 30 * 60 * 1000, onprogress: () => {} });
  console.log(`\n[${format}/${background}] ${((Date.now() - t) / 1000).toFixed(1)} s\n` + show(r));
  check(!r.isError, `${format}: no error`);
}
const outs = (await fs.readdir(dir)).filter((f) => f.includes("_merged"));
check(outs.sort().join("|") === "clip1_merged (2).mp4|clip1_merged.mp4", `two results, the second not overwriting the first: ${outs.join(", ")}`);
const again = await client.callTool({ name: "list_videos", arguments: { folder: dir } });
check(!/_merged/.test(show(again)) && /2 video\(s\)/.test(show(again)), "folder listing skips earlier results");
const bad = await client.callTool({ name: "merge_videos", arguments: { files: ["relative.mp4", "b.mp4"] } });
check(bad.isError && /full path/.test(show(bad)), "relative paths are refused");
await client.close();
console.log(ok ? "\nALL PASS" : "\nSOME FAILED", "| folder:", dir);
process.exit(ok ? 0 : 1);
