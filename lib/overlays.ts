"use client";
// Shared with the toolpepper.com website, which uses the same code: change it there and sync.

/**
 * Everything drawn on top of the video: the "Part 2/5" number, a text caption
 * and a logo. The layout is computed here once and used by both the live
 * preview (drawn on a canvas over the video) and the export (each item becomes
 * its own small PNG that FFmpeg overlays at the same spot), so what you see is
 * what you export. Text is drawn by the browser, so it uses the site's font and
 * FFmpeg needs no font file.
 */

export type LabelPosition = "top" | "bottom";
export type CaptionPosition = "top" | "middle" | "bottom";
export type CaptionSize = "s" | "m" | "l";
export type CaptionStyle = "pill" | "outline" | "light";
export type LogoCorner = "tl" | "tr" | "bl" | "br";
export type LogoSize = "s" | "m" | "l";

export interface CaptionSettings {
  text: string;
  position: CaptionPosition;
  size: CaptionSize;
  style: CaptionStyle;
}

export interface LogoStyle {
  corner: LogoCorner;
  size: LogoSize;
  opacity: number;
}

export interface OverlaySpec {
  label: { text: string; position: LabelPosition } | null;
  caption: CaptionSettings | null;
  logo: (LogoStyle & { image: ImageBitmap }) | null;
}

/** One overlay, positioned in output pixels; draw() paints it at (0, 0). */
export interface OverlayItem {
  x: number;
  y: number;
  w: number;
  h: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

export const CAPTION_MAX_LENGTH = 100;
const CAPTION_MAX_LINES = 4;

// Sizes are shares of the frame's shorter side, so a badge looks the same on
// Reels, square posts and the original size.
const LABEL_FONT = 0.05;
const CAPTION_FONT: Record<CaptionSize, number> = { s: 0.045, m: 0.06, l: 0.08 };
const LOGO_BOX: Record<LogoSize, number> = { s: 0.14, m: 0.2, l: 0.28 };
const LOGO_MARGIN = 0.04;
// Distance of top/bottom text from the frame edge, as a share of its height.
// The bottom sits higher to clear the captions and buttons Reels/Stories overlay.
const EDGE_MARGIN = { top: 0.07, bottom: 0.12 } as const;
const STACK_GAP = 0.015;

// Even sizes and positions keep FFmpeg's yuv420p overlay exact.
const even = (n: number) => Math.max(2, Math.ceil(n / 2) * 2);
const evenPos = (n: number) => Math.max(0, Math.round(n / 2) * 2);

export function partLabelText(prefix: string, index: number, total: number): string {
  const p = prefix.trim();
  return p ? `${p} ${index}/${total}` : `${index}/${total}`;
}

function fontFamily(): string {
  return getComputedStyle(document.body).fontFamily || "sans-serif";
}

/** Word-wraps to maxWidth, breaking words that don't fit on a line by themselves. */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  const push = (word: string) => {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      line = next;
      return;
    }
    if (line) lines.push(line);
    line = "";
    // A single word wider than the line is split by characters.
    let chunk = "";
    for (const ch of word) {
      if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
        lines.push(chunk);
        chunk = "";
      }
      chunk += ch;
    }
    line = chunk;
  };
  for (const word of text.trim().split(/\s+/)) push(word);
  if (line) lines.push(line);

  if (lines.length > CAPTION_MAX_LINES) {
    const kept = lines.slice(0, CAPTION_MAX_LINES);
    let last = kept[CAPTION_MAX_LINES - 1];
    while (last && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    kept[CAPTION_MAX_LINES - 1] = `${last}…`;
    return kept;
  }
  return lines;
}

function labelItem(
  ctx: CanvasRenderingContext2D,
  label: NonNullable<OverlaySpec["label"]>,
  W: number,
  H: number,
  family: string,
): OverlayItem {
  const size = Math.round(Math.min(W, H) * LABEL_FONT);
  const font = `700 ${size}px ${family}`;
  ctx.font = font;
  const w = even(ctx.measureText(label.text).width + size * 1.8);
  const h = even(size * 1.9);
  const y = label.position === "top" ? H * EDGE_MARGIN.top : H - h - H * EDGE_MARGIN.bottom;
  return {
    x: evenPos((W - w) / 2),
    y: evenPos(y),
    w,
    h,
    draw: (c) => {
      c.fillStyle = "rgba(0, 0, 0, 0.6)";
      c.beginPath();
      c.roundRect(0, 0, w, h, h / 2);
      c.fill();
      c.font = font;
      c.fillStyle = "#ffffff";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(label.text, w / 2, h / 2 + size * 0.05);
    },
  };
}

function captionItem(
  ctx: CanvasRenderingContext2D,
  caption: CaptionSettings,
  W: number,
  H: number,
  family: string,
  label: OverlayItem | null,
  labelPosition: LabelPosition | null,
): OverlayItem {
  const size = Math.round(Math.min(W, H) * CAPTION_FONT[caption.size]);
  const font = `700 ${size}px ${family}`;
  const outline = caption.style === "outline";
  const stroke = Math.max(2, size * 0.18);
  const padX = outline ? stroke : size * 0.6;
  const padY = outline ? stroke : size * 0.4;
  const lineH = size * 1.25;

  ctx.font = font;
  const lines = wrapLines(ctx, caption.text, W * 0.86 - padX * 2);
  const textW = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const w = even(textW + padX * 2);
  const h = even(lines.length * lineH + padY * 2);

  let y: number;
  if (caption.position === "middle") {
    y = (H - h) / 2;
  } else if (caption.position === "top") {
    // Sits under the part number when both are at the top.
    y = label && labelPosition === "top" ? label.y + label.h + H * STACK_GAP : H * EDGE_MARGIN.top;
  } else {
    y =
      label && labelPosition === "bottom"
        ? label.y - H * STACK_GAP - h
        : H - h - H * EDGE_MARGIN.bottom;
  }
  y = Math.min(Math.max(0, y), H - h);

  return {
    x: evenPos((W - w) / 2),
    y: evenPos(y),
    w,
    h,
    draw: (c) => {
      if (!outline) {
        c.fillStyle = caption.style === "light" ? "rgba(255, 255, 255, 0.92)" : "rgba(0, 0, 0, 0.6)";
        c.beginPath();
        c.roundRect(0, 0, w, h, size * 0.35);
        c.fill();
      }
      c.font = font;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.lineJoin = "round";
      lines.forEach((line, i) => {
        const ty = padY + lineH * (i + 0.5) + size * 0.05;
        if (outline) {
          c.lineWidth = stroke;
          c.strokeStyle = "#000000";
          c.strokeText(line, w / 2, ty);
        }
        c.fillStyle = caption.style === "light" ? "#111111" : "#ffffff";
        c.fillText(line, w / 2, ty);
      });
    },
  };
}

function logoItem(logo: NonNullable<OverlaySpec["logo"]>, W: number, H: number): OverlayItem {
  const base = Math.min(W, H);
  const box = base * LOGO_BOX[logo.size];
  // Fit inside a square, so tall and wide logos end up similarly prominent.
  const scale = Math.min(box / logo.image.width, box / logo.image.height);
  const w = even(logo.image.width * scale);
  const h = even(logo.image.height * scale);
  const margin = base * LOGO_MARGIN;
  const left = logo.corner === "tl" || logo.corner === "bl";
  const top = logo.corner === "tl" || logo.corner === "tr";
  return {
    x: evenPos(left ? margin : W - w - margin),
    y: evenPos(top ? margin : H - h - margin),
    w,
    h,
    draw: (c) => {
      c.globalAlpha = logo.opacity;
      c.drawImage(logo.image, 0, 0, w, h);
    },
  };
}

/**
 * Positions every overlay for a frame of the given output size. `env` lets code
 * outside the browser (the MCP server, with a Node canvas) measure text with its
 * own canvas and font; the browser uses a fresh canvas and the page's font.
 */
export function layoutOverlays(
  spec: OverlaySpec,
  frame: { width: number; height: number },
  env?: { ctx: CanvasRenderingContext2D; family: string },
): OverlayItem[] {
  const { width: W, height: H } = frame;
  if (!W || !H) return [];
  const ctx = env?.ctx ?? document.createElement("canvas").getContext("2d");
  if (!ctx) return [];
  const family = env?.family ?? fontFamily();
  const items: OverlayItem[] = [];

  const label = spec.label ? labelItem(ctx, spec.label, W, H, family) : null;
  if (label) items.push(label);
  if (spec.caption && spec.caption.text.trim()) {
    items.push(captionItem(ctx, spec.caption, W, H, family, label, spec.label?.position ?? null));
  }
  if (spec.logo) items.push(logoItem(spec.logo, W, H));
  return items;
}

/** Paints all overlays onto a canvas in output-pixel coordinates (scale it first for a preview). */
export function drawOverlays(ctx: CanvasRenderingContext2D, items: OverlayItem[]) {
  for (const item of items) {
    ctx.save();
    ctx.translate(item.x, item.y);
    item.draw(ctx);
    ctx.restore();
  }
}

/** Renders each overlay to its own PNG for FFmpeg, with where it goes. */
export async function renderOverlayPngs(
  spec: OverlaySpec,
  frame: { width: number; height: number },
): Promise<{ data: Uint8Array; x: number; y: number }[]> {
  await document.fonts?.ready;
  const out: { data: Uint8Array; x: number; y: number }[] = [];
  for (const item of layoutOverlays(spec, frame)) {
    const canvas = document.createElement("canvas");
    canvas.width = item.w;
    canvas.height = item.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    item.draw(ctx);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Overlay render failed"))), "image/png"),
    );
    out.push({ data: new Uint8Array(await blob.arrayBuffer()), x: item.x, y: item.y });
  }
  return out;
}

// Decoded logos, shared by the preview and every exported clip.
const logoImages = new WeakMap<File, Promise<ImageBitmap>>();

/** Decodes a PNG/JPG/WebP logo once per file. Rejects for files the browser can't decode. */
export function loadLogoImage(file: File): Promise<ImageBitmap> {
  let p = logoImages.get(file);
  if (!p) {
    p = createImageBitmap(file);
    logoImages.set(file, p);
    p.catch(() => logoImages.delete(file));
  }
  return p;
}
