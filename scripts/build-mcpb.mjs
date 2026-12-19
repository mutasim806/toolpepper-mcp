// Builds the Claude Desktop bundle: `npm run mcpb` → dist-mcpb/toolpepper-mcp.mcpb
//
// A .mcpb is a zip that Claude Desktop installs with a double-click and runs with its own Node, so the
// user needs no Node.js or terminal. Layout inside the zip:
//   manifest.json, icon.png, LICENSE
//   server/index.js   the whole server bundled into one file (MCP SDK, zod and lib/ included)
//   fonts/            Inter Bold for text overlays (found as ../fonts from server/index.js)
//   node_modules/     only what can't be bundled: @ffmpeg/core (the FFmpeg.wasm core) and
//                     @napi-rs/canvas with its native part for every Claude Desktop platform
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const root = new URL("..", import.meta.url).pathname;
const out = join(root, "build/mcpb");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
const versionOf = (name) => lock.packages[`node_modules/${name}`].version;

// Claude Desktop runs on macOS (Apple Silicon and Intel) and Windows (x64 and Arm).
const CANVAS_PLATFORMS = ["darwin-arm64", "darwin-x64", "win32-x64-msvc", "win32-arm64-msvc"];

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "server"), { recursive: true });

// 1. The server in one file. Native canvas and the wasm core stay outside the bundle.
await build({
  entryPoints: [join(root, "src/index.ts")],
  outfile: join(out, "server/index.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  external: ["@napi-rs/canvas", "@ffmpeg/core"],
  // Bundled CommonJS dependencies may call require(); give the ESM file one.
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  logLevel: "warning",
});
writeFileSync(join(out, "package.json"), JSON.stringify({ name: "toolpepper-mcp-bundle", private: true, type: "module" }, null, 2) + "\n");

// 2. Manifest (version from package.json), icon, licence, fonts.
const manifest = JSON.parse(readFileSync(join(root, "mcpb/manifest.json"), "utf8"));
manifest.version = pkg.version;
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
cpSync(join(root, "mcpb/icon.png"), join(out, "icon.png"));
cpSync(join(root, "LICENSE"), join(out, "LICENSE"));
cpSync(join(root, "fonts"), join(out, "fonts"), { recursive: true });

// 3. @ffmpeg/core: only the CommonJS build that require("@ffmpeg/core") loads (js + wasm).
const core = join(root, "node_modules/@ffmpeg/core");
const coreOut = join(out, "node_modules/@ffmpeg/core");
mkdirSync(join(coreOut, "dist"), { recursive: true });
cpSync(join(core, "package.json"), join(coreOut, "package.json"));
cpSync(join(core, "dist/umd"), join(coreOut, "dist/umd"), { recursive: true });

// 4. @napi-rs/canvas plus each platform's native package, fetched from npm at the locked version.
const canvasVersion = versionOf("@napi-rs/canvas");
cpSync(join(root, "node_modules/@napi-rs/canvas"), join(out, "node_modules/@napi-rs/canvas"), { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "tp-mcpb-"));
try {
  for (const platform of CANVAS_PLATFORMS) {
    const name = `@napi-rs/canvas-${platform}`;
    const dest = join(out, "node_modules", name);
    const local = join(root, "node_modules", name);
    if (existsSync(local)) {
      cpSync(local, dest, { recursive: true });
      continue;
    }
    const tgz = execFileSync("npm", ["pack", `${name}@${canvasVersion}`, "--silent", "--pack-destination", tmp], { encoding: "utf8" }).trim().split("\n").pop();
    mkdirSync(dest, { recursive: true });
    execFileSync("tar", ["-xzf", join(tmp, tgz), "-C", dest, "--strip-components=1"]);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// 5. Check the manifest and pack.
const mcpb = join(root, "node_modules/.bin/mcpb");
execFileSync(mcpb, ["validate", join(out, "manifest.json")], { stdio: "inherit" });
mkdirSync(join(root, "dist-mcpb"), { recursive: true });
// A fixed name, so releases/latest/download/toolpepper-mcp.mcpb always gets the newest one (the version is in the manifest).
const file = join(root, "dist-mcpb", "toolpepper-mcp.mcpb");
rmSync(file, { force: true });
execFileSync(mcpb, ["pack", out, file], { stdio: "inherit" });
console.log(`\nBuilt ${file}`);
