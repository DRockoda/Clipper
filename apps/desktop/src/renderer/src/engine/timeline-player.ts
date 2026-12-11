import { shortDuration, shortRange, transitionWindow, visualsAt, type Short, type TrackVisual, type VideoItem } from '@clipper/core';
import { AudioScheduler, FrameStream, MediaPool, type ClockAnchor } from '@clipper/playback';
import { AudioPlanner } from './audio-plan';
import { isAnimated, ShortRenderer, type FrameSource } from './short-renderer';

export interface ResolvedMedia {
  kind: 'video' | 'audio' | 'image';
  /** What the picture decodes from (the seek-friendly copy when there is one). */
  videoUrl: string | null;
  /** What the sound decodes from. */
  audioUrl: string | null;
  /** Length in microseconds (Infinity for stills). */
  durationMicros: number;
  /** Waveform peaks, for ducking. */
  peaks: { url: string; perSecond: number } | null;
  /** Cleaned copies of the sound that are ready, by the clean-up steps that made them (core cleanupKey). */
  cleaned?: Record<string, string>;
}

export type MediaResolver = (mediaId: string) => ResolvedMedia | null;

interface VideoSlot {
  url: string;
  stream: FrameStream | null;
  image: ImageBitmap | null;
  failed: boolean;
  usedAt: number;
}

/** How far ahead audio is decoded and scheduled. */
const AUDIO_LOOKAHEAD_SEC = 1.2;
/** Clips starting within this window are decoded early so cuts land on time. */
const VIDEO_PREROLL_SEC = 1.5;
/** Audio scheduling happens a few times a second, not every frame. */
const AUDIO_TICK_MS = 120;
/** Delay before the first scheduled sound, giving the decoder a head start. */
const START_DELAY_SEC = 0.08;

/**
 * Plays a short in the preview. Audio is the master clock: the picture shows whatever matches
 * the sound coming out of the speakers right now, so sound and picture can't drift apart.
 *
 * The render loop never waits on decoding. Each tick it shows the newest decoded frame for the
 * current time; while a seek is decoding, the previous picture stays up instead of flashing black.
 */
export class TimelinePlayer {
  private short: Short | null = null;
  private resolve: MediaResolver = () => null;
  private readonly renderer: ShortRenderer;
  private readonly pool = new MediaPool();
  private readonly ctx: AudioContext | null;
  private readonly master: GainNode | null;
  private readonly scheduler: AudioScheduler | null;
  private readonly slots = new Map<string, VideoSlot>();
  private playingState = false;
  /** Paused position, or the timeline time playback started from. */
  private positionSec = 0;
  private anchor: ClockAnchor = { ctx: 0, timeline: 0 };
  /** Fallback clock when there's no audio device. */
  private perfAnchor = 0;
  private raf = 0;
  private lastAudioTick = 0;
  private needsDraw = true;
  private lastVisuals: TrackVisual[] = [];
  private lastFrames = new Map<string, FrameSource>();
  private lastDrawnMicros = -1;
  private readonly planner = new AudioPlanner();
  private tickNo = 0;
  private disposed = false;
  private wholeShort = false;
  private lastEmitted = -1;
  private sync = { frames: 0, sumLag: 0, maxLag: 0, late: 0 };
  onTime?: (micros: number, playing: boolean) => void;
  onError?: (message: string) => void;
  /** Called right after a frame is drawn on the canvas (the one moment its picture can be copied). */
  onPresent?: (canvas: HTMLCanvasElement) => void;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new ShortRenderer(canvas);
    let ctx: AudioContext | null;
    try {
      ctx = new AudioContext({ latencyHint: 'playback' });
    } catch {
      ctx = null; // no audio device: the picture still plays on the system clock
    }
    this.ctx = ctx;
    this.master = ctx ? ctx.createGain() : null;
    if (ctx && this.master) {
      this.master.connect(ctx.destination);
      const scheduler = new AudioScheduler(ctx, this.master, async (url) => (await this.pool.get(url)).audio);
      this.scheduler = scheduler;
      // A file the pool closes must not stay behind in the scheduler as a decoder that can no longer read.
      this.pool.onClosed = (url) => scheduler.forget(url);
      this.scheduler.onError = (clip, err) => this.onError?.(`Audio for a clip couldn't play: ${errorText(err)} (${clip.id})`);
    } else {
      this.scheduler = null;
    }
    this.planner.onLevelsChanged = () => {
      if (this.playingState) this.startAudio(this.now(), 0.03);
    };
    this.raf = requestAnimationFrame(this.tick);
  }

  /** Plays the whole short instead of the part between the anchors (the phone window's choice). */
  setWholeShort(whole: boolean): void {
    this.wholeShort = whole;
  }

  /** Draws the current frame again on the next tick (the phone panel opened and wants a picture). */
  requestPresent(): void {
    this.needsDraw = true;
  }

  /** Redraws on the next frame (e.g. fonts finished loading). */
  invalidate(): void {
    this.renderer.invalidateText();
    this.needsDraw = true;
  }

  /** Call whenever the document (or the media behind it) changes. */
  setShort(short: Short | null, resolve: MediaResolver): void {
    const changed = short !== this.short || resolve !== this.resolve;
    this.short = short;
    this.resolve = resolve;
    if (!changed) return;
    this.needsDraw = true;
    if (this.playingState) {
      // Re-plan audio from the current position (an edit during playback).
      const now = this.now();
      this.startAudio(now, 0.03);
    }
  }

  /** Output size in canvas pixels (the short's frame scaled to the panel and playback quality). */
  setOutputSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.renderer.compositor.resize(w, h);
    this.needsDraw = true;
  }

  set volume(value: number) {
    if (this.master) this.master.gain.value = value;
  }

  get playing(): boolean {
    return this.playingState;
  }

  get duration(): number {
    return this.short ? shortDuration(this.short) : 0;
  }

  /** Where playback starts and stops, seconds: the part between the anchors (the whole short without them). */
  private bounds(): { start: number; end: number } {
    if (!this.short) return { start: 0, end: 0 };
    if (this.wholeShort) return { start: 0, end: shortDuration(this.short) / 1e6 };
    const r = shortRange(this.short);
    return { start: r.start / 1e6, end: r.end / 1e6 };
  }

  /** Current position, microseconds. */
  get time(): number {
    return Math.round(this.now() * 1e6);
  }

  play(): void {
    if (this.playingState || !this.short) return;
    const { start, end } = this.bounds();
    if (end <= 0) return;
    if (this.positionSec >= end - 0.01 || this.positionSec < start - 0.001) this.positionSec = start;
    this.playingState = true;
    void this.ctx?.resume();
    this.startAudio(this.positionSec, START_DELAY_SEC);
    this.emit(true);
  }

  pause(): void {
    if (!this.playingState) return;
    this.positionSec = this.now();
    this.playingState = false;
    this.scheduler?.stop();
    this.needsDraw = true;
    this.emit(true);
  }

  toggle(): void {
    if (this.playingState) this.pause();
    else this.play();
  }

  seek(micros: number): void {
    const t = Math.min(Math.max(0, micros), this.duration) / 1e6;
    this.positionSec = t;
    if (this.playingState) this.startAudio(t, 0.03);
    this.needsDraw = true;
    this.emit(true);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.scheduler?.dispose();
    for (const slot of this.slots.values()) slot.stream?.dispose();
    this.slots.clear();
    this.pool.dispose();
    this.renderer.dispose();
    void this.ctx?.close();
  }

  // ------------------------------------------------------------------ clock

  private startAudio(fromSec: number, delay: number): void {
    this.positionSec = fromSec;
    if (this.ctx && this.scheduler) {
      this.anchor = { ctx: this.ctx.currentTime + delay, timeline: fromSec };
      this.scheduler.start(this.anchor);
      this.scheduleAudio();
    } else {
      this.perfAnchor = performance.now() / 1000 + delay;
    }
  }

  /** Timeline seconds now. */
  private now(): number {
    if (!this.playingState) return this.positionSec;
    let elapsed: number;
    if (this.ctx) {
      elapsed = this.outputTime() - this.anchor.ctx;
    } else {
      elapsed = performance.now() / 1000 - this.perfAnchor;
    }
    return this.positionSec + Math.max(0, elapsed);
  }

  /** Context time of the sound leaving the speakers now, interpolated for smooth frame pacing. */
  private outputTime(): number {
    const ctx = this.ctx!;
    const ts = ctx.getOutputTimestamp?.();
    if (ts?.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0 && ctx.state === 'running') {
      return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    }
    return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
  }

  private scheduleAudio(): void {
    if (!this.scheduler || !this.short || !this.playingState) return;
    const now = this.now();
    const horizon = now + AUDIO_LOOKAHEAD_SEC;
    const clips = this.planner.clips(this.short, this.resolve, Math.floor(now * 1e6), Math.ceil(horizon * 1e6));
    this.scheduler.update(clips, horizon);
    this.lastAudioTick = performance.now();
  }

  // ------------------------------------------------------------------ video

  private readonly tick = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    this.tickNo++;
    const short = this.short;
    if (!short) return;

    let t = this.now();
    const end = this.bounds().end;
    if (this.playingState && t >= end) {
      this.positionSec = end;
      this.playingState = false;
      this.scheduler?.stop();
      t = end;
      this.emit(true);
    }
    if (this.playingState && performance.now() - this.lastAudioTick > AUDIO_TICK_MS) this.scheduleAudio();

    const micros = Math.round(t * 1e6);
    const fps = short.canvas.fps;
    const visuals = visualsAt(short, micros, {
      mediaDuration: (id) => this.resolve(id)?.durationMicros ?? Infinity,
      frame: Math.round((1e6 * fps.den) / fps.num),
    });
    const frames = new Map<string, FrameSource>();
    let measured = false;
    for (const v of visuals) {
      for (const l of [v.layer, v.next]) {
        if (!l || l.item.type !== 'video') continue;
        const slot = this.slotFor(l.item);
        const frame = slot ? this.frameFor(slot, l.sourceTime / 1e6) : null;
        if (frame) frames.set(l.item.id, frame);
        if (this.playingState && !measured && frame && 'timestamp' in frame) {
          measured = true;
          this.measureSync(l.sourceTime / 1e6, frame.timestamp, frame.duration);
        }
      }
    }
    if (this.playingState) this.preroll(short, micros);
    this.releaseUnused();

    const animated = visuals.some(isAnimated) && micros !== this.lastDrawnMicros;
    if (this.needsDraw || animated || this.changed(visuals, frames)) {
      this.renderer.render(short, visuals, (id) => frames.get(id) ?? null);
      this.lastVisuals = visuals;
      this.lastFrames = frames;
      this.lastDrawnMicros = micros;
      this.needsDraw = false;
      this.onPresent?.(this.canvas);
    }
    if (this.playingState) this.emit(false);
  };

  /**
   * Preview A/V sync while playing: how far the frame on screen trails the audio clock. A frame
   * covers [timestamp, timestamp + duration), so a lag within one frame duration is exact.
   */
  syncStats(): { frames: number; meanLagMs: number; maxLagMs: number; lateFrames: number } {
    const { frames, sumLag, maxLag, late } = this.sync;
    return { frames, meanLagMs: frames ? (sumLag / frames) * 1000 : 0, maxLagMs: maxLag * 1000, lateFrames: late };
  }

  resetSyncStats(): void {
    this.sync = { frames: 0, sumLag: 0, maxLag: 0, late: 0 };
  }

  private measureSync(expectedSec: number, frameSec: number, frameDurationSec: number): void {
    const lag = expectedSec - frameSec;
    this.sync.frames++;
    this.sync.sumLag += lag;
    this.sync.maxLag = Math.max(this.sync.maxLag, lag);
    if (lag > frameDurationSec + 0.002) this.sync.late++;
  }

  private changed(visuals: TrackVisual[], frames: Map<string, FrameSource>): boolean {
    if (visuals.length !== this.lastVisuals.length) return true;
    const sameItems = visuals.every(
      (v, i) => v.layer.item === this.lastVisuals[i]!.layer.item && v.next?.item === this.lastVisuals[i]!.next?.item,
    );
    if (!sameItems) return true;
    for (const [id, f] of frames) if (this.lastFrames.get(id) !== f) return true;
    return false;
  }

  private slotFor(item: VideoItem): VideoSlot | null {
    const media = this.resolve(item.mediaId);
    const url = media?.videoUrl;
    if (!media || !url) return null;
    let slot = this.slots.get(item.id);
    if (slot && slot.url !== url) {
      // The media behind this item changed (e.g. the seek-friendly copy finished).
      slot.stream?.dispose();
      this.slots.delete(item.id);
      slot = undefined;
    }
    if (!slot) {
      const created: VideoSlot = { url, stream: null, image: null, failed: false, usedAt: this.tickNo };
      slot = created;
      this.slots.set(item.id, created);
      if (media.kind === 'image') {
        this.pool
          .image(url)
          .then((bmp) => {
            created.image = bmp;
            this.needsDraw = true;
          })
          .catch((err) => this.fail(created, err));
      } else {
        this.pool
          .get(url)
          .then((m) => {
            if (this.slots.get(item.id) !== created) return;
            if (!m.video || !m.canDecodeVideo) {
              this.fail(created, new Error(m.video ? `${m.videoCodec ?? 'This'} video can't be decoded on this PC` : 'No video track'));
              return;
            }
            created.stream = new FrameStream(m.video);
            this.needsDraw = true;
          })
          .catch((err) => this.fail(created, err));
      }
    }
    slot.usedAt = this.tickNo;
    return slot;
  }

  private frameFor(slot: VideoSlot, sourceSec: number): FrameSource | null {
    if (slot.image) return slot.image;
    const s = slot.stream;
    if (!s) return null;
    const ahead = this.playingState ? 1.0 : 0.25;
    if (!s.started || sourceSec < s.positionSec - 0.001 || sourceSec > s.bufferedEndSec + ahead) s.seek(sourceSec);
    return s.frameAt(sourceSec);
  }

  /** Starts decoding clips that appear shortly, so the cut (or transition) shows the right frame immediately. */
  private preroll(short: Short, micros: number): void {
    const until = micros + VIDEO_PREROLL_SEC * 1e6;
    for (const track of short.tracks) {
      if (track.kind !== 'video' || track.hidden) continue;
      for (const item of track.items) {
        if (item.type !== 'video') continue;
        // An incoming transition shows the clip before its start.
        const t = track.transitions.find((tr) => tr.toId === item.id);
        const appears = t ? Math.min(item.start, transitionWindow(t, item.start).start) : item.start;
        if (appears <= micros || appears > until) continue;
        const slot = this.slotFor(item);
        const source = item.freeze ? item.sourceIn : Math.max(0, item.sourceIn + (appears - item.start) * item.speed);
        if (slot?.stream && !slot.stream.started) slot.stream.seek(source / 1e6);
      }
    }
  }

  private releaseUnused(): void {
    for (const [id, slot] of this.slots) {
      if (slot.usedAt === this.tickNo) continue;
      slot.stream?.dispose();
      this.slots.delete(id);
    }
    if (this.tickNo % 300 === 0) this.prunePool();
  }

  private prunePool(): void {
    const keep = new Set<string>();
    if (this.short) {
      for (const track of this.short.tracks) {
        for (const item of track.items) {
          if (item.type === 'text') continue;
          const m = this.resolve(item.mediaId);
          if (m?.videoUrl) keep.add(m.videoUrl);
          if (m?.audioUrl) keep.add(m.audioUrl);
        }
      }
    }
    this.pool.prune(keep);
  }

  private fail(slot: VideoSlot, err: unknown): void {
    if (slot.failed) return;
    slot.failed = true;
    this.onError?.(errorText(err));
  }

  private emit(force: boolean): void {
    const micros = this.time;
    if (!force && micros === this.lastEmitted) return;
    this.lastEmitted = micros;
    this.onTime?.(micros, this.playingState);
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
