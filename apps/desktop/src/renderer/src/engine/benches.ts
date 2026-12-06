import { openMedia } from '@clipper/playback';
import { VideoSampleSink } from 'mediabunny';
import type { MediaHandle, SavedFile } from '../../../shared/ipc';
import { exportTestScene, type ExportResult } from './exporter';
import { PreviewPlayer } from './preview-player';

export interface PlaybackBenchResult {
  layers: number;
  canvas: { width: number; height: number };
  seconds: number;
  renderFps: number;
  videoFps: number;
  sourceFps: number;
  droppedFrames: number;
  droppedPercent: number;
  frameTimeP50: number;
  frameTimeP95: number;
  longTasks: number;
}

export interface SeekBenchResult {
  seeks: number;
  durationSec: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  meanMs: number;
}

export interface ExportBenchResult extends Omit<ExportResult, 'buffer'> {
  layers: number;
  saved: SavedFile | null;
}

const percentile = (values: number[], p: number): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
};
const round = (n: number, digits = 1): number => Math.round(n * 10 ** digits) / 10 ** digits;

/**
 * Plays the layers for `seconds` on a full-resolution 1080×1920 canvas (the worst case; the real
 * preview canvas is usually smaller) and measures smoothness.
 */
export async function runPlaybackBench(canvas: HTMLCanvasElement, layers: MediaHandle[], seconds: number): Promise<PlaybackBenchResult> {
  canvas.width = 1080;
  canvas.height = 1920;
  const player = new PreviewPlayer(canvas);
  let longTasks = 0;
  const observer = new PerformanceObserver((list) => {
    longTasks += list.getEntries().length;
  });
  try {
    observer.observe({ type: 'longtask', buffered: false });
  } catch {
    // longtask timing unavailable
  }
  try {
    const medias = await player.load(layers.map((l) => l.url));
    // Let decoders fill before measuring.
    await sleep(1500);
    player.resetStats();
    player.play();
    const started = performance.now();
    await sleep(seconds * 1000);
    const elapsed = (performance.now() - started) / 1000;
    player.pause();
    const presented = player['presentedTotal']() - player.totals.presented;
    const dropped = player['droppedTotal']() - player.totals.dropped;
    const sourceFps = 30;
    const expected = sourceFps * elapsed * medias.length;
    return {
      layers: medias.length,
      canvas: { width: canvas.width, height: canvas.height },
      seconds: round(elapsed),
      renderFps: round(player.totals.ticks / elapsed),
      videoFps: round(presented / elapsed / Math.max(1, medias.length)),
      sourceFps,
      droppedFrames: dropped,
      droppedPercent: round((100 * dropped) / Math.max(1, expected), 2),
      frameTimeP50: round(percentile(player.totals.frameTimes, 0.5), 2),
      frameTimeP95: round(percentile(player.totals.frameTimes, 0.95), 2),
      longTasks,
    };
  } finally {
    observer.disconnect();
    player.dispose();
  }
}

/** Random seeks on a long file: time until the exact frame is decoded. */
export async function runSeekBench(media: MediaHandle, seeks = 30): Promise<SeekBenchResult> {
  const opened = await openMedia(media.url);
  try {
    if (!opened.video) throw new Error('Seek media has no video track.');
    const sink = new VideoSampleSink(opened.video);
    // Warm up the decoder.
    (await sink.getSample(0))?.close();
    const times: number[] = [];
    let seed = 12345;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let i = 0; i < seeks; i++) {
      const t = random() * (opened.durationSec - 1);
      const t0 = performance.now();
      const sample = await sink.getSample(t);
      times.push(performance.now() - t0);
      sample?.close();
    }
    return {
      seeks,
      durationSec: round(opened.durationSec),
      p50Ms: round(percentile(times, 0.5)),
      p95Ms: round(percentile(times, 0.95)),
      maxMs: round(Math.max(...times)),
      meanMs: round(times.reduce((a, b) => a + b, 0) / times.length),
    };
  } finally {
    opened.dispose();
  }
}

export async function runExportBench(
  layers: MediaHandle[],
  seconds: number,
  label: string,
  onProgress?: (f: number) => void,
): Promise<ExportBenchResult> {
  const result = await exportTestScene(
    layers.map((l) => l.url),
    { seconds, onProgress },
  );
  const saved = await window.clipper.media.saveExport({ suggestedName: `export-${label}.mp4`, data: result.buffer });
  const { buffer: _buffer, ...rest } = result;
  return { ...rest, realtimeFactor: round(rest.realtimeFactor, 2), layers: layers.length, saved };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** The GPU WebGL actually renders on (the main process can't tell which of two GPUs is used). */
export function webglRendererName(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'WebGL2 unavailable';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}
