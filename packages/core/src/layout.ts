import type { Crop, FitMode, Keyframes, Transform } from './schema/project';

/**
 * Where a visual layer lands on the canvas. One function used by the preview, the exporter and
 * the on-canvas handles, so they always agree (SPEC §8.2).
 */

export interface Size {
  width: number;
  height: number;
}

export interface UvRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayerGeometry {
  /** Centre on the canvas, pixels. */
  cx: number;
  cy: number;
  /** Size before rotation, pixels. */
  width: number;
  height: number;
  /** Radians, clockwise. */
  rotation: number;
  /** Visible part of the source, normalized, in display orientation. */
  crop: UvRect;
  flipH: boolean;
  flipV: boolean;
  opacity: number;
}

export interface VisualLayer {
  transform: Transform;
  crop: Crop;
  fit: FitMode;
}

/** Size the fit mode gives a (cropped) source at scale 1. */
export function fitSize(canvas: Size, source: Size, fit: FitMode): Size {
  if (source.width <= 0 || source.height <= 0) return { width: canvas.width, height: canvas.height };
  const sx = canvas.width / source.width;
  const sy = canvas.height / source.height;
  const s = fit === 'fill' ? Math.max(sx, sy) : Math.min(sx, sy);
  return { width: source.width * s, height: source.height * s };
}

/**
 * Switches a clip between Fill, Fit and Blur fill without changing the size it shows: Fill and Fit give the picture
 * different base sizes, so the scale (and any scale keyframes) are rescaled to match.
 */
export function withFitMode<T extends { fit: FitMode; crop: Crop; transform: Transform; keyframes: Keyframes }>(
  item: T,
  fit: FitMode,
  canvas: Size,
  source: Size,
): T {
  if (item.fit === fit) return item;
  const cropped = {
    width: source.width * Math.max(0, 1 - item.crop.left - item.crop.right),
    height: source.height * Math.max(0, 1 - item.crop.top - item.crop.bottom),
  };
  const before = fitSize(canvas, cropped, item.fit).width;
  const after = fitSize(canvas, cropped, fit).width;
  const k = before > 0 && after > 0 ? before / after : 1;
  if (Math.abs(k - 1) < 1e-9) return { ...item, fit };
  const track = item.keyframes['transform.scale'];
  const keyframes = track ? { ...item.keyframes, 'transform.scale': track.map((p) => ({ ...p, v: p.v * k })) } : item.keyframes;
  return { ...item, fit, keyframes, transform: { ...item.transform, scale: item.transform.scale * k } };
}

export function layerGeometry(canvas: Size, source: Size, layer: VisualLayer): LayerGeometry {
  const { crop, transform: t } = layer;
  const cw = Math.max(0, 1 - crop.left - crop.right);
  const ch = Math.max(0, 1 - crop.top - crop.bottom);
  const base = fitSize(canvas, { width: source.width * cw, height: source.height * ch }, layer.fit);
  return {
    cx: t.x * canvas.width,
    cy: t.y * canvas.height,
    width: base.width * t.scale,
    height: base.height * t.scale,
    rotation: (t.rotation * Math.PI) / 180,
    crop: { x: crop.left, y: crop.top, width: cw, height: ch },
    flipH: t.flipH,
    flipV: t.flipV,
    opacity: t.opacity,
  };
}

/** Normalized source rect that makes a source cover the canvas (for the blur-fill background). */
export function coverUv(canvas: Size, source: Size): UvRect {
  if (source.width <= 0 || source.height <= 0) return { x: 0, y: 0, width: 1, height: 1 };
  const srcAspect = source.width / source.height;
  const dstAspect = canvas.width / canvas.height;
  if (srcAspect > dstAspect) {
    const w = dstAspect / srcAspect;
    return { x: (1 - w) / 2, y: 0, width: w, height: 1 };
  }
  const h = srcAspect / dstAspect;
  return { x: 0, y: (1 - h) / 2, width: 1, height: h };
}

export interface Point {
  x: number;
  y: number;
}

/** Corners clockwise from top-left, rotation applied. */
export function layerCorners(g: LayerGeometry): [Point, Point, Point, Point] {
  const cos = Math.cos(g.rotation);
  const sin = Math.sin(g.rotation);
  const hw = g.width / 2;
  const hh = g.height / 2;
  const pt = (lx: number, ly: number): Point => ({ x: g.cx + lx * cos - ly * sin, y: g.cy + lx * sin + ly * cos });
  return [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)];
}

/** Canvas point → layer-local coordinates (origin at centre, unrotated). */
export function toLayerLocal(g: LayerGeometry, p: Point): Point {
  const dx = p.x - g.cx;
  const dy = p.y - g.cy;
  const cos = Math.cos(-g.rotation);
  const sin = Math.sin(-g.rotation);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

export function hitTestLayer(g: LayerGeometry, p: Point, margin = 0): boolean {
  const l = toLayerLocal(g, p);
  return Math.abs(l.x) <= g.width / 2 + margin && Math.abs(l.y) <= g.height / 2 + margin;
}

export interface GuideSnap {
  value: number;
  guide: number | null;
}

/** Snaps a value to the nearest guide within `threshold` (smart guides: canvas centre/edges, other layers). */
export function snapToGuides(value: number, guides: number[], threshold: number): GuideSnap {
  let best: GuideSnap = { value, guide: null };
  let bestDist = threshold;
  for (const g of guides) {
    const d = Math.abs(g - value);
    if (d <= bestDist) {
      bestDist = d;
      best = { value: g, guide: g };
    }
  }
  return best;
}
