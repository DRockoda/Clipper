export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const FULL_UV: Rect = { x: 0, y: 0, width: 1, height: 1 };

/**
 * Source crop (normalized 0..1) that makes an image of `srcW×srcH` fill a `dstW×dstH` box without
 * distortion, centred ("cover", like CSS object-fit: cover).
 */
export function coverCrop(srcW: number, srcH: number, dstW: number, dstH: number): Rect {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return { ...FULL_UV };
  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;
  if (srcAspect > dstAspect) {
    const w = dstAspect / srcAspect;
    return { x: (1 - w) / 2, y: 0, width: w, height: 1 };
  }
  const h = srcAspect / dstAspect;
  return { x: 0, y: (1 - h) / 2, width: 1, height: h };
}

/** Destination rect that fits a `srcW×srcH` image entirely inside `box`, centred ("contain"). */
export function containRect(srcW: number, srcH: number, box: Rect): Rect {
  if (srcW <= 0 || srcH <= 0) return { ...box };
  const scale = Math.min(box.width / srcW, box.height / srcH);
  const width = srcW * scale;
  const height = srcH * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

/** Width/height after a clockwise rotation in quarter turns. */
export function rotatedSize(width: number, height: number, rotation: 0 | 90 | 180 | 270): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}
