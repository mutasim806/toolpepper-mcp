// Quick check with no media files (used by CI): the built server starts over stdio and lists its 5 tools.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const expected = ["cut_audio", "edit_video", "get_media_info", "list_videos", "merge_videos"];
const client = new Client({ name: "smoke-test", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [process.env.SERVER || fileURLToPath(new URL("../dist/index.js", import.meta.url))] }));
const names = (await client.listTools()).tools.map((t) => t.name).sort();
await client.close();
if (JSON.stringify(names) !== JSON.stringify(expected)) {
  console.error("FAIL: expected", expected, "got", names);
  process.exit(1);
}
console.log("PASS: 5 tools:", names.join(", "));
