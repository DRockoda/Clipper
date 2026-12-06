import { FrameStream, openMedia } from '@clipper/playback';
import { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH } from 'mediabunny';
import { SceneRenderer } from './scene-renderer';

export interface ExportOptions {
  width?: number;
  height?: number;
  fps?: number;
  seconds: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  buffer: ArrayBuffer;
  frames: number;
  seconds: number;
  elapsedMs: number;
  /** Media seconds produced per wall-clock second (≥ 1 means faster than real time). */
  realtimeFactor: number;
  /** Where time went, ms. */
  decodeMs: number;
  renderMs: number;
  encodeMs: number;
  hardwareEncoder: boolean;
}

/**
 * Stage 0 export spike: renders the test scene frame by frame through the same compositor the
 * preview uses, encodes with WebCodecs (GPU when available) and muxes to MP4 in memory.
 * Video only; the audio path is part of Stage 1.
 */
export async function exportTestScene(urls: string[], options: ExportOptions): Promise<ExportResult> {
  const width = options.width ?? 1080;
  const height = options.height ?? 1920;
  const fps = options.fps ?? 30;
  const medias = await Promise.all(urls.map((u) => openMedia(u)));
  const usable = medias.filter((m) => m.video && m.canDecodeVideo);
  if (!usable.length) throw new Error('None of the selected media can be decoded.');
  const streams = usable.map((m) => new FrameStream(m.video!, 12));

  const canvas = new OffscreenCanvas(width, height);
  const renderer = new SceneRenderer(canvas, { preserveDrawingBuffer: true });

  const hardwareEncoder = await canEncodeVideo('avc', {
    width,
    height,
    bitrate: QUALITY_HIGH,
    hardwareAcceleration: 'prefer-hardware',
  });
  const source = new CanvasSource(canvas, {
    codec: 'avc',
    quality: QUALITY_HIGH,
    keyFrameInterval: 2,
    hardwareAcceleration: hardwareEncoder ? 'prefer-hardware' : 'no-preference',
  });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();

  const total = Math.round(options.seconds * fps);
  let decodeMs = 0;
  let renderMs = 0;
  let encodeMs = 0;
  const started = performance.now();
  try {
    for (let i = 0; i < total; i++) {
      if (options.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const t = i / fps;
      const t0 = performance.now();
      const frames = await Promise.all(streams.map((s, k) => s.frameAtAsync(t % usable[k]!.durationSec)));
      const t1 = performance.now();
      renderer.render(frames, `THE CLIPPER · EXPORT TEST · ${Math.floor(t)}s`);
      const t2 = performance.now();
      await source.add(t, 1 / fps);
      const t3 = performance.now();
      decodeMs += t1 - t0;
      renderMs += t2 - t1;
      encodeMs += t3 - t2;
      if (i % 10 === 0) options.onProgress?.(i / total);
    }
    await output.finalize();
  } finally {
    streams.forEach((s) => s.dispose());
    medias.forEach((m) => m.dispose());
    renderer.dispose(true);
  }
  const elapsedMs = performance.now() - started;
  options.onProgress?.(1);
  const buffer = output.target.buffer;
  if (!buffer) throw new Error('Export produced no data.');
  return {
    buffer,
    frames: total,
    seconds: options.seconds,
    elapsedMs: Math.round(elapsedMs),
    realtimeFactor: options.seconds / (elapsedMs / 1000),
    decodeMs: Math.round(decodeMs),
    renderMs: Math.round(renderMs),
    encodeMs: Math.round(encodeMs),
    hardwareEncoder,
  };
}
