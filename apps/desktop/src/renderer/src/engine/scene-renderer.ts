import { defaultTextStyle } from '@clipper/core';
import { Compositor, rasterizeStyledText, type LayerTexture, type Rotation } from '@clipper/render';
import type { VideoSample } from 'mediabunny';
import { layoutTestScene, type SceneSource } from './scene';

/** Draws the test scene for one moment in time. Shared by the preview and the exporter. */
export class SceneRenderer {
  readonly compositor: Compositor;
  private readonly textures: LayerTexture[] = [];
  private readonly uploaded: Array<VideoSample | null> = [];
  private readonly textTexture: LayerTexture;
  private textKey = '';
  private textSize = { width: 0, height: 0 };
  /** Texture uploads in the last render() call (0 when no layer had a new frame). */
  lastUploads = 0;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, options: { preserveDrawingBuffer?: boolean } = {}) {
    this.compositor = new Compositor(canvas, options);
    this.textTexture = this.compositor.createTexture();
  }

  render(frames: Array<VideoSample | null>, overlayText?: string): void {
    const c = this.compositor;
    this.lastUploads = 0;
    const sources: SceneSource[] = [];
    frames.forEach((frame, i) => {
      if (!this.textures[i]) this.textures[i] = c.createTexture();
      const tex = this.textures[i]!;
      if (frame && frame !== this.uploaded[i]) {
        const vf = frame.toVideoFrame();
        try {
          // Coded (stored) size + rotation metadata; the compositor rotates in the shader.
          c.upload(tex, vf, frame.codedWidth, frame.codedHeight, frame.rotation as Rotation);
        } finally {
          vf.close();
        }
        this.uploaded[i] = frame;
        this.lastUploads++;
      }
      sources.push({ width: tex.width || 16, height: tex.height || 9 });
    });

    c.begin([0, 0, 0, 1]);
    for (const op of layoutTestScene(c.width, c.height, sources)) {
      const tex = this.textures[op.layer];
      if (!tex || tex.width === 0) continue;
      if (op.kind === 'blur') {
        c.drawBlurred(tex, op.dst, op.crop, 3, 1);
        c.fillRect(op.dst, [0, 0, 0, 0.25]);
      } else {
        c.draw(tex, {
          dst: op.dst,
          crop: op.crop,
          cornerRadius: op.cornerRadius,
          borderWidth: op.borderWidth,
          borderColor: [1, 1, 1, 0.9],
        });
      }
    }

    if (overlayText) this.drawText(overlayText);
  }

  dispose(releaseContext = false): void {
    this.compositor.dispose(releaseContext);
  }

  private drawText(text: string): void {
    const c = this.compositor;
    const key = `${text}|${c.width}`;
    if (key !== this.textKey) {
      const style = { ...defaultTextStyle(), font: 'Segoe UI', size: 54, maxWidth: 0.85, strokes: [{ color: '#000000', width: 4 }] };
      const raster = rasterizeStyledText({ content: text, style, pxScale: c.width / 1080 });
      c.upload(this.textTexture, raster.canvas, raster.width, raster.height, 0, true);
      this.textKey = key;
      this.textSize = { width: raster.width, height: raster.height };
    }
    const { width, height } = this.textSize;
    c.draw(this.textTexture, { dst: { x: (c.width - width) / 2, y: c.height * 0.035, width, height } });
  }
}
