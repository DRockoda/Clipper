import { AudioBufferSink, type InputAudioTrack, type WrappedAudioBuffer } from 'mediabunny';
import { buildAudioFx, buildEchoSend, FX_TAIL_SEC, type AudioFx, type FxChain } from './audio-fx';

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
  /** Linear gain (ignored when `gainCurve` is set). */
  gain: number;
  /** Playback speed: source seconds per timeline second (default 1). Pitch follows speed. */
  rate?: number;
  /** Stereo position, -1 left … 1 right (ignored when `panCurve` is set). */
  pan?: number;
  /** Gain over time (volume keyframes, fades, cross-fades, ducking), sampled from `start`. */
  gainCurve?: AutomationCurve;
  panCurve?: AutomationCurve;
  /** Sound effects and the sound filter, in order. */
  fx?: readonly AudioFx[];
  /** A low-pass filter's frequency over time (the muffle sweep). */
  sweepCurve?: AutomationCurve;
  /** How much is fed into an echo over time ("echo out"); the echo rings on after the clip has faded. */
  echoCurve?: AutomationCurve;
  /** Changes whenever the curves change, so the clip is rescheduled. */
  key?: string;
}

/** Values every `step` seconds from timeline time `start`. */
export interface AutomationCurve {
  start: number;
  step: number;
  values: Float32Array;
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

/**
 * Where a decoded buffer lands, trimmed to its clip and to `notBefore` (the playhead when playback
 * started). `offset` and `duration` are in buffer (source) seconds, as AudioBufferSourceNode wants.
 */
export function placeBuffer(
  clip: Pick<AudioClip, 'start' | 'end' | 'sourceIn' | 'rate'>,
  buffer: Pick<WrappedAudioBuffer, 'timestamp' | 'duration'>,
  anchor: ClockAnchor,
  notBefore: number,
): BufferPlacement | null {
  const rate = clip.rate ?? 1;
  const bufStart = clip.start + (buffer.timestamp - clip.sourceIn) / rate;
  const from = Math.max(bufStart, clip.start, notBefore);
  const to = Math.min(bufStart + buffer.duration / rate, clip.end);
  if (to - from <= 1e-6) return null;
  return { when: anchor.ctx + (from - anchor.timeline), offset: (from - bufStart) * rate, duration: (to - from) * rate };
}

/**
 * Joins consecutive decoded buffers (same rate and channel count) into one, each at its own
 * timestamp, so an offline mix needs one source node per few seconds instead of one per packet.
 */
export function joinBuffers(ctx: BaseAudioContext, parts: readonly WrappedAudioBuffer[]): WrappedAudioBuffer {
  if (parts.length === 1) return parts[0]!;
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  const rate = first.buffer.sampleRate;
  const channels = first.buffer.numberOfChannels;
  const length = Math.round((last.timestamp - first.timestamp) * rate) + last.buffer.length;
  const out = ctx.createBuffer(channels, length, rate);
  for (const part of parts) {
    const at = Math.round((part.timestamp - first.timestamp) * rate);
    const n = Math.min(part.buffer.length, length - at);
    if (at < 0 || n <= 0) continue;
    for (let c = 0; c < channels; c++) out.copyToChannel(part.buffer.getChannelData(c).subarray(0, n), c, at);
  }
  return { buffer: out, timestamp: first.timestamp, duration: length / rate };
}

/** dB → linear gain. -60 dB and below is silence. */
export function dbToGain(db: number): number {
  return db <= -60 ? 0 : Math.pow(10, db / 20);
}

interface ClipStream {
  clip: AudioClip;
  /** First node of the clip's chain (edge fades → curve gain → sweep → effects → panner → destination). */
  gain: GainNode;
  chain: AudioNode[];
  fx: FxChain | null;
  /** Seconds the stream's sound may ring on after the clip has ended. */
  tail: number;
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
  /** Clips that were restarted once after their file was closed under them (so it can't loop). */
  private readonly reopened = new Set<string>();
  onError?: (clip: AudioClip, error: unknown) => void;

  /**
   * `coalesceSec`: join decoded packets into buffers about this long before scheduling (offline
   * export). Every source node costs time in every render block, so thousands of 20 ms nodes made
   * long mixes slow down with the square of their length.
   */
  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly destination: AudioNode,
    private readonly openTrack: AudioTrackOpener,
    private readonly options: { coalesceSec?: number } = {},
  ) {}

  /** Starts a new schedule: timeline time `anchor.timeline` plays at context time `anchor.ctx`. */
  start(anchor: ClockAnchor): void {
    this.stop();
    this.reopened.clear();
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
      if (s.done && s.nodes.size === 0 && s.clip.end + s.tail < playhead) {
        if (s.tail) this.dropStream(s);
        this.streams.delete(id);
      }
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

  /** The file at `url` was closed: a decoder made from it is no good any more, so the next clip using it opens it afresh. */
  forget(url: string): void {
    this.sinks.delete(url);
  }

  private createStream(clip: AudioClip): ClipStream {
    const gain = this.ctx.createGain();
    const chain: AudioNode[] = [gain];
    const from = Math.max(clip.start, this.notBefore);
    // Fade in at the clip start (or where playback starts inside it) and out at its end.
    const startCtx = this.toCtx(from);
    const endCtx = this.toCtx(clip.end);
    const fade = Math.min(EDGE_FADE_SEC, (endCtx - startCtx) / 2);
    const level = clip.gainCurve ? 1 : clip.gain;
    gain.gain.setValueAtTime(0, Math.max(0, startCtx));
    gain.gain.linearRampToValueAtTime(level, Math.max(0, startCtx + fade));
    gain.gain.setValueAtTime(level, Math.max(0, endCtx - fade));
    gain.gain.linearRampToValueAtTime(0, Math.max(0, endCtx));
    if (clip.gainCurve) {
      const env = this.ctx.createGain();
      this.applyCurve(env.gain, clip.gainCurve, from, clip.end);
      chain.push(env);
    }
    if (clip.sweepCurve) {
      const low = this.ctx.createBiquadFilter();
      low.type = 'lowpass';
      this.applyCurve(low.frequency, clip.sweepCurve, from, clip.end);
      chain.push(low);
    }
    const fx = clip.fx?.length ? buildAudioFx(this.ctx, clip.fx) : null;
    // The effects sit between what has been set up so far and the panner.
    const beforeFx = chain.length;
    let panner: StereoPannerNode | null = null;
    if (clip.panCurve || (clip.pan ?? 0) !== 0) {
      panner = this.ctx.createStereoPanner();
      if (clip.panCurve) this.applyCurve(panner.pan, clip.panCurve, from, clip.end);
      else panner.pan.value = clip.pan ?? 0;
    }
    const end: AudioNode = panner ?? this.destination;
    if (panner) panner.connect(this.destination);
    for (let i = 0; i < beforeFx - 1; i++) chain[i]!.connect(chain[i + 1]!);
    const last = chain[beforeFx - 1]!;
    if (fx) {
      last.connect(fx.input);
      fx.output.connect(end);
    } else last.connect(end);
    if (panner) chain.push(panner);
    if (clip.echoCurve) {
      // Taken before the fade, so the echo keeps what the dry sound gives up.
      const echo = buildEchoSend(this.ctx, end);
      this.applyCurve(echo.send.gain, clip.echoCurve, from, clip.end);
      gain.connect(echo.send);
      chain.push(...echo.nodes);
    }
    const tail = fx || clip.echoCurve ? FX_TAIL_SEC : 0;
    return { clip, gain, chain, fx, tail, iterator: null, scheduledUntil: from, nodes: new Set(), pumping: null, done: false };
  }

  /** Schedules the part of `curve` from timeline time `from` to `to` on a parameter. */
  private applyCurve(param: AudioParam, curve: AutomationCurve, from: number, to: number): void {
    const n = curve.values.length;
    const i0 = Math.min(n - 1, Math.max(0, Math.floor((from - curve.start) / curve.step)));
    const i1 = Math.min(n - 1, Math.max(i0 + 1, Math.ceil((to - curve.start) / curve.step)));
    param.setValueAtTime(curve.values[i0]!, Math.max(0, this.toCtx(curve.start + i0 * curve.step)));
    if (i1 <= i0 || n < 2) return;
    const slice = curve.values.slice(i0, i1 + 1);
    const at = this.toCtx(curve.start + i0 * curve.step);
    const duration = (i1 - i0) * curve.step;
    if (at < 0) {
      // Starts before the context began: hold the first value instead.
      param.setValueAtTime(slice[slice.length - 1]!, Math.max(0, at + duration));
      return;
    }
    param.setValueCurveAtTime(slice, at + 1e-6, duration);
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
        const rate = clip.rate ?? 1;
        const sourceFrom = clip.sourceIn + Math.max(0, this.notBefore - clip.start) * rate;
        const sourceTo = clip.sourceIn + (clip.end - clip.start) * rate;
        stream.iterator = sink.buffers(sourceFrom, sourceTo);
      }
      const coalesce = this.options.coalesceSec ?? 0;
      const held: WrappedAudioBuffer[] = [];
      const flush = (): void => {
        if (held.length) this.scheduleBuffer(stream, joinBuffers(this.ctx, held));
        held.length = 0;
      };
      try {
        while (gen === this.generation && !stream.done && stream.scheduledUntil < horizon) {
          const result = await stream.iterator.next();
          if (gen !== this.generation) return;
          if (result.done) {
            stream.done = true;
            break;
          }
          const value = result.value;
          const rate = clip.rate ?? 1;
          stream.scheduledUntil = Math.max(stream.scheduledUntil, clip.start + (value.timestamp - clip.sourceIn + value.duration) / rate);
          if (!coalesce) {
            this.scheduleBuffer(stream, value);
            continue;
          }
          const head = held[0];
          if (
            head &&
            (head.buffer.sampleRate !== value.buffer.sampleRate || head.buffer.numberOfChannels !== value.buffer.numberOfChannels)
          )
            flush();
          held.push(value);
          if (value.timestamp + value.duration - held[0]!.timestamp >= coalesce) flush();
        }
      } finally {
        if (gen === this.generation) flush();
      }
    } catch (err) {
      if (gen !== this.generation) return;
      // The file was closed while this clip was reading it: open it again once and carry on, instead of staying silent.
      if (/disposed/i.test(String(err)) && !this.reopened.has(clip.id)) {
        this.reopened.add(clip.id);
        this.sinks.delete(clip.url);
        this.dropStream(stream);
        this.streams.delete(clip.id);
        return;
      }
      stream.done = true;
      this.onError?.(clip, err);
    }
  }

  private scheduleBuffer(stream: ClipStream, value: WrappedAudioBuffer): void {
    const placement = placeBuffer(stream.clip, value, this.anchor, this.notBefore);
    if (!placement) return;
    const rate = stream.clip.rate ?? 1;
    const node = this.ctx.createBufferSource();
    node.buffer = value.buffer;
    if (rate !== 1) node.playbackRate.value = rate;
    node.connect(stream.gain);
    // A buffer that should already be playing starts now, skipping what was missed.
    const late = Math.max(0, this.ctx.currentTime - placement.when);
    if (late * rate >= placement.duration) {
      node.disconnect();
      return;
    }
    node.start(placement.when + late, placement.offset + late * rate, placement.duration - late * rate);
    stream.nodes.add(node);
    node.onended = () => {
      stream.nodes.delete(node);
      node.disconnect();
    };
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
    for (const node of s.chain) node.disconnect();
    s.fx?.stop();
    s.done = true;
  }

  private toCtx(timelineTime: number): number {
    return this.anchor.ctx + (timelineTime - this.anchor.timeline);
  }
}

function sameClip(a: AudioClip, b: AudioClip): boolean {
  return (
    a.url === b.url &&
    a.start === b.start &&
    a.end === b.end &&
    a.sourceIn === b.sourceIn &&
    a.gain === b.gain &&
    (a.rate ?? 1) === (b.rate ?? 1) &&
    (a.pan ?? 0) === (b.pan ?? 0) &&
    a.key === b.key
  );
}
