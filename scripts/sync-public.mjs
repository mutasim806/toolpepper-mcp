// Copies the MCP server into the public toolpepper-mcp repo, which builds on its own:
// mcp/ becomes the repo root and the website files it shares (lib/*.ts, types/index.ts)
// go into lib/ and types/, with imports rewritten to match. Usage:
//   node scripts/sync-public.mjs [target]   (default ~/.toolpepper/repos/toolpepper-mcp)
// The target's .git is kept; everything else is replaced, so run it before each release.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mcp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.resolve(mcp, "..");
const target = path.resolve(process.argv[2] || path.join(os.homedir(), ".toolpepper/repos/toolpepper-mcp"));

// The website's pure modules the server imports (keep in step with mcp/src imports).
const SHARED = ["lib/audio-cut.ts", "lib/clips.ts", "lib/crop.ts", "lib/formats.ts", "lib/merge.ts", "lib/overlays.ts", "lib/render.ts", "lib/target-size.ts", "types/index.ts"];
const COPY = ["README.md", "package.json", "package-lock.json", "server.json", ".gitignore", "fonts", "src", "test", "scripts"];
const NOTE = "// Shared with the toolpepper.com website, which uses the same code: change it there and sync.\n";

await fs.mkdir(target, { recursive: true });
for (const entry of await fs.readdir(target)) if (entry !== ".git") await fs.rm(path.join(target, entry), { recursive: true, force: true });

for (const item of COPY) await fs.cp(path.join(mcp, item), path.join(target, item), { recursive: true });
for (const file of SHARED) {
  const text = await fs.readFile(path.join(site, file), "utf8");
  await fs.mkdir(path.dirname(path.join(target, file)), { recursive: true });
  // A "use client" directive has to stay the first statement.
  const out = text.startsWith('"use client"') ? text.replace(/^"use client";\n/, `"use client";\n${NOTE}`) : NOTE + text;
  await fs.writeFile(path.join(target, file), out);
}
// src/ imports ../../lib/x from inside the website repo; here lib/ sits next to src/.
for (const file of await fs.readdir(path.join(target, "src"))) {
  const p = path.join(target, "src", file);
  await fs.writeFile(p, (await fs.readFile(p, "utf8")).replaceAll('from "../../lib/', 'from "../lib/'));
}
const tsconfig = JSON.parse(await fs.readFile(path.join(mcp, "tsconfig.json"), "utf8"));
tsconfig.compilerOptions.baseUrl = ".";
tsconfig.compilerOptions.paths = { "@/*": ["./*"] };
tsconfig.include = ["src/**/*.ts", "lib/**/*.ts", "types/**/*.ts"];
await fs.writeFile(path.join(target, "tsconfig.json"), JSON.stringify(tsconfig, null, 2) + "\n");
await fs.writeFile(
  path.join(target, "LICENSE"),
  `MIT License

Copyright (c) 2026 ToolPepper (https://toolpepper.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
);
console.log(`Synced to ${target}`);
