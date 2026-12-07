import type { ResolvedMask } from '@clipper/core';

/**
 * Draws a clip's masks into one coverage picture (SPEC §6.7): white where the clip is kept, with the
 * amount in the alpha channel. Canvas 2D does the work: each mask's outline is filled, grown or
 * shrunk by stroking it, inverted, feathered with a blur and then combined into the result with the
 * Porter–Duff operator that matches its mode (add = source-over, subtract = destination-out,
 * intersect = destination-in, difference = xor), so every mode is exact and needs no extra code.
 *
 * Coordinates: the outline is in picture fractions; the result is `width` × `height` pixels with the
 * picture's top at the top.
 */

type Canvas = OffscreenCanvas;
type Context = OffscreenCanvasRenderingContext2D;

const canvases = new Map<string, Canvas>();

/** A reusable canvas per slot, resized when the request changes. */
function canvasFor(slot: string, width: number, height: number): { canvas: Canvas; ctx: Context } {
  let canvas = canvases.get(slot);
  if (!canvas) {
    canvas = new OffscreenCanvas(width, height);
    canvases.set(slot, canvas);
  } else if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: false }) as Context;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.clearRect(0, 0, width, height);
  return { canvas, ctx };
}

const OPERATOR: Record<ResolvedMask['mode'], GlobalCompositeOperation> = {
  add: 'source-over',
  subtract: 'destination-out',
  intersect: 'destination-in',
  difference: 'xor',
};

/** The outline as a canvas path, in pixels, shifted by (ox, oy). */
function outlinePath(mask: ResolvedMask, width: number, height: number, ox: number, oy: number): Path2D {
  const pts = mask.points;
  const n = pts.length;
  const path = new Path2D();
  const X = (v: number): number => v * width + ox;
  const Y = (v: number): number => v * height + oy;
  path.moveTo(X(pts[0]!.x), Y(pts[0]!.y));
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    if (!a.outX && !a.outY && !b.inX && !b.inY) path.lineTo(X(b.x), Y(b.y));
    else path.bezierCurveTo(X(a.x + a.outX), Y(a.y + a.outY), X(b.x + b.inX), Y(b.y + b.inY), X(b.x), Y(b.y));
  }
  path.closePath();
  return path;
}

/**
 * Coverage of all masks, `pxScale` being buffer pixels per pixel of a 1080-wide frame (it scales
 * feather and expansion). Returns a canvas that is reused by the next call.
 */
export function rasterizeMasks(masks: ReadonlyArray<ResolvedMask>, width: number, height: number, pxScale: number): OffscreenCanvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const { canvas: out, ctx: acc } = canvasFor('mask-out', w, h);
  // As in After Effects: a first mask that subtracts starts from the whole picture, and one that
  // intersects (with nothing yet) counts as an add.
  if (masks[0]?.mode === 'subtract') {
    acc.fillStyle = '#fff';
    acc.fillRect(0, 0, w, h);
  }
  masks.forEach((mask, index) => {
    if (mask.points.length < 2) return;
    const sigma = Math.max(0, (mask.feather * pxScale) / 2);
    // Room around the picture, so a blur near its edge still sees the shape that continues beyond it.
    const pad = sigma > 0 ? Math.min(240, Math.ceil(sigma * 3)) : 0;
    const pw = w + pad * 2;
    const ph = h + pad * 2;
    const { canvas: shape, ctx: sctx } = canvasFor('mask-shape', pw, ph);
    const path = outlinePath(mask, w, h, pad, pad);
    sctx.fillStyle = '#fff';
    sctx.fill(path, 'nonzero');
    const grow = mask.expansion * pxScale;
    if (Math.abs(grow) >= 0.25) {
      sctx.lineJoin = 'round';
      sctx.lineWidth = Math.abs(grow) * 2;
      if (grow > 0) {
        sctx.strokeStyle = '#fff';
      } else {
        sctx.globalCompositeOperation = 'destination-out';
        sctx.strokeStyle = '#000';
      }
      sctx.stroke(path);
      sctx.globalCompositeOperation = 'source-over';
    }
    let source = shape;
    if (mask.invert) {
      const { canvas: flipped, ctx: fctx } = canvasFor('mask-invert', pw, ph);
      fctx.fillStyle = '#fff';
      fctx.fillRect(0, 0, pw, ph);
      fctx.globalCompositeOperation = 'destination-out';
      fctx.drawImage(shape, 0, 0);
      source = flipped;
    }
    acc.globalCompositeOperation = index === 0 && mask.mode === 'intersect' ? OPERATOR.add : OPERATOR[mask.mode];
    acc.globalAlpha = Math.min(1, Math.max(0, mask.opacity));
    acc.filter = sigma > 0 ? `blur(${sigma.toFixed(2)}px)` : 'none';
    acc.drawImage(source, -pad, -pad);
    acc.globalAlpha = 1;
    acc.filter = 'none';
    acc.globalCompositeOperation = 'source-over';
  });
  return out;
}
