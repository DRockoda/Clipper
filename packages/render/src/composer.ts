import { coverUv, type UvRect } from '@clipper/core';
import type { Compositor, LayerTexture, RGBA, RenderTarget } from './compositor';
import { gpuEffect, type Values } from './effects';
import { FULL_UV } from './geometry';
import { gpuTransition } from './transitions';

/**
 * Draws one frame from prepared layers: per track a layer, or two layers blended by a transition.
 * Each layer runs its pixel effects at its size on the canvas, then lands with its transform.
 * Preview and export both go through here (SPEC §8.2).
 */

export interface PreparedLayer {
  texture: LayerTexture;
  /** Visible part of the texture, normalized. */
  crop: UvRect;
  /** Centre and size (before rotation) on the canvas, pixels. */
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** Radians, clockwise. */
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  opacity: number;
  /** Draw a blurred copy covering the frame behind it. */
  blurFill: boolean;
  /** Pixel effects in stack order, with their values for this frame. */
  effects: ReadonlyArray<{ type: string; values: Values }>;
  /** Seconds since the item's start, and its length. */
  time: number;
  duration: number;
}

export interface PreparedTrack {
  layer: PreparedLayer;
  next?: PreparedLayer;
  transition?: { type: string; values: Values; progress: number };
}

/** Effect buffers are capped at this multiple of the canvas size (a 10× zoom doesn't need a 10× buffer). */
const MAX_BUFFER_SCALE = 1.5;

export class FrameComposer {
  constructor(readonly c: Compositor) {}

  compose(tracks: ReadonlyArray<PreparedTrack>, background: RGBA): void {
    const c = this.c;
    c.begin(background);
    for (const t of tracks) {
      if (t.next && t.transition) this.drawTransition(t.layer, t.next, t.transition);
      else this.drawLayer(t.layer, null);
    }
    c.setTarget(null);
  }

  /** Draws a layer into `dst` (null = canvas). */
  drawLayer(l: PreparedLayer, dst: RenderTarget | null): void {
    const c = this.c;
    if (l.texture.width <= 0 || l.width <= 0 || l.height <= 0 || l.opacity <= 0) return;
    const W = c.canvas.width;
    const H = c.canvas.height;
    let tex = l.texture;
    let crop: UvRect = l.crop;
    let buffer: RenderTarget | null = null;

    const effects = l.effects.flatMap((e) => {
      const impl = gpuEffect(e.type);
      return impl ? [{ impl, values: e.values }] : [];
    });
    if (effects.length) {
      const k = Math.min(1, (Math.max(W, H) * MAX_BUFFER_SCALE) / Math.max(l.width, l.height));
      const bw = Math.max(2, Math.round(l.width * k));
      const bh = Math.max(2, Math.round(l.height * k));
      const frame = { time: l.time, duration: l.duration, pxScale: (W / 1080) * (bw / l.width) };
      let cur: RenderTarget | null = null;
      for (const { impl, values } of effects) {
        if (impl.isNoop?.(values, frame)) continue;
        if (!cur) {
          cur = c.acquire(bw, bh);
          c.copyInto(tex, cur, crop);
        }
        const out: RenderTarget = impl.apply(c, cur, values, frame);
        if (out !== cur) {
          c.release(cur);
          cur = out;
        }
      }
      if (cur) {
        buffer = cur;
        tex = cur.layer;
        crop = FULL_UV;
      }
    }

    c.setTarget(dst);
    if (l.blurFill) {
      const visible = { width: tex.width * crop.width, height: tex.height * crop.height };
      const cover = coverUv({ width: W, height: H }, visible);
      const uv = {
        x: crop.x + cover.x * crop.width,
        y: crop.y + cover.y * crop.height,
        width: cover.width * crop.width,
        height: cover.height * crop.height,
      };
      c.drawBlurred(tex, { x: 0, y: 0, width: W, height: H }, uv, 3, l.opacity);
      c.fillRect({ x: 0, y: 0, width: W, height: H }, [0, 0, 0, 0.2 * l.opacity]);
    }
    c.draw(tex, {
      dst: { x: l.cx - l.width / 2, y: l.cy - l.height / 2, width: l.width, height: l.height },
      crop,
      rotation: l.rotation,
      flipH: l.flipH,
      flipV: l.flipV,
      opacity: l.opacity,
    });
    if (buffer) c.release(buffer);
  }

  private drawTransition(a: PreparedLayer, b: PreparedLayer, t: NonNullable<PreparedTrack['transition']>): void {
    const c = this.c;
    const W = c.canvas.width;
    const H = c.canvas.height;
    const ta = c.acquire(W, H);
    const tb = c.acquire(W, H);
    c.setTarget(ta);
    c.clear();
    this.drawLayer(a, ta);
    c.setTarget(tb);
    c.clear();
    this.drawLayer(b, tb);
    const impl = gpuTransition(t.type) ?? gpuTransition('cross-dissolve')!;
    impl.apply(c, ta, tb, Math.min(1, Math.max(0, t.progress)), t.values, W / 1080, null);
    c.release(ta);
    c.release(tb);
  }
}
