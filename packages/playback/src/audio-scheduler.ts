import { AudioBufferSink, type InputAudioTrack, type WrappedAudioBuffer } from 'mediabunny';

/**
 * Plays timeline audio through Web Audio. The same code schedules the live preview (AudioContext)
 * and the export mix (OfflineAudioContext), so what you hear is what you export.
 *
 * All times are seconds. "Timeline time" maps to context time through an anchor:
 *   ctxTime = anchor.ctx + (timelineTime - anchor.timeline)
 */

export interface AudioClip {
  /** Timeline item id. */
  id: string;
  url: string;
  /** Timeline range [start, end). */
  start: number;
  end: number;
  /** Source time at `start`. */
  sourceIn: number;
  /** Linear gain. */
  gain: number;
}

export interface ClockAnchor {
  ctx: number;
  timeline: number;
}

export interface BufferPlacement {
  /** Context time to start the buffer source node. */
  when: number;
  /** Offset into the buffer, seconds. */
  offset: number;
  duration: number;
}

/** Short fades at clip edges stop cuts from clicking. */
export const EDGE_FADE_SEC = 0.003;

/** Where a decoded buffer lands, trimmed to its clip and to `notBefore` (the playhead when playback started). */
export function placeBuffer(
  clip: Pick<AudioClip, 'start' | 'end' | 'sourceIn'>,
  buffer: Pick<WrappedAudioBuffer, 'timestamp' | 'duration'>,
  anchor: ClockAnchor,
  notBefore: number,
): BufferPlacement | null {
  const bufStart = clip.start + (buffer.timestamp - clip.sourceIn);
  const from = Math.max(bufStart, clip.start, notBefore);
  const to = Math.min(bufStart + buffer.duration, clip.end);
  if (to - from <= 1e-6) return null;
  return { when: anchor.ctx + (from - anchor.timeline), offset: from - bufStart, duration: to - from };
}

/** dB → linear gain. -60 dB and below is silence. */
export function dbToGain(db: number): number {
  return db <= -60 ? 0 : Math.pow(10, db / 20);
}

interface ClipStream {
  clip: AudioClip;
  gain: GainNode;
  iterator: AsyncGenerator<WrappedAudioBuffer, void, unknown> | null;
  /** Timeline time scheduled so far. */
  scheduledUntil: number;
  nodes: Set<AudioBufferSourceNode>;
  pumping: Promise<void> | null;
  done: boolean;
}

export type AudioTrackOpener = (url: string) => Promise<InputAudioTrack | null>;

export class AudioScheduler {
  private streams = new Map<string, ClipStream>();
  private anchor: ClockAnchor = { ctx: 0, timeline: 0 };
  private notBefore = 0;
  private generation = 0;
  private readonly sinks = new Map<string, Promise<AudioBufferSink | null>>();
  onError?: (clip: AudioClip, error: unknown) => void;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly destination: AudioNode,
    private readonly openTrack: AudioTrackOpener,
  ) {}

  /** Starts a new schedule: timeline time `anchor.timeline` plays at context time `anchor.ctx`. */
  start(anchor: ClockAnchor): void {
    this.stop();
    this.anchor = anchor;
    this.notBefore = anchor.timeline;
  }

  /** Schedules `clips` up to timeline time `horizon`. Call regularly while playing. */
  update(clips: AudioClip[], horizon: number): void {
    const gen = this.generation;
    for (const clip of clips) {
      if (clip.end <= this.notBefore || clip.start >= horizon) continue;
      let stream = this.streams.get(clip.id);
      if (stream && !sameClip(stream.clip, clip)) {
        this.dropStream(stream);
        stream = undefined;
      }
      if (!stream) {
        stream = this.createStream(clip);
        this.streams.set(clip.id, stream);
      }
      if (!stream.pumping && !stream.done && stream.scheduledUntil < horizon) {
        const s = stream;
        s.pumping = this.pump(s, horizon, gen).finally(() => {
          s.pumping = null;
        });
      }
    }
    // Forget streams that finished and whose sound has played out.
    const playhead = this.anchor.timeline + (this.ctx.currentTime - this.anchor.ctx);
    for (const [id, s] of this.streams) {
      if (s.done && s.nodes.size === 0 && s.clip.end < playhead) this.streams.delete(id);
    }
  }

  /** Resolves once every clip in `clips` is scheduled up to `horizon` (offline export). */
  async scheduleAll(clips: AudioClip[], horizon: number): Promise<void> {
    for (;;) {
      this.update(clips, horizon);
      const pending = [...this.streams.values()].filter((s) => s.pumping);
      if (pending.length === 0) return;
      await Promise.all(pending.map((s) => s.pumping));
    }
  }

  /** Silences everything and cancels decoding. */
  stop(): void {
    this.generation++;
    for (const s of this.streams.values()) this.dropStream(s);
    this.streams.clear();
  }

  dispose(): void {
    this.stop();
    this.sinks.clear();
  }

  private createStream(clip: AudioClip): ClipStream {
    const gain = this.ctx.createGain();
    gain.connect(this.destination);
    const from = Math.max(clip.start, this.notBefore);
    // Fade in at the clip start (or where playback starts inside it) and out at its end.
    const startCtx = this.toCtx(from);
    const endCtx = this.toCtx(clip.end);
    const fade = Math.min(EDGE_FADE_SEC, (endCtx - startCtx) / 2);
    gain.gain.setValueAtTime(0, Math.max(0, startCtx));
    gain.gain.linearRampToValueAtTime(clip.gain, Math.max(0, startCtx + fade));
    gain.gain.setValueAtTime(clip.gain, Math.max(0, endCtx - fade));
    gain.gain.linearRampToValueAtTime(0, Math.max(0, endCtx));
    return { clip, gain, iterator: null, scheduledUntil: from, nodes: new Set(), pumping: null, done: false };
  }

  private async pump(stream: ClipStream, horizon: number, gen: number): Promise<void> {
    const { clip } = stream;
    try {
      if (!stream.iterator) {
        const sink = await this.sinkFor(clip.url);
        if (gen !== this.generation) return;
        if (!sink) {
          stream.done = true;
          return;
        }
        const sourceFrom = clip.sourceIn + Math.max(0, this.notBefore - clip.start);
        const sourceTo = clip.sourceIn + (clip.end - clip.start);
        stream.iterator = sink.buffers(sourceFrom, sourceTo);
      }
      while (gen === this.generation && !stream.done && stream.scheduledUntil < horizon) {
        const result = await stream.iterator.next();
        if (gen !== this.generation) return;
        if (result.done) {
          stream.done = true;
          return;
        }
        const placement = placeBuffer(clip, result.value, this.anchor, this.notBefore);
        const bufEnd = clip.start + (result.value.timestamp - clip.sourceIn) + result.value.duration;
        stream.scheduledUntil = Math.max(stream.scheduledUntil, bufEnd);
        if (!placement) continue;
        const node = this.ctx.createBufferSource();
        node.buffer = result.value.buffer;
        node.connect(stream.gain);
        // A buffer that should already be playing starts now, skipping what was missed.
        const late = Math.max(0, this.ctx.currentTime - placement.when);
        if (late >= placement.duration) continue;
        node.start(placement.when + late, placement.offset + late, placement.duration - late);
        stream.nodes.add(node);
        node.onended = () => {
          stream.nodes.delete(node);
          node.disconnect();
        };
      }
    } catch (err) {
      if (gen !== this.generation) return;
      stream.done = true;
      this.onError?.(clip, err);
    }
  }

  private sinkFor(url: string): Promise<AudioBufferSink | null> {
    let sink = this.sinks.get(url);
    if (!sink) {
      sink = this.openTrack(url)
        .then((track) => (track ? new AudioBufferSink(track) : null))
        .catch(() => null);
      this.sinks.set(url, sink);
    }
    return sink;
  }

  private dropStream(s: ClipStream): void {
    void s.iterator?.return();
    for (const node of s.nodes) {
      try {
        node.stop();
      } catch {
        // Already stopped.
      }
      node.disconnect();
    }
    s.nodes.clear();
    s.gain.disconnect();
    s.done = true;
  }

  private toCtx(timelineTime: number): number {
    return this.anchor.ctx + (timelineTime - this.anchor.timeline);
  }
}

function sameClip(a: AudioClip, b: AudioClip): boolean {
  return a.url === b.url && a.start === b.start && a.end === b.end && a.sourceIn === b.sourceIn && a.gain === b.gain;
}
