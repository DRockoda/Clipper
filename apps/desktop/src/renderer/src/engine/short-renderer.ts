import {
  activeEffects,
  animatedLayer,
  cardDef,
  effectValues,
  layerGeometry,
  resolveLayout,
  resolveMasks,
  textAnimationFrame,
  transitionValues,
  type LayerState,
  type Short,
  type TextItem,
  type TrackVisual,
  type Transform,
  type VideoItem,
  firstColour,
  parseGradient,
} from '@clipper/core';
import {
  Compositor,
  FrameComposer,
  cardFrameKey,
  rasterizeCard,
  rasterizeStyledText,
  type LayerTexture,
  type PreparedLayer,
  type PreparedLayout,
  type PreparedTrack,
  type RGBA,
  type Rotation,
} from '@clipper/render';
import type { VideoSample } from 'mediabunny';

/** A decoded picture: a video frame, or a still image. */
export type FrameSource = VideoSample | ImageBitmap;

/** New picture for a video item, or null to keep its last one (holds the old frame while a seek decodes). */
export type FrameLookup = (itemId: string) => FrameSource | null;

interface TextureEntry {
  tex: LayerTexture;
  frame: FrameSource | null;
  /** For text: what the texture shows (null = re-rasterize every frame). */
  textKey: string | null;
  lastUsed: number;
}

/** Textures of items not drawn for this many renders are freed. */
const TEXTURE_TTL_RENDERS = 300;

/**
 * Draws one moment of a short: per video track its item, or two items blended by a transition,
 * with keyframes, effects and text animation applied. The preview and the exporter both use it,
 * so they produce the same pixels (SPEC §8.2). Geometry is computed for the output size, so a
 * half-resolution preview is simply a smaller canvas.
 */
export class ShortRenderer {
  readonly compositor: Compositor;
  private readonly composer: FrameComposer;
  private readonly textures = new Map<string, TextureEntry>();
  private renders = 0;
  /** Texture uploads in the last render() call. */
  lastUploads = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, options: { preserveDrawingBuffer?: boolean } = {}) {
    this.compositor = new Compositor(canvas, options);
    this.composer = new FrameComposer(this.compositor);
  }

  /** True if the frame would show a picture (text, a new frame, or one kept from before). */
  hasPicture(visuals: TrackVisual[], frames: FrameLookup): boolean {
    return visuals.some((v) =>
      [v.layer, v.next].some(
        (l) => l && (l.item.type === 'text' || frames(l.item.id) || (this.textures.get(l.item.id)?.tex.width ?? 0) > 0),
      ),
    );
  }

  render(short: Short, visuals: TrackVisual[], frames: FrameLookup): void {
    const n = ++this.renders;
    this.lastUploads = 0;
    const tracks: PreparedTrack[] = [];
    for (const v of visuals) {
      const layer = this.prepare(v.layer, frames, n);
      const next = v.next ? this.prepare(v.next, frames, n) : null;
      if (v.transition && v.edge && layer) {
        tracks.push({
          layer,
          edge: v.edge,
          transition: { type: v.transition.type, values: transitionValues(v.transition), progress: v.progress ?? 0 },
        });
      } else if (v.transition && next && layer) {
        tracks.push({
          layer,
          next,
          transition: { type: v.transition.type, values: transitionValues(v.transition), progress: v.progress ?? 0 },
        });
      } else if (layer || next) {
        // Only one side has a picture yet: show it alone.
        tracks.push({ layer: (layer ?? next)! });
      }
    }
    const gradient = parseGradient(short.canvas.background);
    this.composer.compose(
      tracks,
      parseColor(firstColour(short.canvas.background)),
      gradient ? { from: parseColor(gradient.from), to: parseColor(gradient.to), angle: gradient.angle } : undefined,
    );
    if (n % 60 === 0) this.collect(n);
  }

  /** Text textures are redrawn on next use (e.g. after fonts finished loading). */
  invalidateText(): void {
    for (const e of this.textures.values()) e.textKey = null;
  }

  /** Forgets an item's texture (e.g. its media changed). */
  forget(itemId: string): void {
    const entry = this.textures.get(itemId);
    if (!entry) return;
    this.compositor.deleteTexture(entry.tex);
    this.textures.delete(itemId);
  }

  dispose(releaseContext = false): void {
    this.textures.clear();
    this.compositor.dispose(releaseContext);
  }

  // -------------------------------------------------------------------------------------------

  private entry(id: string, n: number): TextureEntry {
    let entry = this.textures.get(id);
    if (!entry) {
      entry = { tex: this.compositor.createTexture(), frame: null, textKey: null, lastUsed: n };
      this.textures.set(id, entry);
    }
    entry.lastUsed = n;
    return entry;
  }

  private prepare(state: LayerState, frames: FrameLookup, n: number): PreparedLayer | null {
    return state.item.type === 'video' ? this.prepareVideo(state.item, state, frames, n) : this.prepareText(state.item, state, n);
  }

  private prepareVideo(item: VideoItem, state: LayerState, frames: FrameLookup, n: number): PreparedLayer | null {
    const c = this.compositor;
    const entry = this.entry(item.id, n);
    const frame = frames(item.id);
    if (frame && frame !== entry.frame) {
      upload(c, entry.tex, frame);
      entry.frame = frame;
      this.lastUploads++;
    }
    const tex = entry.tex;
    if (tex.width === 0) return null;
    const canvas = { width: c.width, height: c.height };
    const anim = animatedLayer(item, state.local, canvas);
    if (item.layout) return this.prepareLayout(item, state, tex, anim.transform, canvas);
    const g = layerGeometry(
      canvas,
      { width: tex.width, height: tex.height },
      { transform: anim.transform, crop: anim.crop, fit: item.fit },
    );
    const { cx, cy } = shifted(g.cx, g.cy, anim.shift.x * g.width, anim.shift.y * g.height, g.rotation);
    return {
      texture: tex,
      crop: g.crop,
      cx,
      cy,
      width: g.width,
      height: g.height,
      rotation: g.rotation,
      flipH: g.flipH,
      flipV: g.flipV,
      opacity: g.opacity,
      blurFill: item.fit === 'blur-fill',
      blurAmount: item.fillBlur,
      blurZoom: item.fillZoom,
      effects: pixelEffects(item, state.local),
      blend: blendOf(item, state.local),
      masks: item.masks.length ? resolveMasks(item, state.local, g.width / Math.max(1, g.height)) : undefined,
      time: state.local / 1e6,
      duration: item.duration / 1e6,
    };
  }

  /** A speaker-layout clip: its windows are drawn onto a canvas-sized picture that then behaves like any layer. */
  private prepareLayout(
    item: VideoItem,
    state: LayerState,
    tex: LayerTexture,
    transform: Transform,
    canvas: { width: number; height: number },
  ): PreparedLayer | null {
    const resolved = resolveLayout(item, state.local, canvas, { width: tex.width, height: tex.height });
    if (!resolved) return null;
    const { width: W, height: H } = canvas;
    const bg = resolved.background;
    const background: PreparedLayout['background'] =
      bg.type === 'color'
        ? { type: 'color', color: parseColor(bg.color) }
        : bg.type === 'gradient'
          ? { type: 'gradient', from: parseColor(bg.from), to: parseColor(bg.to), angle: bg.angle }
          : bg.type === 'blur'
            ? { type: 'blur', dim: bg.dim, amount: bg.amount, zoom: bg.zoom }
            : { type: 'none' };
    const layout: PreparedLayout = {
      background,
      regions: resolved.regions.map((r) => ({
        crop: r.src,
        dst: { x: r.dst.x * W, y: r.dst.y * H, width: r.dst.width * W, height: r.dst.height * H },
        radius: r.radius,
        border: r.border ? { width: r.border.width, color: parseColor(r.border.color) } : null,
        shadow: r.shadow,
      })),
      dividers: resolved.dividers.map((d) => ({ rect: { x: d.x, y: d.y, width: d.width, height: d.height }, color: parseColor(d.color) })),
    };
    return {
      texture: tex,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      cx: transform.x * W,
      cy: transform.y * H,
      width: W * transform.scale,
      height: H * transform.scale,
      rotation: (transform.rotation * Math.PI) / 180,
      flipH: transform.flipH,
      flipV: transform.flipV,
      opacity: transform.opacity,
      blurFill: false,
      layout,
      effects: pixelEffects(item, state.local),
      blend: blendOf(item, state.local),
      masks: item.masks.length ? resolveMasks(item, state.local, W / Math.max(1, H)) : undefined,
      time: state.local / 1e6,
      duration: item.duration / 1e6,
    };
  }

  /** A card face: drawn into a texture like text, again whenever its picture would differ. */
  private prepareCard(item: TextItem, state: LayerState, n: number): PreparedLayer | null {
    const card = item.card!;
    const c = this.compositor;
    const W = c.width;
    const H = c.height;
    const anim = animatedLayer(item, state.local, { width: W, height: H });
    const ta = textAnimationFrame(item, state.local);
    const scale = anim.transform.scale * ta.block.scale;
    if (scale <= 0.001) return null;
    const rasterScale = Math.min(4, Math.max(0.25, 2 ** (Math.round(Math.log2(scale) * 4) / 4)));
    const pxScale = (W / 1080) * rasterScale;
    const entry = this.entry(item.id, n);
    const time = state.local / 1e6;
    const duration = item.duration / 1e6;
    const key = `${cardFrameKey(card, time, duration)}|${pxScale.toFixed(4)}`;
    if (key !== entry.textKey || entry.tex.width === 0) {
      const raster = rasterizeCard({ card, pxScale, time, duration });
      c.upload(entry.tex, raster.canvas, raster.width, raster.height, 0, true);
      entry.textKey = key;
      this.lastUploads++;
    }
    const k = scale / rasterScale;
    const em = 60 * (W / 1080) * scale;
    const rotation = ((anim.transform.rotation + ta.block.rotation) * Math.PI) / 180;
    const width = entry.tex.width * k;
    const height = entry.tex.height * k;
    const base = shifted(anim.transform.x * W, anim.transform.y * H, anim.shift.x * width, anim.shift.y * height, rotation);
    return {
      texture: entry.tex,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      cx: base.cx + ta.block.dx * em,
      cy: base.cy + ta.block.dy * em,
      width,
      height,
      rotation,
      flipH: anim.transform.flipH,
      flipV: anim.transform.flipV,
      opacity: anim.transform.opacity * ta.block.opacity,
      blurFill: false,
      effects: pixelEffects(item, state.local),
      blend: blendOf(item, state.local),
      time,
      duration,
    };
  }

  private prepareText(item: TextItem, state: LayerState, n: number): PreparedLayer | null {
    if (item.card) return this.prepareCard(item, state, n);
    const c = this.compositor;
    const W = c.width;
    const H = c.height;
    const anim = animatedLayer(item, state.local, { width: W, height: H });
    const ta = textAnimationFrame(item, state.local);
    const scale = anim.transform.scale * ta.block.scale;
    if (scale <= 0.001 || !item.content.trim()) return null;
    // Rasterize near the drawn size so text stays crisp, in steps so a zoom doesn't redraw every frame.
    const rasterScale = Math.min(4, Math.max(0.25, 2 ** (Math.round(Math.log2(scale) * 4) / 4)));
    const pxScale = (W / 1080) * rasterScale;
    const entry = this.entry(item.id, n);
    const key = ta.perUnit ? null : `${item.content}|${JSON.stringify(item.style)}|${pxScale.toFixed(4)}`;
    if (key === null || key !== entry.textKey || entry.tex.width === 0) {
      const raster = rasterizeStyledText({ content: item.content, style: item.style, pxScale, perUnit: ta.perUnit });
      c.upload(entry.tex, raster.canvas, raster.width, raster.height, 0, true);
      entry.textKey = key;
      this.lastUploads++;
    }
    const k = scale / rasterScale;
    const em = item.style.size * (W / 1080) * scale;
    const rotation = ((anim.transform.rotation + ta.block.rotation) * Math.PI) / 180;
    const width = entry.tex.width * k;
    const height = entry.tex.height * k;
    const base = shifted(anim.transform.x * W, anim.transform.y * H, anim.shift.x * width, anim.shift.y * height, rotation);
    return {
      texture: entry.tex,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      cx: base.cx + ta.block.dx * em,
      cy: base.cy + ta.block.dy * em,
      width,
      height,
      rotation,
      flipH: anim.transform.flipH,
      flipV: anim.transform.flipV,
      opacity: anim.transform.opacity * ta.block.opacity,
      blurFill: false,
      effects: pixelEffects(item, state.local),
      blend: blendOf(item, state.local),
      time: state.local / 1e6,
      duration: item.duration / 1e6,
    };
  }

  private collect(now: number): void {
    for (const [id, entry] of this.textures) {
      if (now - entry.lastUsed > TEXTURE_TTL_RENDERS) {
        this.compositor.deleteTexture(entry.tex);
        this.textures.delete(id);
      }
    }
  }
}

/** The clip's blend mode, if it has one switched on. */
function blendOf(item: VideoItem | TextItem, local: number): string | undefined {
  const blend = activeEffects(item).find((e) => e.def.type === 'blend');
  return blend ? String(effectValues(blend.effect, item, local)['mode']) : undefined;
}

/** Pixel effects of an item with their values at item-local time `local`. */
function pixelEffects(item: VideoItem | TextItem, local: number): PreparedLayer['effects'] {
  return activeEffects(item)
    .filter(({ def }) => def.kind === 'pixel')
    .map(({ effect, def }) => ({
      type: effect.type,
      values: effectValues(effect, item, local),
      scope: effect.scope,
      post: def.stage === 'post-mask',
    }));
}

/** Moves a centre by a shift given in the layer's own (rotated) frame. */
function shifted(cx: number, cy: number, sx: number, sy: number, rotation: number): { cx: number; cy: number } {
  if (!sx && !sy) return { cx, cy };
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { cx: cx + sx * cos - sy * sin, cy: cy + sx * sin + sy * cos };
}

function upload(c: Compositor, tex: LayerTexture, frame: FrameSource): void {
  if (frame instanceof ImageBitmap) {
    c.upload(tex, frame, frame.width, frame.height, 0, true);
    return;
  }
  const vf = frame.toVideoFrame();
  try {
    // Coded (stored) size + rotation metadata; the compositor rotates in the shader.
    c.upload(tex, vf, frame.codedWidth, frame.codedHeight, frame.rotation as Rotation);
  } finally {
    vf.close();
  }
}

/** True when the picture changes over time even with the same source frames (animation, effects, transitions). */
export function isAnimated(v: TrackVisual): boolean {
  if (v.transition) return true;
  const item = v.layer.item;
  if (Object.keys(item.keyframes).length || item.effects.some((e) => e.enabled)) return true;
  if (item.type !== 'text') return false;
  if (item.card && cardDef(item.card.kind)?.dynamic) return true;
  return !!(item.animation.in || item.animation.out || item.animation.loop);
}

/** '#rrggbb' or '#rgb' → premultiplied-ready RGBA (0..1). */
export function parseColor(hex: string): RGBA {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : h.padEnd(6, '0').slice(0, 6);
  const v = Number.parseInt(full, 16);
  if (Number.isNaN(v)) return [0, 0, 0, 1];
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, 1];
}
