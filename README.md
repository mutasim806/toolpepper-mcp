# toolpepper-mcp

[![toolpepper-mcp MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/mutasim806/toolpepper-mcp/badges/score.svg)](https://glama.ai/mcp/servers/mutasim806/toolpepper-mcp)
[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/mutasim806/toolpepper-mcp)

Free video and audio tools from [ToolPepper](https://toolpepper.com) for AI assistants, over the
[Model Context Protocol](https://modelcontextprotocol.io). Ask Claude (or any MCP app) things like:

> "Split ~/Videos/talk.mp4 into 90-second parts for WhatsApp Status, with Part 1/5 on each."
> "Make ~/Desktop/trip.mov a 9:16 Reel with a blurred background and the caption 'Lisbon 2026'."
> "Compress ~/Movies/demo.mov under 25 MB for Discord."
> "Merge all the videos in ~/Videos/trip into one video."
> "Cut seconds 0:30 to 0:55 out of ~/Music/song.mp3 as a ringtone with a 2-second fade."

Everything runs **on your own computer**. Your files are never uploaded anywhere.

## Tools

| Tool | What it does |
|---|---|
| `edit_video` | The full ToolPepper video editor in one call: **trim**; **split** into parts (with overlap and "Part 1/3" numbers); **resize** for TikTok/Reels/Shorts (9:16), Instagram (4:5) or square (1:1), with bars, a blurred background or filling; **crop**, **rotate**, **mirror**; **speed** 0.5–2×; **mute** or change the volume; add **music** (loop, fades); add a **text caption** and a **logo/watermark**; **compress** (quality, resolution, or a size limit like 25 MB); save as **MP4, MP3 or GIF**. |
| `merge_videos` | Joins videos into one MP4, in order: `files` (your order) or a `folder` (name order), in the first video's shape or 9:16, 4:5, 1:1, with black bars or a blurred background. |
| `cut_audio` | Keeps a part of an audio file (or a video's sound), or removes a part and joins the rest; fades; MP3, M4A or WAV. |
| `list_videos` | The videos in a folder, in name order, with length, size and sound. |
| `get_media_info` | Length, picture size and sound of one video or audio file. |

Results are saved next to the original (or where you say) and **never overwrite** a file:
`trip_edited.mp4`, `trip_reels.mp4`, `trip_clip_01.mp4`…, `trip.mp3`, `trip.gif`, `trip_merged.mp4`, `song_cut.mp3`,
or `… (2).mp4` when that name is taken.

It builds the same FFmpeg commands as the free tools on [toolpepper.com](https://toolpepper.com/video-tools),
and draws text, part numbers and logos with the same layout and font (Inter), so results match the website.

## Install

### Claude Desktop: one click, no Node.js needed

[![Download for Claude Desktop](https://img.shields.io/badge/Claude_Desktop-Download_toolpepper--mcp.mcpb-D97757?style=for-the-badge)](https://github.com/mutasim806/toolpepper-mcp/releases/latest/download/toolpepper-mcp.mcpb)

1. Download [`toolpepper-mcp.mcpb`](https://github.com/mutasim806/toolpepper-mcp/releases/latest/download/toolpepper-mcp.mcpb) (65 MB, macOS and Windows).
2. Double-click it (or drag it onto Claude Desktop, or use Settings → Extensions → Advanced settings → Install Extension…).
3. Click **Install**, then ask Claude to do something with a video, using its full path.

Claude Desktop runs it with its own Node.js. Release notes: [Releases](https://github.com/mutasim806/toolpepper-mcp/releases).

### Claude Desktop with Node.js, Cursor and others

Needs Node.js 18 or newer. Add this to the app's MCP config (Claude Desktop: Settings → Developer → Edit Config;
Cursor: `~/.cursor/mcp.json`), then restart the app:

```json
{
  "mcpServers": {
    "toolpepper": {
      "command": "npx",
      "args": ["-y", "toolpepper-mcp"]
    }
  }
}
```

Use one way in Claude Desktop, not both, or the tools show up twice.

### Claude Code

```bash
claude mcp add toolpepper -- npx -y toolpepper-mcp
```

### VS Code

Add to `.vscode/mcp.json`, then use the tools from Copilot Chat in agent mode:

```json
{
  "servers": {
    "toolpepper": { "type": "stdio", "command": "npx", "args": ["-y", "toolpepper-mcp"] }
  }
}
```

More help: [toolpepper.com/mcp](https://toolpepper.com/mcp).

## On Glama

[![toolpepper-mcp MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/mutasim806/toolpepper-mcp/badges/card.svg)](https://glama.ai/mcp/servers/mutasim806/toolpepper-mcp)

toolpepper-mcp is listed on [Glama](https://glama.ai/mcp/servers/mutasim806/toolpepper-mcp). There you can:

- browse its tools and their parameters, and check its quality and maintenance score
- try it online in the [MCP Inspector](https://glama.ai/mcp/inspector) before installing it

## Speed: install FFmpeg if you can

If `ffmpeg` is installed (`brew install ffmpeg` on a Mac, or set `FFMPEG_PATH`), it is used directly
and merging is fast. Without it, toolpepper-mcp falls back to FFmpeg.wasm, the same engine the website
runs in your browser: no install needed, but slower, and it keeps the videos in memory (up to about 1.5 GB in total).

Measured with FFmpeg.wasm on a MacBook Pro (M1 Pro): two 10-second 1080p clips merged in 20 s
(original shape) and 37 s (9:16 with a blurred background); an 8-second 1080p clip split into three
9:16 parts with a blurred background, text and a logo in 17 s; cutting audio takes under a second.

## Develop

```bash
npm install
npm test       # builds, then starts the server over stdio and runs every tool on short test clips
npm run mcpb   # builds the Claude Desktop bundle: dist-mcpb/toolpepper-mcp.mcpb
```

To test the bundle's own server, unpack it (`npx mcpb unpack dist-mcpb/toolpepper-mcp.mcpb /tmp/tp`) and run the tests
with `SERVER=/tmp/tp/server/index.js node test/edit.test.mjs`.

The tests read short clips from `TEST_MEDIA` (default `~/.toolpepper/media`): `tos-10s.mov`, `tos-10s-sideways.mp4`,
`tos-6s.webm` and `song.mp3`, cut from the open movie *Tears of Steel* (© Blender Foundation, CC BY 3.0).

`lib/` holds the same pure builders the toolpepper.com website uses (`lib/render.ts`, `lib/clips.ts`, `lib/crop.ts`, `lib/overlays.ts`,
`lib/target-size.ts`, `lib/merge.ts`, `lib/audio-cut.ts`), so the website and the MCP server build the
same FFmpeg command.

MIT licence. The bundled Inter font is under the SIL Open Font License (`fonts/Inter-LICENSE.txt`).
