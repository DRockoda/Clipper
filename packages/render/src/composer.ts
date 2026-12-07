import { coverUv, type UvRect } from '@clipper/core';
import type { Compositor, LayerTexture, RGBA, RenderTarget } from './compositor';
import { gpuEffect, type Values } from './effects';
import { FULL_UV, type Rect } from './geometry';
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
  /**
   * A speaker layout: the texture is drawn as several windows onto a canvas-sized picture first, and
   * that picture is the layer (the rectangle above is then the canvas, moved and scaled by the transform).
   */
  layout?: PreparedLayout;
  /** Pixel effects in stack order, with their values for this frame. */
  effects: ReadonlyArray<{ type: string; values: Values }>;
  /** Seconds since the item's start, and its length. */
  time: number;
  duration: number;
}

export type PreparedBackground =
  | { type: 'blur'; dim: number }
  | { type: 'color'; color: RGBA }
  | { type: 'gradient'; from: RGBA; to: RGBA; angle: number }
  | { type: 'none' };

export interface PreparedLayout {
  background: PreparedBackground;
  /** Windows in drawing order, all in canvas pixels. */
  regions: ReadonlyArray<{
    /** Part of the source shown, normalized. */
    crop: UvRect;
    dst: Rect;
    radius: number;
    border: { width: number; color: RGBA } | null;
    shadow: boolean;
  }>;
  dividers: ReadonlyArray<{ rect: Rect; color: RGBA }>;
}

export interface PreparedTrack {
  layer: PreparedLayer;
  next?: PreparedLayer;
  transition?: { type: string; values: Values; progress: number };
}

/** Linear gradient across the canvas. u_dir is the direction in image space (y down); 90° runs top to bottom. */
const GRADIENT_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec4 u_from;
uniform vec4 u_to;
uniform vec2 u_dir;
out vec4 outColor;
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) - 0.5;
  float t = clamp(0.5 + dot(p, u_dir) / (abs(u_dir.x) + abs(u_dir.y)), 0.0, 1.0);
  outColor = mix(u_from, u_to, t);
}`;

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
    let layoutBuffer: RenderTarget | null = null;
    if (l.layout) {
      layoutBuffer = this.drawLayout(l.texture, l.layout);
      tex = layoutBuffer.layer;
      crop = FULL_UV;
    }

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
    if (layoutBuffer) c.release(layoutBuffer);
  }

  /** Renders a speaker layout (background, windows, dividers) into a canvas-sized buffer. */
  private drawLayout(source: LayerTexture, layout: PreparedLayout): RenderTarget {
    const c = this.c;
    const W = c.canvas.width;
    const H = c.canvas.height;
    const k = W / 1080;
    const buf = c.acquire(W, H);
    c.setTarget(buf);
    c.clear();
    const bg = layout.background;
    const full = { x: 0, y: 0, width: W, height: H };
    if (bg.type === 'color') c.fillRect(full, bg.color);
    else if (bg.type === 'gradient') {
      c.pass(
        c.passProgram('layout-gradient', GRADIENT_FRAG),
        [],
        buf,
        (u, gl) => {
          const a = (bg.angle * Math.PI) / 180;
          gl.uniform4f(u('u_from')!, bg.from[0], bg.from[1], bg.from[2], 1);
          gl.uniform4f(u('u_to')!, bg.to[0], bg.to[1], bg.to[2], 1);
          gl.uniform2f(u('u_dir')!, Math.cos(a), Math.sin(a));
        },
        false,
      );
    } else if (bg.type === 'blur' && source.width > 0) {
      // The whole source, enlarged to cover the canvas and blurred.
      const cover = coverUv({ width: W, height: H }, source);
      c.drawBlurred(source, full, cover, 3, 1);
      if (bg.dim > 0) c.fillRect(full, [0, 0, 0, bg.dim]);
    }
    for (const r of layout.regions) {
      if (r.dst.width <= 0 || r.dst.height <= 0) continue;
      if (r.shadow) {
        // Soft shadow: stacked, growing, faint copies of the window's shape, shifted down a little.
        for (let i = 1; i <= 8; i++) {
          const s = i * 3 * k;
          c.fillRect(
            { x: r.dst.x - s, y: r.dst.y - s + 8 * k, width: r.dst.width + 2 * s, height: r.dst.height + 2 * s },
            [0, 0, 0, 0.045],
            r.radius * k + s,
          );
        }
      }
      c.draw(source, {
        dst: r.dst,
        crop: r.crop,
        cornerRadius: r.radius * k,
        borderWidth: r.border ? r.border.width * k : 0,
        borderColor: r.border?.color,
      });
    }
    for (const d of layout.dividers) c.fillRect(d.rect, d.color);
    return buf;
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
