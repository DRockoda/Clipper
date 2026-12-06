import { formatTimecode, secondsToMicros } from '@clipper/core';
import { FrameStream, openMedia, PlaybackClock, type OpenedMedia } from '@clipper/playback';
import { SceneRenderer } from './scene-renderer';

export interface PlayerStats {
  /** Render-loop iterations per second (display refresh while playing). */
  renderFps: number;
  /** New video frames shown per second, averaged over layers (ideally the source fps). */
  videoFps: number;
  /** Frames skipped because decoding fell behind, in the last second. */
  dropped: number;
  /** Decoded frames waiting, per layer. */
  buffered: number[];
  /** 95th percentile of time spent in one render-loop iteration, ms. */
  frameTimeP95: number;
}

export interface PlayerSnapshot {
  time: number;
  duration: number;
  playing: boolean;
}

/**
 * Plays one or more media layers through the shared compositor. The render loop never waits on
 * decoding: each tick shows the newest decoded frame for the current time.
 */
export class PreviewPlayer {
  private medias: OpenedMedia[] = [];
  private streams: FrameStream[] = [];
  private readonly renderer: SceneRenderer;
  private readonly clock = new PlaybackClock();
  private raf = 0;
  private disposed = false;
  private lastKey = '';
  private lastFrames: Array<unknown> = [];
  duration = 0;
  showOverlay = true;
  onStats?: (stats: PlayerStats) => void;
  onTime?: (snapshot: PlayerSnapshot) => void;

  // stats window
  private windowStart = performance.now();
  private ticks = 0;
  private framesAtWindowStart = 0;
  private droppedAtWindowStart = 0;
  private frameTimes: number[] = [];
  /** Totals since load, for benchmarks. */
  totals = { ticks: 0, presented: 0, dropped: 0, frameTimes: [] as number[] };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new SceneRenderer(canvas);
  }

  async load(urls: string[]): Promise<OpenedMedia[]> {
    this.release();
    const medias = await Promise.all(urls.map((u) => openMedia(u)));
    if (this.disposed) {
      medias.forEach((m) => m.dispose());
      return [];
    }
    const playable = medias.filter((m) => m.video && m.canDecodeVideo);
    medias.filter((m) => !playable.includes(m)).forEach((m) => m.dispose());
    this.medias = playable;
    this.streams = playable.map((m) => new FrameStream(m.video!));
    this.duration = playable.length ? Math.min(...playable.map((m) => m.durationSec)) : 0;
    this.seek(0);
    this.resetStats();
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);
    return medias;
  }

  get playing(): boolean {
    return this.clock.playing;
  }

  play(): void {
    if (this.clock.time >= this.duration - 0.05) this.seek(0);
    this.clock.play();
    this.emitTime();
  }

  pause(): void {
    this.clock.pause();
    this.emitTime();
  }

  toggle(): void {
    if (this.clock.playing) this.pause();
    else this.play();
  }

  seek(timeSec: number): void {
    const t = Math.min(Math.max(0, timeSec), Math.max(0, this.duration - 0.001));
    this.clock.seek(t);
    for (const s of this.streams) s.seek(t);
    this.emitTime();
  }

  resetStats(): void {
    this.windowStart = performance.now();
    this.ticks = 0;
    this.framesAtWindowStart = this.presentedTotal();
    this.droppedAtWindowStart = this.droppedTotal();
    this.frameTimes = [];
    this.totals = { ticks: 0, presented: this.presentedTotal(), dropped: this.droppedTotal(), frameTimes: [] };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.release();
    this.renderer.dispose();
  }

  private release(): void {
    this.streams.forEach((s) => s.dispose());
    this.medias.forEach((m) => m.dispose());
    this.streams = [];
    this.medias = [];
  }

  private presentedTotal(): number {
    return this.streams.reduce((n, s) => n + s.presentedFrames, 0);
  }

  private droppedTotal(): number {
    return this.streams.reduce((n, s) => n + s.droppedFrames, 0);
  }

  private emitTime(): void {
    this.onTime?.({ time: this.clock.time, duration: this.duration, playing: this.clock.playing });
  }

  private readonly tick = (): void => {
    if (this.disposed) return;
    const start = performance.now();
    let t = this.clock.time;
    if (this.clock.playing && this.duration > 0 && t >= this.duration) {
      // Loop for continuous playback tests.
      this.seek(0);
      t = 0;
    }
    if (this.streams.length) {
      const frames = this.streams.map((s) => s.frameAt(t));
      const label = this.showOverlay ? `THE CLIPPER · ${formatTimecode(secondsToMicros(Math.floor(t)))}` : undefined;
      // While paused, only redraw when something changed (saves battery on laptops).
      const key = `${this.canvas.width}x${this.canvas.height}|${label ?? ''}`;
      const changed = key !== this.lastKey || frames.some((f, i) => f !== this.lastFrames[i]);
      if (this.clock.playing || changed) {
        this.renderer.render(frames, label);
        this.lastKey = key;
        this.lastFrames = frames;
      }
    }
    const spent = performance.now() - start;
    this.frameTimes.push(spent);
    if (this.clock.playing) {
      this.totals.ticks++;
      this.totals.frameTimes.push(spent);
    }
    this.ticks++;

    const now = performance.now();
    if (now - this.windowStart >= 1000) {
      const secs = (now - this.windowStart) / 1000;
      const presented = this.presentedTotal();
      const dropped = this.droppedTotal();
      const layers = Math.max(1, this.streams.length);
      const sorted = [...this.frameTimes].sort((a, b) => a - b);
      this.onStats?.({
        renderFps: this.ticks / secs,
        videoFps: (presented - this.framesAtWindowStart) / secs / layers,
        dropped: dropped - this.droppedAtWindowStart,
        buffered: this.streams.map((s) => s.bufferedFrames),
        frameTimeP95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
      });
      this.windowStart = now;
      this.ticks = 0;
      this.framesAtWindowStart = presented;
      this.droppedAtWindowStart = dropped;
      this.frameTimes = [];
    }
    if (this.clock.playing) this.emitTime();
    this.raf = requestAnimationFrame(this.tick);
  };
}
