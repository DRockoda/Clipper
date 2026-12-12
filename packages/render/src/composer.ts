import { coverUv, type EffectScope, type ResolvedMask, type UvRect } from '@clipper/core';
import type { Compositor, LayerTexture, RGBA, RenderTarget } from './compositor';
import { gpuEffect, type Values } from './effects';
import { FULL_UV, type Rect } from './geometry';
import { rasterizeMasks } from './masks';
import { HEADER } from './shaders';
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
  /** How the layer mixes with what is already drawn (a blend mode other than normal). */
  blend?: string;
  /** Draw a blurred copy covering the frame behind it. */
  blurFill: boolean;
  /** How strongly the blurred copy is blurred (0.5 is the usual look) and how far it is enlarged (1 just covers the frame). */
  blurAmount?: number;
  blurZoom?: number;
  /**
   * A speaker layout: the texture is drawn as several windows onto a canvas-sized picture first, and
   * that picture is the layer (the rectangle above is then the canvas, moved and scaled by the transform).
   */
  layout?: PreparedLayout;
  /**
   * Pixel effects in stack order, with their values for this frame. `scope` limits one to the inside or
   * outside of the masks; `post` runs it after the masks have cut the picture (outline, shadow).
   */
  effects: ReadonlyArray<{ type: string; values: Values; scope?: EffectScope; post?: boolean }>;
  /** Masks of the clip at this frame (outlines in fractions of the layer's own picture). */
  masks?: ReadonlyArray<ResolvedMask>;
  /** Seconds since the item's start, and its length. */
  time: number;
  duration: number;
}

/** A part of a picture, shrunk towards its middle so it shows enlarged by `zoom` (1 leaves it as it is). */
function zoomUv(
  uv: { x: number; y: number; width: number; height: number },
  zoom: number,
): { x: number; y: number; width: number; height: number } {
  const z = Math.max(1, zoom);
  const width = uv.width / z;
  const height = uv.height / z;
  return { x: uv.x + (uv.width - width) / 2, y: uv.y + (uv.height - height) / 2, width, height };
}

export type PreparedBackground =
  | { type: 'blur'; dim: number; amount: number; zoom: number }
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
  /** The transition is on the free start ('in') or end ('out') of `layer`: the other side is nothing, so what lies under shows. */
  edge?: 'in' | 'out';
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

/** Keeps the picture where the coverage (u_tex1, alpha) is. */
const MASK_CUT = `${HEADER}
uniform sampler2D u_tex1;
void main() {
  float m = texture(u_tex1, vec2(v_uv.x, 1.0 - v_uv.y)).a;
  outColor = texture(u_tex0, v_uv) * m;
}`;

/** Shows the effect's result (u_tex1) where the coverage (u_tex2, alpha) is, or where it is not when u_outside is set. */
const MASK_MIX = `${HEADER}
uniform sampler2D u_tex1;
uniform sampler2D u_tex2;
uniform float u_outside;
void main() {
  float m = texture(u_tex2, vec2(v_uv.x, 1.0 - v_uv.y)).a;
  m = mix(m, 1.0 - m, u_outside);
  outColor = mix(texture(u_tex0, v_uv), texture(u_tex1, v_uv), m);
}`;

/** The blend modes, in the order the shader numbers them (core's BLEND_MODES without "normal"). */
const BLENDS = ['screen', 'multiply', 'overlay', 'soft-light', 'lighten', 'darken', 'add', 'difference'];

/** The layer (u_tex1) mixed onto what is under it (u_tex0), both premultiplied. */
const BLEND = `${HEADER}
uniform sampler2D u_tex1;
uniform int u_mode;
vec3 mixed(vec3 b, vec3 s) {
  if (u_mode == 0) return b + s - b * s;
  if (u_mode == 1) return b * s;
  if (u_mode == 2) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
  if (u_mode == 3) return (1.0 - 2.0 * s) * b * b + 2.0 * s * b;
  if (u_mode == 4) return max(b, s);
  if (u_mode == 5) return min(b, s);
  if (u_mode == 6) return min(vec3(1.0), b + s);
  return abs(b - s);
}
void main() {
  vec4 d = texture(u_tex0, v_uv);
  vec4 s = texture(u_tex1, v_uv);
  vec3 both = mixed(unpremul(d), unpremul(s));
  outColor = vec4(s.rgb * (1.0 - d.a) + d.rgb * (1.0 - s.a) + both * s.a * d.a, s.a + d.a * (1.0 - s.a));
}`;

/** Effect buffers are capped at this multiple of the canvas size (a 10× zoom doesn't need a 10× buffer). */
const MAX_BUFFER_SCALE = 1.5;

export class FrameComposer {
  /** Coverage pictures of the masks last drawn (for cutting, and for effects limited to a mask), kept while they don't change. */
  private readonly maskSlots = new Map<string, { tex: LayerTexture; key: string }>();

  constructor(readonly c: Compositor) {}

  compose(tracks: ReadonlyArray<PreparedTrack>, background: RGBA, gradient?: { from: RGBA; to: RGBA; angle: number }): void {
    const c = this.c;
    c.begin(background);
    if (gradient) {
      // A gradient canvas colour: painted first, under everything. `angle` is CSS-style (0° up, 90° right).
      const a = (gradient.angle * Math.PI) / 180;
      c.pass(
        c.passProgram('layout-gradient', GRADIENT_FRAG),
        [],
        null,
        (u, gl) => {
          gl.uniform4f(u('u_from')!, gradient.from[0], gradient.from[1], gradient.from[2], 1);
          gl.uniform4f(u('u_to')!, gradient.to[0], gradient.to[1], gradient.to[2], 1);
          gl.uniform2f(u('u_dir')!, Math.sin(a) * c.canvas.width, -Math.cos(a) * c.canvas.height);
        },
        false,
      );
    }
    for (const t of tracks) {
      if (t.next && t.transition) this.drawTransition(t.layer, t.next, t.transition);
      else if (t.edge && t.transition)
        this.drawTransition(t.edge === 'out' ? t.layer : null, t.edge === 'in' ? t.layer : null, t.transition);
      else this.drawLayer(t.layer, null);
    }
    c.setTarget(null);
  }

  /** Draws a layer into `dst` (null = canvas). */
  drawLayer(l: PreparedLayer, dst: RenderTarget | null): void {
    const c = this.c;
    if (l.texture.width <= 0 || l.width <= 0 || l.height <= 0 || l.opacity <= 0) return;
    const mode = l.blend ? BLENDS.indexOf(l.blend) : -1;
    if (mode >= 0) return this.drawBlended(l, dst, mode);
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
      return impl ? [{ impl, values: e.values, scope: e.scope ?? 'all', post: !!e.post }] : [];
    });
    const masks = l.masks?.length ? l.masks : null;
    if (effects.length || masks) {
      const k = Math.min(1, (Math.max(W, H) * MAX_BUFFER_SCALE) / Math.max(l.width, l.height));
      const bw = Math.max(2, Math.round(l.width * k));
      const bh = Math.max(2, Math.round(l.height * k));
      const frame = { time: l.time, duration: l.duration, pxScale: (W / 1080) * (bw / l.width) };
      let cur: RenderTarget | null = null;
      const ensure = (): RenderTarget => {
        if (!cur) {
          cur = c.acquire(bw, bh);
          c.copyInto(tex, cur, crop);
        }
        return cur;
      };
      // Effects limited to a mask work on all of the masks; the clip is cut by those that cut.
      const cutters = masks ? masks.filter((m) => m.cut) : [];
      const cutCoverage = cutters.length ? this.coverage('cut', cutters, bw, bh, frame.pxScale) : null;
      const needRegion = !!masks && effects.some((e) => e.scope !== 'all' && !e.post);
      const coverage = !needRegion
        ? null
        : cutters.length === masks!.length
          ? cutCoverage
          : this.coverage('region', masks!, bw, bh, frame.pxScale);
      const run = (post: boolean): void => {
        for (const { impl, values, scope, post: isPost } of effects) {
          if (isPost !== post || impl.isNoop?.(values, frame)) continue;
          const before = ensure();
          const out: RenderTarget = impl.apply(c, before, values, frame);
          if (out === before) continue;
          if (coverage && !post && scope !== 'all') {
            // Limited to the inside or outside of the masks: blend the result back over the original.
            cur = this.mixByMask(before, out, coverage, scope === 'outside');
            c.release(before);
            c.release(out);
          } else {
            c.release(before);
            cur = out;
          }
        }
      };
      run(false);
      if (cutCoverage) {
        const before = ensure();
        cur = this.cut(before, cutCoverage);
        c.release(before);
      }
      run(true);
      if (cur) {
        buffer = cur;
        tex = (cur as RenderTarget).layer;
        crop = FULL_UV;
      }
    }

    c.setTarget(dst);
    if (l.blurFill) {
      const visible = { width: tex.width * crop.width, height: tex.height * crop.height };
      const cover = coverUv({ width: W, height: H }, visible);
      const uv = zoomUv(
        {
          x: crop.x + cover.x * crop.width,
          y: crop.y + cover.y * crop.height,
          width: cover.width * crop.width,
          height: cover.height * crop.height,
        },
        l.blurZoom ?? 1,
      );
      c.drawBlurred(tex, { x: 0, y: 0, width: W, height: H }, uv, 3, l.opacity, l.blurAmount ?? 0.5);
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

  /** The layer drawn on its own, then mixed with what the target already holds. */
  private drawBlended(l: PreparedLayer, dst: RenderTarget | null, mode: number): void {
    const c = this.c;
    const top = c.acquire(c.canvas.width, c.canvas.height);
    c.setTarget(top);
    c.clear();
    this.drawLayer({ ...l, blend: undefined }, top);
    c.setTarget(dst);
    const under = c.snapshot();
    c.pass(c.passProgram('blend', BLEND), [under.layer, top.layer], dst, (u, gl) => {
      gl.uniform1i(u('u_tex1'), 1);
      gl.uniform1i(u('u_mode'), mode);
    });
    c.release(under);
    c.release(top);
  }

  /** The masks' coverage as a texture (alpha), redrawn only when the masks or the buffer change. */
  private coverage(slot: string, masks: ReadonlyArray<ResolvedMask>, width: number, height: number, pxScale: number): LayerTexture {
    const c = this.c;
    const key = `${width}x${height}|${pxScale.toFixed(4)}|${JSON.stringify(masks)}`;
    let entry = this.maskSlots.get(slot);
    if (!entry) {
      entry = { tex: c.createTexture(), key: '' };
      this.maskSlots.set(slot, entry);
    }
    if (key !== entry.key) {
      const canvas = rasterizeMasks(masks, width, height, pxScale);
      c.upload(entry.tex, canvas, canvas.width, canvas.height, 0, true);
      entry.key = key;
    }
    return entry.tex;
  }

  /** The picture where the coverage is, see-through elsewhere. */
  private cut(src: RenderTarget, coverage: LayerTexture): RenderTarget {
    const c = this.c;
    const dst = c.acquire(src.width, src.height);
    c.pass(c.passProgram('mask-cut', MASK_CUT), [src.layer, coverage], dst);
    return dst;
  }

  private mixByMask(before: RenderTarget, after: RenderTarget, coverage: LayerTexture, outside: boolean): RenderTarget {
    const c = this.c;
    const dst = c.acquire(before.width, before.height);
    c.pass(c.passProgram('mask-mix', MASK_MIX), [before.layer, after.layer, coverage], dst, (u, gl) => {
      gl.uniform1f(u('u_outside'), outside ? 1 : 0);
    });
    return dst;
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
      c.drawBlurred(source, full, zoomUv(cover, bg.zoom), 3, 1, bg.amount);
      if (bg.dim > 0) c.fillRect(full, [0, 0, 0, bg.dim]);
    }
    for (const r of layout.regions) {
      if (r.dst.width <= 0 || r.dst.height <= 0) continue;
      // Corners can be rounded no further than a circle (or a pill) of the window's shorter side.
      const radius = Math.min(r.radius * k, Math.min(r.dst.width, r.dst.height) / 2);
      if (r.shadow) {
        // Soft shadow: stacked, growing, faint copies of the window's shape, shifted down a little.
        for (let i = 1; i <= 8; i++) {
          const s = i * 3 * k;
          c.fillRect(
            { x: r.dst.x - s, y: r.dst.y - s + 8 * k, width: r.dst.width + 2 * s, height: r.dst.height + 2 * s },
            [0, 0, 0, 0.045],
            radius + s,
          );
        }
      }
      c.draw(source, {
        dst: r.dst,
        crop: r.crop,
        cornerRadius: radius,
        borderWidth: r.border ? r.border.width * k : 0,
        borderColor: r.border?.color,
      });
    }
    for (const d of layout.dividers) c.fillRect(d.rect, d.color);
    return buf;
  }

  /** A side that is null is nothing: see-through, so the transition fades the other side in or out over what is below. */
  private drawTransition(a: PreparedLayer | null, b: PreparedLayer | null, t: NonNullable<PreparedTrack['transition']>): void {
    const c = this.c;
    const W = c.canvas.width;
    const H = c.canvas.height;
    const ta = c.acquire(W, H);
    const tb = c.acquire(W, H);
    c.setTarget(ta);
    c.clear();
    if (a) this.drawLayer(a, ta);
    c.setTarget(tb);
    c.clear();
    if (b) this.drawLayer(b, tb);
    const impl = gpuTransition(t.type) ?? gpuTransition('cross-dissolve')!;
    impl.apply(c, ta, tb, Math.min(1, Math.max(0, t.progress)), t.values, W / 1080, null);
    c.release(ta);
    c.release(tb);
  }
}
