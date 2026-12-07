import { addEffect, newEffect } from './edits';
import { animatedLayer } from './evaluate';
import { createId } from './ids';
import { evalKeyframes, setKeyframe, shiftKeyframes } from './keyframes';
import { layerGeometry, type LayerGeometry, type Point, type Size } from './layout';
import { maskPath, maskPointPath, maskPrefix, MASK_PROPS, POINT_KEYS } from './mask-paths';
import { createTrack } from './project';
import {
  MaskSchema,
  type Keyframes,
  type Mask,
  type MaskMode,
  type MaskPoint,
  type MaskShape,
  type Short,
  type VideoItem,
} from './schema/project';
import type { Micros } from './time';
import { findItem, itemEnd, sortItems, tracksOfKind, withTracks } from './timeline';

/**
 * Masks (SPEC §6.7). A mask is a closed outline (straight or Bézier) on a clip's picture; the clip
 * shows only what the masks keep. This file holds everything that is not drawing: building outlines,
 * editing points, working out the outline at a moment (keyframes and transform applied), copy and
 * paste, and "copy the masked area to a new layer". The renderer and the on-canvas editor both call
 * it, so they agree.
 *
 * Space: an outline lives in the clip's picture, in fractions of its width and height. Anything that
 * turns or measures distances works in "aspect space" (x multiplied by the picture's width / height),
 * so a circle stays a circle.
 */

export const MAX_MASKS = 8;
export const MIN_MASK_POINTS = 3;
export const MAX_MASK_POINTS = 256;

export const MASK_SHAPES: ReadonlyArray<{ shape: MaskShape; label: string; hint: string }> = [
  { shape: 'rect', label: 'Rectangle', hint: 'Drag a box (Shift: square, Alt: from the centre)' },
  { shape: 'roundrect', label: 'Rounded rectangle', hint: 'Drag a box with rounded corners' },
  { shape: 'ellipse', label: 'Ellipse', hint: 'Drag an oval (Shift: circle, Alt: from the centre)' },
  { shape: 'polygon', label: 'Polygon', hint: 'Click the corners, then click the first one or press Enter to close' },
  { shape: 'pen', label: 'Pen', hint: 'Click for a corner, click and drag for a curve; click the first point or press Enter to close' },
  { shape: 'lasso', label: 'Lasso', hint: 'Draw freehand around what you want' },
];

export const MASK_MODES: ReadonlyArray<{ mode: MaskMode; label: string; hint: string }> = [
  { mode: 'add', label: 'Add', hint: 'Adds to what the masks above keep' },
  { mode: 'subtract', label: 'Subtract', hint: 'Cuts a hole in what the masks above keep' },
  { mode: 'intersect', label: 'Intersect', hint: 'Keeps only where this and the masks above overlap' },
  { mode: 'difference', label: 'Difference', hint: 'Keeps where exactly one of this and the masks above is' },
];

const KAPPA = 0.5522847498;
const rad = (deg: number): number => (deg * Math.PI) / 180;
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

// ---------------------------------------------------------------------------------------------
// Building outlines
// ---------------------------------------------------------------------------------------------

export const cornerPoint = (x: number, y: number): MaskPoint => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0 });

export function rectPoints(x0: number, y0: number, x1: number, y1: number): MaskPoint[] {
  const L = Math.min(x0, x1);
  const R = Math.max(x0, x1);
  const T = Math.min(y0, y1);
  const B = Math.max(y0, y1);
  return [cornerPoint(L, T), cornerPoint(R, T), cornerPoint(R, B), cornerPoint(L, B)];
}

/** Four points with circular-arc handles: top, right, bottom, left. */
export function ellipsePoints(cx: number, cy: number, rx: number, ry: number): MaskPoint[] {
  const kx = KAPPA * rx;
  const ky = KAPPA * ry;
  return [
    { x: cx, y: cy - ry, inX: -kx, inY: 0, outX: kx, outY: 0 },
    { x: cx + rx, y: cy, inX: 0, inY: -ky, outX: 0, outY: ky },
    { x: cx, y: cy + ry, inX: kx, inY: 0, outX: -kx, outY: 0 },
    { x: cx - rx, y: cy, inX: 0, inY: ky, outX: 0, outY: -ky },
  ];
}

/**
 * A rectangle with rounded corners. `radius` is a share of the shorter side (0…0.5); `aspect` is the
 * picture's width / height, so the corners are circles on screen.
 */
export function roundRectPoints(x0: number, y0: number, x1: number, y1: number, radius: number, aspect: number): MaskPoint[] {
  const a = aspect > 0 ? aspect : 1;
  const L = Math.min(x0, x1);
  const R = Math.max(x0, x1);
  const T = Math.min(y0, y1);
  const B = Math.max(y0, y1);
  const r = clamp(radius, 0, 0.5) * Math.min((R - L) * a, B - T);
  const rx = r / a;
  const ry = r;
  if (rx <= 1e-9) return rectPoints(L, T, R, B);
  const kx = KAPPA * rx;
  const ky = KAPPA * ry;
  const p = (x: number, y: number, inX = 0, inY = 0, outX = 0, outY = 0): MaskPoint => ({ x, y, inX, inY, outX, outY });
  return [
    p(L + rx, T, 0, 0, 0, 0),
    p(R - rx, T, 0, 0, kx, 0),
    p(R, T + ry, 0, -ky),
    p(R, B - ry, 0, 0, 0, ky),
    p(R - rx, B, kx, 0),
    p(L + rx, B, 0, 0, -kx, 0),
    p(L, B - ry, 0, ky),
    p(L, T + ry, 0, 0, 0, -ky),
  ];
}

/** Ramer–Douglas–Peucker simplification of a polyline (distances in aspect space). */
function simplify(pts: Point[], tolerance: number, aspect: number): Point[] {
  if (pts.length < 3) return pts;
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1;
    let best = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(pts[i]!, pts[a]!, pts[b]!, aspect).distance;
      if (d > best) {
        best = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = true;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** A freehand stroke as a polygon with few enough points to edit (the mask closes it). */
export function lassoPoints(stroke: readonly Point[], aspect: number): MaskPoint[] {
  let tolerance = 0.004;
  let pts = simplify([...stroke], tolerance, aspect);
  while (pts.length > 48 && tolerance < 0.2) {
    tolerance *= 1.4;
    pts = simplify([...stroke], tolerance, aspect);
  }
  return pts.map((p) => cornerPoint(p.x, p.y));
}

export function maskShapeLabel(shape: MaskShape): string {
  return MASK_SHAPES.find((s) => s.shape === shape)?.label ?? 'Mask';
}

/** A new mask on `points`, anchored at their middle. Fields not given take the schema defaults. */
export function newMask(shape: MaskShape, points: MaskPoint[], extra: Partial<Mask> = {}): Mask {
  const b = outlineBounds(flattenOutline(points));
  return MaskSchema.parse({
    id: createId('mask'),
    shape,
    points,
    anchorX: (b.x0 + b.x1) / 2,
    anchorY: (b.y0 + b.y1) / 2,
    ...extra,
  });
}

/** "Rectangle", "Rectangle 2" … : the next free name for a shape on this clip. */
export function nextMaskName(item: VideoItem, shape: MaskShape): string {
  const base = maskShapeLabel(shape);
  const used = new Set(item.masks.map((m) => m.name));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} ${i}`)) return `${base} ${i}`;
}

// ---------------------------------------------------------------------------------------------
// Outline geometry
// ---------------------------------------------------------------------------------------------

function cubic(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return { x: w0 * a.x + w1 * b.x + w2 * c.x + w3 * d.x, y: w0 * a.y + w1 * b.y + w2 * c.y + w3 * d.y };
}

/** The four Bézier controls of the segment from point i to the next (closed outline). */
export function segmentControls(points: readonly MaskPoint[], i: number): [Point, Point, Point, Point] {
  const a = points[i]!;
  const b = points[(i + 1) % points.length]!;
  return [
    { x: a.x, y: a.y },
    { x: a.x + a.outX, y: a.y + a.outY },
    { x: b.x + b.inX, y: b.y + b.inY },
    { x: b.x, y: b.y },
  ];
}

export const isStraightSegment = (a: MaskPoint, b: MaskPoint): boolean => !a.outX && !a.outY && !b.inX && !b.inY;

/** The outline as a polyline (curves sampled `steps` times per segment). */
export function flattenOutline(points: readonly MaskPoint[], steps = 16): Point[] {
  const out: Point[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    out.push({ x: a.x, y: a.y });
    if (isStraightSegment(a, b)) continue;
    const [p0, p1, p2, p3] = segmentControls(points, i);
    for (let k = 1; k < steps; k++) out.push(cubic(p0, p1, p2, p3, k / steps));
  }
  return out;
}

export function outlineBounds(poly: readonly Point[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return poly.length ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: 0, y1: 0 };
}

/** Even-odd point-in-polygon test. */
export function pointInPolygon(poly: readonly Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from p to the segment ab (aspect space), and where along it the closest point is (0…1). */
export function segmentDistance(p: Point, a: Point, b: Point, aspect: number): { distance: number; t: number } {
  const dx = (b.x - a.x) * aspect;
  const dy = b.y - a.y;
  const px = (p.x - a.x) * aspect;
  const py = p.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? clamp((px * dx + py * dy) / len2, 0, 1) : 0;
  return { distance: Math.hypot(px - dx * t, py - dy * t), t };
}

export interface OutlineHit {
  /** The segment (from point `segment` to the next) and the parameter along it. */
  segment: number;
  t: number;
  point: Point;
  /** Picture heights. */
  distance: number;
}

/** The place on the outline closest to p. */
export function nearestOnOutline(points: readonly MaskPoint[], p: Point, aspect: number): OutlineHit | null {
  const n = points.length;
  let best: OutlineHit | null = null;
  const steps = 24;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = segmentControls(points, i);
    const straight = isStraightSegment(points[i]!, points[(i + 1) % n]!);
    const count = straight ? 1 : steps;
    let prev = p0;
    for (let k = 1; k <= count; k++) {
      const cur = straight ? p3 : cubic(p0, p1, p2, p3, k / count);
      const hit = segmentDistance(p, prev, cur, aspect);
      if (!best || hit.distance < best.distance) {
        const t = (k - 1 + hit.t) / count;
        best = {
          segment: i,
          t,
          point: straight ? { x: p0.x + (p3.x - p0.x) * t, y: p0.y + (p3.y - p0.y) * t } : cubic(p0, p1, p2, p3, t),
          distance: hit.distance,
        };
      }
      prev = cur;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Editing points
// ---------------------------------------------------------------------------------------------

/** A shape made of primitives becomes a free pen path once points are added or removed. */
const freed = (shape: MaskShape): MaskShape => (shape === 'rect' || shape === 'roundrect' || shape === 'ellipse' ? 'pen' : shape);

export const isSmoothPoint = (p: MaskPoint): boolean => !!(p.inX || p.inY || p.outX || p.outY);

/** Splits segment `segment` at `t` (de Casteljau), keeping the curve's shape. `index` is the new point's place. */
export function insertPoint(mask: Mask, segment: number, t: number): { mask: Mask; index: number } {
  const n = mask.points.length;
  if (n >= MAX_MASK_POINTS || segment < 0 || segment >= n) return { mask, index: -1 };
  const a = mask.points[segment]!;
  const bIndex = (segment + 1) % n;
  const b = mask.points[bIndex]!;
  let inserted: MaskPoint;
  let nextA = a;
  let nextB = b;
  if (isStraightSegment(a, b)) {
    inserted = cornerPoint(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  } else {
    const [c0, c1, c2, c3] = segmentControls(mask.points, segment);
    const lerp = (p: Point, q: Point): Point => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    const q0 = lerp(c0, c1);
    const q1 = lerp(c1, c2);
    const q2 = lerp(c2, c3);
    const r0 = lerp(q0, q1);
    const r1 = lerp(q1, q2);
    const s = lerp(r0, r1);
    inserted = { x: s.x, y: s.y, inX: r0.x - s.x, inY: r0.y - s.y, outX: r1.x - s.x, outY: r1.y - s.y };
    nextA = { ...a, outX: q0.x - a.x, outY: q0.y - a.y };
    nextB = { ...b, inX: q2.x - b.x, inY: q2.y - b.y };
  }
  const points = [...mask.points];
  points[segment] = nextA;
  points[bIndex] = nextB;
  const index = segment + 1;
  points.splice(index, 0, inserted);
  return { mask: { ...mask, shape: freed(mask.shape), points }, index };
}

/** Removes a point (at least three stay). */
export function deletePoint(mask: Mask, index: number): Mask | null {
  if (mask.points.length <= MIN_MASK_POINTS || index < 0 || index >= mask.points.length) return null;
  return { ...mask, shape: freed(mask.shape), points: mask.points.filter((_, i) => i !== index) };
}

/** Turns a point into a smooth one (handles along the line through its neighbours) or back into a corner. */
export function setPointSmooth(mask: Mask, index: number, smooth: boolean, aspect: number): Mask {
  const n = mask.points.length;
  const p = mask.points[index];
  if (!p) return mask;
  let next: MaskPoint;
  if (!smooth) next = { ...p, inX: 0, inY: 0, outX: 0, outY: 0 };
  else {
    const prev = mask.points[(index + n - 1) % n]!;
    const after = mask.points[(index + 1) % n]!;
    // Direction through the neighbours, in aspect space.
    let dx = (after.x - prev.x) * aspect;
    let dy = after.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const dPrev = Math.hypot((prev.x - p.x) * aspect, prev.y - p.y);
    const dNext = Math.hypot((after.x - p.x) * aspect, after.y - p.y);
    const h = Math.min(dPrev, dNext) / 3;
    next = { ...p, inX: (-dx * h) / aspect, inY: -dy * h, outX: (dx * h) / aspect, outY: dy * h };
  }
  return { ...mask, shape: freed(mask.shape), points: mask.points.map((q, i) => (i === index ? next : q)) };
}

// ---------------------------------------------------------------------------------------------
// The mask transform
// ---------------------------------------------------------------------------------------------

export interface MaskXform {
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

/** A point of the stored outline → where it is once the mask is turned, scaled and moved. */
export function transformPoint(p: Point, t: MaskXform, aspect: number): Point {
  const rx = (p.x - t.anchorX) * aspect * t.scale;
  const ry = (p.y - t.anchorY) * t.scale;
  const c = Math.cos(rad(t.rotation));
  const s = Math.sin(rad(t.rotation));
  return { x: t.anchorX + (rx * c - ry * s) / aspect + t.x, y: t.anchorY + (rx * s + ry * c) + t.y };
}

export function untransformPoint(p: Point, t: MaskXform, aspect: number): Point {
  const dx = (p.x - t.anchorX - t.x) * aspect;
  const dy = p.y - t.anchorY - t.y;
  const c = Math.cos(-rad(t.rotation));
  const s = Math.sin(-rad(t.rotation));
  return { x: t.anchorX + (dx * c - dy * s) / t.scale / aspect, y: t.anchorY + (dx * s + dy * c) / t.scale };
}

/** A handle offset, turned and scaled (not moved). */
export function transformHandle(h: Point, t: MaskXform, aspect: number): Point {
  const rx = h.x * aspect * t.scale;
  const ry = h.y * t.scale;
  const c = Math.cos(rad(t.rotation));
  const s = Math.sin(rad(t.rotation));
  return { x: (rx * c - ry * s) / aspect, y: rx * s + ry * c };
}

export function untransformHandle(h: Point, t: MaskXform, aspect: number): Point {
  const rx = h.x * aspect;
  const ry = h.y;
  const c = Math.cos(-rad(t.rotation));
  const s = Math.sin(-rad(t.rotation));
  return { x: (rx * c - ry * s) / t.scale / aspect, y: (rx * s + ry * c) / t.scale };
}

export function transformPoints(points: readonly MaskPoint[], t: MaskXform, aspect: number): MaskPoint[] {
  if (t.x === 0 && t.y === 0 && t.scale === 1 && t.rotation === 0) return points.map((p) => ({ ...p }));
  return points.map((p) => {
    const q = transformPoint(p, t, aspect);
    const i = transformHandle({ x: p.inX, y: p.inY }, t, aspect);
    const o = transformHandle({ x: p.outX, y: p.outY }, t, aspect);
    return { x: q.x, y: q.y, inX: i.x, inY: i.y, outX: o.x, outY: o.y };
  });
}

// ---------------------------------------------------------------------------------------------
// A mask at a moment
// ---------------------------------------------------------------------------------------------

export interface EvaluatedMask {
  /** The stored outline with keyframes applied (the transform not yet applied). */
  base: MaskPoint[];
  xform: MaskXform;
  feather: number;
  expansion: number;
  opacity: number;
}

/** A mask's numbers at item-local time `local`: stored values, then keyframes. */
export function evaluateMask(item: VideoItem, mask: Mask, local: Micros): EvaluatedMask {
  const prefix = maskPrefix(mask.id);
  const keyed = Object.keys(item.keyframes).some((k) => k.startsWith(prefix));
  const at = (key: string, fallback: number): number => {
    const track = item.keyframes[prefix + key];
    return track?.length ? evalKeyframes(track, local) : fallback;
  };
  if (!keyed) {
    return {
      base: mask.points,
      xform: {
        anchorX: mask.anchorX,
        anchorY: mask.anchorY,
        x: mask.x,
        y: mask.y,
        scale: Math.max(0.001, mask.scale),
        rotation: mask.rotation,
      },
      feather: mask.feather,
      expansion: mask.expansion,
      opacity: mask.opacity,
    };
  }
  return {
    base: mask.points.map((p, i) => ({
      x: at(`p${i}.x`, p.x),
      y: at(`p${i}.y`, p.y),
      inX: at(`p${i}.inX`, p.inX),
      inY: at(`p${i}.inY`, p.inY),
      outX: at(`p${i}.outX`, p.outX),
      outY: at(`p${i}.outY`, p.outY),
    })),
    xform: {
      anchorX: mask.anchorX,
      anchorY: mask.anchorY,
      x: at('x', mask.x),
      y: at('y', mask.y),
      scale: Math.max(0.001, at('scale', mask.scale)),
      rotation: at('rotation', mask.rotation),
    },
    feather: clamp(at('feather', mask.feather), 0, 400),
    expansion: clamp(at('expansion', mask.expansion), -400, 400),
    opacity: clamp(at('opacity', mask.opacity), 0, 1),
  };
}

/** What the renderer draws: the outline in picture fractions with everything applied. */
export interface ResolvedMask {
  id: string;
  points: MaskPoint[];
  /** Pixels on a 1080-wide canvas. */
  feather: number;
  expansion: number;
  opacity: number;
  invert: boolean;
  mode: MaskMode;
  cut: boolean;
}

/** The enabled masks of a clip at item-local time `local`; `aspect` is the picture's width / height. */
export function resolveMasks(item: VideoItem, local: Micros, aspect: number): ResolvedMask[] {
  const out: ResolvedMask[] = [];
  for (const mask of item.masks) {
    if (!mask.enabled) continue;
    const e = evaluateMask(item, mask, local);
    out.push({
      id: mask.id,
      points: transformPoints(e.base, e.xform, aspect),
      feather: e.feather,
      expansion: e.expansion,
      opacity: e.opacity,
      invert: mask.invert,
      mode: mask.mode,
      cut: mask.cut,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Where the clip's picture is on the canvas (for drawing and dragging masks)
// ---------------------------------------------------------------------------------------------

/** Where a video clip is drawn at item-local time `local`: keyframes and motion effects applied. */
export function videoLayerGeometry(item: VideoItem, local: Micros, canvas: Size, source: Size): LayerGeometry {
  const anim = animatedLayer(item, local, canvas);
  const g = item.layout
    ? layerGeometry(canvas, canvas, { transform: anim.transform, crop: anim.crop, fit: 'fill' })
    : layerGeometry(canvas, source, { transform: anim.transform, crop: anim.crop, fit: item.fit });
  if (!anim.shift.x && !anim.shift.y) return g;
  const sx = anim.shift.x * g.width;
  const sy = anim.shift.y * g.height;
  const cos = Math.cos(g.rotation);
  const sin = Math.sin(g.rotation);
  return { ...g, cx: g.cx + sx * cos - sy * sin, cy: g.cy + sx * sin + sy * cos };
}

/** Picture fractions → canvas pixels. */
export function pictureToCanvas(g: LayerGeometry, p: Point): Point {
  const lx = (p.x - 0.5) * g.width * (g.flipH ? -1 : 1);
  const ly = (p.y - 0.5) * g.height * (g.flipV ? -1 : 1);
  const cos = Math.cos(g.rotation);
  const sin = Math.sin(g.rotation);
  return { x: g.cx + lx * cos - ly * sin, y: g.cy + lx * sin + ly * cos };
}

/** Canvas pixels → picture fractions. */
export function canvasToPicture(g: LayerGeometry, p: Point): Point {
  const dx = p.x - g.cx;
  const dy = p.y - g.cy;
  const cos = Math.cos(-g.rotation);
  const sin = Math.sin(-g.rotation);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  return {
    x: 0.5 + (lx / Math.max(1e-6, g.width)) * (g.flipH ? -1 : 1),
    y: 0.5 + (ly / Math.max(1e-6, g.height)) * (g.flipV ? -1 : 1),
  };
}

// ---------------------------------------------------------------------------------------------
// Editing masks on a clip
// ---------------------------------------------------------------------------------------------

export function addMask(item: VideoItem, mask: Mask): VideoItem {
  return item.masks.length >= MAX_MASKS ? item : { ...item, masks: [...item.masks, mask] };
}

/** Drops the keyframes of masks that no longer exist. */
export function pruneMaskKeyframes(keyframes: Keyframes, maskIds: ReadonlySet<string>): Keyframes {
  let changed = false;
  const out: Keyframes = {};
  for (const [path, track] of Object.entries(keyframes)) {
    if (path.startsWith('mask.') && !maskIds.has(path.split('.')[1]!)) changed = true;
    else out[path] = track;
  }
  return changed ? out : keyframes;
}

export function removeMask(item: VideoItem, maskId: string): VideoItem {
  const masks = item.masks.filter((m) => m.id !== maskId);
  if (masks.length === item.masks.length) return item;
  return { ...item, masks, keyframes: pruneMaskKeyframes(item.keyframes, new Set(masks.map((m) => m.id))) };
}

export function updateMask(item: VideoItem, maskId: string, fn: (m: Mask) => Mask): VideoItem {
  return { ...item, masks: item.masks.map((m) => (m.id === maskId ? fn(m) : m)) };
}

/** Moves a mask in the stack (the order masks combine in). */
export function moveMask(item: VideoItem, maskId: string, toIndex: number): VideoItem {
  const from = item.masks.findIndex((m) => m.id === maskId);
  if (from < 0) return item;
  const masks = [...item.masks];
  const [m] = masks.splice(from, 1);
  masks.splice(clamp(toIndex, 0, masks.length), 0, m!);
  return { ...item, masks };
}

/** Keyframe paths of a mask's outline numbers. */
export function maskShapePaths(mask: Mask): string[] {
  return mask.points.flatMap((_, i) => POINT_KEYS.map((k) => maskPointPath(mask.id, i, k)));
}

/** Paths of the mask's own numbers (not its outline). */
export const maskPropPaths = (maskId: string): string[] => MASK_PROPS.map((p) => maskPath(maskId, p));

export function isShapeAnimated(item: VideoItem, maskId: string): boolean {
  const prefix = `${maskPrefix(maskId)}p`;
  return Object.keys(item.keyframes).some((k) => k.startsWith(prefix) && (item.keyframes[k]?.length ?? 0) > 0);
}

function withoutShapeKeyframes(keyframes: Keyframes, maskId: string): Keyframes {
  const prefix = `${maskPrefix(maskId)}p`;
  const out: Keyframes = {};
  for (const [path, track] of Object.entries(keyframes)) if (!path.startsWith(prefix)) out[path] = track;
  return out;
}

/** Writes the outline at `local`: a keyframe on every point number if the outline is animated, otherwise the stored outline. */
export function writeMaskPoints(item: VideoItem, maskId: string, local: Micros, points: readonly MaskPoint[]): VideoItem {
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask || points.length !== mask.points.length) return item;
  if (!isShapeAnimated(item, maskId)) return updateMask(item, maskId, (m) => ({ ...m, points: points.map((p) => ({ ...p })) }));
  let next = item;
  points.forEach((p, i) => {
    for (const key of POINT_KEYS) next = setKeyframe(next, maskPointPath(maskId, i, key), local, p[key]);
  });
  return next;
}

/** Starts animating the outline: a keyframe of every point at `local`. */
export function animateShape(item: VideoItem, maskId: string, local: Micros): VideoItem {
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask || isShapeAnimated(item, maskId)) return item;
  let next = item;
  mask.points.forEach((p, i) => {
    for (const key of POINT_KEYS) next = setKeyframe(next, maskPointPath(maskId, i, key), local, p[key]);
  });
  return next;
}

/** Stops animating the outline, keeping its shape at `local`. */
export function stopAnimatingShape(item: VideoItem, maskId: string, local: Micros): VideoItem {
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask) return item;
  const base = evaluateMask(item, mask, local).base;
  return updateMask({ ...item, keyframes: withoutShapeKeyframes(item.keyframes, maskId) }, maskId, (m) => ({ ...m, points: base }));
}

/** Adds a keyframe of the whole outline at `local` (its current shape there). */
export function keyShape(item: VideoItem, maskId: string, local: Micros): VideoItem {
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask) return item;
  if (!isShapeAnimated(item, maskId)) return animateShape(item, maskId, local);
  return writeMaskPoints(item, maskId, local, evaluateMask(item, mask, local).base);
}

/**
 * Changes the number of points (add, delete): the outline at `local` becomes the stored one and its
 * keyframes go, since keyframes belong to a point by its position in the list.
 */
export function restructureMask(item: VideoItem, maskId: string, local: Micros, fn: (mask: Mask) => Mask | null): VideoItem {
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask) return item;
  const flat: Mask = { ...mask, points: evaluateMask(item, mask, local).base };
  const next = fn(flat);
  if (!next) return item;
  return updateMask({ ...item, keyframes: withoutShapeKeyframes(item.keyframes, maskId) }, maskId, () => next);
}

export function duplicateMask(item: VideoItem, maskId: string): { item: VideoItem; id: string | null } {
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask || item.masks.length >= MAX_MASKS) return { item, id: null };
  const id = createId('mask');
  const prefix = maskPrefix(maskId);
  const keyframes = { ...item.keyframes };
  for (const [path, track] of Object.entries(item.keyframes)) {
    if (path.startsWith(prefix)) keyframes[`${maskPrefix(id)}${path.slice(prefix.length)}`] = track.map((k) => ({ ...k }));
  }
  const copy: Mask = { ...mask, id, name: `${mask.name || maskShapeLabel(mask.shape)} copy`, points: mask.points.map((p) => ({ ...p })) };
  return { item: { ...item, masks: [...item.masks, copy], keyframes }, id };
}

// ---------------------------------------------------------------------------------------------
// Copy and paste mask shapes (SPEC §6.7)
// ---------------------------------------------------------------------------------------------

export interface MaskClipboard {
  mask: Mask;
  /** The mask's keyframes (times from the clip's start), empty when copied without. */
  keyframes: Keyframes;
}

/**
 * Copies a mask. Without keyframes the copy is the shape as it is at `local`; with them it carries
 * its animation (and the stored values the animation does not cover).
 */
export function copyMask(item: VideoItem, maskId: string, local: Micros, withKeyframes: boolean): MaskClipboard | null {
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask) return null;
  const prefix = maskPrefix(maskId);
  if (withKeyframes) {
    const keyframes: Keyframes = {};
    for (const [path, track] of Object.entries(item.keyframes)) {
      if (path.startsWith(prefix) && track.length) keyframes[path] = track.map((k) => ({ ...k }));
    }
    return { mask: { ...mask, points: mask.points.map((p) => ({ ...p })) }, keyframes };
  }
  const e = evaluateMask(item, mask, local);
  return {
    mask: {
      ...mask,
      points: e.base.map((p) => ({ ...p })),
      x: e.xform.x,
      y: e.xform.y,
      scale: e.xform.scale,
      rotation: e.xform.rotation,
      feather: e.feather,
      expansion: e.expansion,
      opacity: e.opacity,
    },
    keyframes: {},
  };
}

/**
 * Pastes a copied mask onto a clip (the same one, at another time, or another clip). A copy with
 * keyframes lands with its first keyframe at `local`; the others keep their distance from it.
 */
export function pasteMask(item: VideoItem, clip: MaskClipboard, local: Micros): { item: VideoItem; id: string | null } {
  if (item.masks.length >= MAX_MASKS) return { item, id: null };
  const id = createId('mask');
  const oldPrefix = maskPrefix(clip.mask.id);
  const first = Math.min(Infinity, ...Object.values(clip.keyframes).flatMap((t) => t.map((k) => k.t)));
  const delta = Number.isFinite(first) ? Math.round(local - first) : 0;
  const keyframes: Keyframes = { ...item.keyframes };
  for (const [path, track] of Object.entries(clip.keyframes)) {
    keyframes[`${maskPrefix(id)}${path.slice(oldPrefix.length)}`] = shiftKeyframes({ [path]: track }, delta)[path]!;
  }
  const mask: Mask = { ...clip.mask, id, points: clip.mask.points.map((p) => ({ ...p })) };
  return { item: { ...item, masks: [...item.masks, mask], keyframes }, id };
}

// ---------------------------------------------------------------------------------------------
// Copy the masked area to a new layer (pop-out)
// ---------------------------------------------------------------------------------------------

export interface PopOutOptions {
  /** How far the area grows, as a factor (default 1.1). */
  zoom?: number;
  /** Seconds the grow takes (default 0.3). */
  rise?: number;
  outline?: boolean;
  shadow?: boolean;
}

export const POP_OUT_DEFAULTS = { zoom: 1.1, rise: 0.3, outline: true, shadow: true } as const;

/** First video track above `trackIndex` that is free over [start, end), or null. */
function freeTrackAbove(short: Short, trackIndex: number, start: Micros, end: Micros): number | null {
  const lanes = tracksOfKind(short, 'video');
  const lane = lanes.findIndex((l) => l.index === trackIndex);
  for (let j = lane + 1; j < lanes.length; j++) {
    const t = lanes[j]!.track;
    if (!t.locked && t.items.every((i) => itemEnd(i) <= start || i.start >= end)) return lanes[j]!.index;
  }
  return null;
}

/**
 * "Copy masked area to new layer": the mask moves to a new clip on the track above (a new track if
 * those are busy). The new clip has the same source, timing, position and look, and starts with a
 * pop-out style: a punch-in on the mask's centre (110%, eased over 0.3 s), an outline and a drop
 * shadow. All of it is ordinary effects, so every part is editable. The original clip keeps its other
 * masks and shows the whole picture where the moved one was.
 */
export function popOutMask(short: Short, itemId: string, maskId: string, options: PopOutOptions = {}): { short: Short; id: string | null } {
  const ref = findItem(short, itemId);
  if (!ref || ref.item.type !== 'video' || ref.track.locked) return { short, id: null };
  const item = ref.item;
  const mask = item.masks.find((m) => m.id === maskId);
  if (!mask) return { short, id: null };
  const o = { ...POP_OUT_DEFAULTS, ...options };

  // Zoom about the middle of the area.
  const e = evaluateMask(item, mask, 0);
  const b = outlineBounds(flattenOutline(transformPoints(e.base, e.xform, 1)));
  const cx = clamp((b.x0 + b.x1) / 2, 0, 1);
  const cy = clamp((b.y0 + b.y1) / 2, 0, 1);

  const prefix = maskPrefix(maskId);
  const keyframes: Keyframes = {};
  for (const [path, track] of Object.entries(item.keyframes)) {
    if (!path.startsWith('mask.') || path.startsWith(prefix)) keyframes[path] = track.map((k) => ({ ...k }));
  }

  let popped: VideoItem = {
    ...item,
    id: createId('item'),
    linkGroupId: undefined,
    slotId: undefined,
    // The new layer is the masked area itself, whatever the mask was doing before.
    masks: [{ ...mask, cut: true, points: mask.points.map((p) => ({ ...p })) }],
    keyframes,
    // Effects that were limited to the other masks stay with the original.
    effects: item.effects.filter((fx) => fx.scope === 'all').map((fx) => ({ ...fx, params: { ...fx.params } })),
  };
  popped = addEffect(popped, newEffect('punch-in', { scale: o.zoom, at: 0, ramp: o.rise, anchorX: cx, anchorY: cy }));
  if (o.outline) popped = addEffect(popped, newEffect('outline'));
  if (o.shadow) popped = addEffect(popped, newEffect('drop-shadow'));

  const original = removeMask(item, maskId);
  const base = withTracks(
    short,
    short.tracks.map((t, i) => (i === ref.trackIndex ? { ...t, items: t.items.map((it) => (it.id === itemId ? original : it)) } : t)),
  );
  let next = base;
  let target = freeTrackAbove(base, ref.trackIndex, item.start, itemEnd(item));
  if (target === null) {
    const lanes = tracksOfKind(base, 'video');
    const top = lanes[lanes.length - 1]!.index;
    const tracks = [...base.tracks];
    tracks.splice(top + 1, 0, createTrack('video', `V${lanes.length + 1}`));
    next = withTracks(base, tracks);
    target = top + 1;
  }
  const tracks = [...next.tracks];
  const dest = tracks[target]!;
  tracks[target] = { ...dest, items: sortItems([...dest.items, popped]) };
  return { short: withTracks(next, tracks), id: popped.id };
}
