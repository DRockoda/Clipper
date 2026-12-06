import { coverUv, layerGeometry, type VideoItem } from '@clipper/core';
import { Compositor, type LayerTexture, type RGBA, type Rotation } from '@clipper/render';
import type { VideoSample } from 'mediabunny';

/** A decoded picture: a video frame, or a still image. */
export type FrameSource = VideoSample | ImageBitmap;

export interface DrawLayer {
  item: VideoItem;
  /** New picture for this item, or null to keep the last one (holds the old frame while a seek decodes). */
  frame: FrameSource | null;
}

interface TextureEntry {
  tex: LayerTexture;
  frame: FrameSource | null;
  lastUsed: number;
}

/** Textures of items not drawn for this many renders are freed. */
const TEXTURE_TTL_RENDERS = 300;

/**
 * Draws one moment of a short: its visual items bottom to top with transform, crop, fit and
 * blur-fill. The preview and the exporter both use it, so they produce the same pixels
 * (SPEC §8.2). Geometry is computed for the output size, so a half-resolution preview is simply
 * a smaller canvas.
 */
export class ShortRenderer {
  readonly compositor: Compositor;
  private readonly textures = new Map<string, TextureEntry>();
  private renders = 0;
  /** Texture uploads in the last render() call. */
  lastUploads = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, options: { preserveDrawingBuffer?: boolean } = {}) {
    this.compositor = new Compositor(canvas, options);
  }

  /** True if `layers` would draw a picture (some layer has a frame now or from before). */
  hasPicture(layers: DrawLayer[]): boolean {
    return layers.some((l) => l.frame || (this.textures.get(l.item.id)?.tex.width ?? 0) > 0);
  }

  render(layers: DrawLayer[], background: string): void {
    const c = this.compositor;
    const n = ++this.renders;
    this.lastUploads = 0;
    const W = c.width;
    const H = c.height;
    c.begin(parseColor(background));

    for (const { item, frame } of layers) {
      let entry = this.textures.get(item.id);
      if (!entry) {
        entry = { tex: c.createTexture(), frame: null, lastUsed: n };
        this.textures.set(item.id, entry);
      }
      entry.lastUsed = n;
      if (frame && frame !== entry.frame) {
        upload(c, entry.tex, frame);
        entry.frame = frame;
        this.lastUploads++;
      }
      const tex = entry.tex;
      if (tex.width === 0) continue;

      const g = layerGeometry({ width: W, height: H }, { width: tex.width, height: tex.height }, item);
      if (g.width <= 0 || g.height <= 0 || g.opacity <= 0) continue;
      if (item.fit === 'blur-fill') {
        // Blurred copy of the visible (cropped) picture covering the whole frame.
        const visible = { width: tex.width * g.crop.width, height: tex.height * g.crop.height };
        const cover = coverUv({ width: W, height: H }, visible);
        const uv = {
          x: g.crop.x + cover.x * g.crop.width,
          y: g.crop.y + cover.y * g.crop.height,
          width: cover.width * g.crop.width,
          height: cover.height * g.crop.height,
        };
        c.drawBlurred(tex, { x: 0, y: 0, width: W, height: H }, uv, 3, g.opacity);
        c.fillRect({ x: 0, y: 0, width: W, height: H }, [0, 0, 0, 0.2 * g.opacity]);
      }
      c.draw(tex, {
        dst: { x: g.cx - g.width / 2, y: g.cy - g.height / 2, width: g.width, height: g.height },
        crop: g.crop,
        rotation: g.rotation,
        flipH: g.flipH,
        flipV: g.flipV,
        opacity: g.opacity,
      });
    }

    if (n % 60 === 0) this.collect(n);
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

  private collect(now: number): void {
    for (const [id, entry] of this.textures) {
      if (now - entry.lastUsed > TEXTURE_TTL_RENDERS) {
        this.compositor.deleteTexture(entry.tex);
        this.textures.delete(id);
      }
    }
  }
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
  const n = Number.parseInt(full, 16);
  if (Number.isNaN(n)) return [0, 0, 0, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}
