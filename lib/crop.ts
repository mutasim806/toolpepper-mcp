// Same code as the toolpepper.com website uses: when you change it, keep both copies in step.
// Crop area, as fractions (0–1) of the picture after rotating and mirroring,
// i.e. the picture the user sees in the preview. null = no crop.
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  width: number;
  height: number;
}

// Aspect choices for the crop box (width / height of the cropped picture in
// pixels); null = free.
export const CROP_ASPECTS: { value: number | null; label: string; hint?: string }[] = [
  { value: null, label: "Free" },
  { value: 1, label: "1:1", hint: "Square" },
  { value: 4 / 5, label: "4:5", hint: "Instagram post" },
  { value: 9 / 16, label: "9:16", hint: "Reels, TikTok, Shorts" },
  { value: 16 / 9, label: "16:9", hint: "YouTube" },
];

// Smallest crop side, as a fraction of the picture.
export const MIN_CROP = 0.05;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** True when the rect covers (almost) the whole picture, i.e. nothing is cropped. */
export function isFullCrop(r: CropRect | null): boolean {
  return !r || (r.x < 0.001 && r.y < 0.001 && r.w > 0.999 && r.h > 0.999);
}

/** Keeps a rect inside the picture and at least MIN_CROP on each side. */
export function clampCrop(r: CropRect): CropRect {
  const w = clamp(r.w, MIN_CROP, 1);
  const h = clamp(r.h, MIN_CROP, 1);
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}

/**
 * The largest rect with this pixel aspect that fits the picture, centred on
 * `around` (or the picture's centre).
 */
export function cropForAspect(aspect: number, picture: Size, around?: CropRect | null): CropRect {
  // Aspect in fractions of the picture: pixel aspect divided by the picture's.
  const a = aspect / (picture.width / picture.height);
  const w = a >= 1 ? 1 : a;
  const h = a >= 1 ? 1 / a : 1;
  const cx = around ? around.x + around.w / 2 : 0.5;
  const cy = around ? around.y + around.h / 2 : 0.5;
  return clampCrop({ x: cx - w / 2, y: cy - h / 2, w, h });
}

/**
 * Moves the crop along when the picture is turned 90° clockwise, so the same
 * part of the video stays selected.
 */
export function rotateCropCW(r: CropRect): CropRect {
  return { x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w };
}

/** Same, when the picture is mirrored left to right. */
export function mirrorCrop(r: CropRect): CropRect {
  return { ...r, x: 1 - r.x - r.w };
}

/**
 * The crop in pixels of a picture this size, with even width and height (H.264
 * needs them) and whole-pixel offsets. Used by the export and the preview, so
 * both agree on the size.
 */
export function cropPixels(r: CropRect, picture: Size): { x: number; y: number; width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  const width = Math.min(even(r.w * picture.width), even(picture.width));
  const height = Math.min(even(r.h * picture.height), even(picture.height));
  const x = clamp(Math.round(r.x * picture.width), 0, picture.width - width);
  const y = clamp(Math.round(r.y * picture.height), 0, picture.height - height);
  return { x, y, width, height };
}

/** Size of the picture after rotating (turned sideways at 90° and 270°). */
export function orientedSize(src: Size, rotation: number): Size {
  return rotation % 180 === 0 ? src : { width: src.height, height: src.width };
}

/** Size of the picture after rotating and cropping: what "Original" exports. */
export function croppedSize(src: Size, rotation: number, crop: CropRect | null): Size {
  const oriented = orientedSize(src, rotation);
  if (isFullCrop(crop)) return oriented;
  const { width, height } = cropPixels(crop!, oriented);
  return { width, height };
}
