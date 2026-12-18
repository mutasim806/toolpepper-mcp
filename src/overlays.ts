// Part numbers, text and logo for the MCP server: the website's own layout (lib/overlays.ts),
// drawn with a Node canvas and the site's font (Inter Bold), so an export here looks like
// one from toolpepper.com. Each overlay becomes a small PNG that FFmpeg puts on the video.
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import { layoutOverlays, type OverlaySpec } from "../lib/overlays";

type CanvasModule = typeof import("@napi-rs/canvas");
const FAMILY = "ToolPepperInter, sans-serif";
let loaded: Promise<CanvasModule> | null = null;

/** The canvas library, loaded only when a video gets text or a logo. */
function canvasModule(): Promise<CanvasModule> {
  loaded ??= import("@napi-rs/canvas").then((m) => {
    const font = fileURLToPath(new URL("../fonts/Inter-Bold.woff2", import.meta.url));
    m.GlobalFonts.registerFromPath(font, "ToolPepperInter");
    return m;
  });
  return loaded;
}

export type LogoImage = { width: number; height: number };

/** Opens a PNG, JPG or WebP logo. */
export async function loadLogo(file: string): Promise<LogoImage> {
  const m = await canvasModule();
  try {
    return await m.loadImage(await fs.readFile(file));
  } catch {
    throw new Error(`Couldn't open the logo ${file}. Use a PNG, JPG or WebP image.`);
  }
}

/** Renders each overlay to its own PNG, with where it goes on a frame of this size. */
export async function renderOverlayPngs(
  spec: OverlaySpec,
  frame: { width: number; height: number },
): Promise<{ data: Uint8Array; x: number; y: number }[]> {
  const m = await canvasModule();
  const ctx = m.createCanvas(8, 8).getContext("2d") as unknown as CanvasRenderingContext2D;
  const out: { data: Uint8Array; x: number; y: number }[] = [];
  for (const item of layoutOverlays(spec, frame, { ctx, family: FAMILY })) {
    const canvas = m.createCanvas(item.w, item.h);
    item.draw(canvas.getContext("2d") as unknown as CanvasRenderingContext2D);
    out.push({ data: await canvas.encode("png"), x: item.x, y: item.y });
  }
  return out;
}
