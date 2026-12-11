/**
 * Sound effects and filters, built from Web Audio's own nodes so they sound the same in the live preview (AudioContext) and
 * in the export (OfflineAudioContext). Types and settings come from the effect registry in core.
 */

export interface AudioFx {
  type: string;
  params: Readonly<Record<string, unknown>>;
}

export interface FxChain {
  input: AudioNode;
  output: AudioNode;
  /** Disconnects everything and stops the oscillators. */
  stop: () => void;
}

/** How long echoes and reverb may ring on after their clip has ended, seconds. */
export const FX_TAIL_SEC = 5;

type Stage = [AudioNode, AudioNode];

/** Makes nodes and remembers them, so the whole chain can be taken down. */
class Rig {
  private readonly nodes: AudioNode[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];

  constructor(readonly ctx: BaseAudioContext) {}

  keep<T extends AudioNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }

  run<T extends AudioScheduledSourceNode>(source: T, when = this.ctx.currentTime): T {
    this.sources.push(source);
    source.start(when);
    return this.keep(source);
  }

  gain(value: number): GainNode {
    const g = this.keep(this.ctx.createGain());
    g.gain.value = value;
    return g;
  }

  filter(type: BiquadFilterType, frequency: number, { q, db }: { q?: number; db?: number } = {}): BiquadFilterNode {
    const f = this.keep(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = frequency;
    if (q !== undefined) f.Q.value = q;
    if (db !== undefined) f.gain.value = db;
    return f;
  }

  delay(seconds: number, max = 1): DelayNode {
    const d = this.keep(this.ctx.createDelay(max));
    d.delayTime.value = seconds;
    return d;
  }

  /** An oscillator moving `param` by ±`amount`, `hz` times a second. */
  wobble(param: AudioParam, hz: number, amount: number): void {
    const osc = this.ctx.createOscillator();
    osc.frequency.value = hz;
    const depth = this.gain(amount);
    this.run(osc).connect(depth);
    depth.connect(param);
  }

  shaper(curve: (x: number) => number): WaveShaperNode {
    const s = this.keep(this.ctx.createWaveShaper());
    const table = new Float32Array(2049);
    for (let i = 0; i < table.length; i++) table[i] = curve((i / (table.length - 1)) * 2 - 1);
    s.curve = table;
    return s;
  }

  compressor(threshold: number, ratio: number): DynamicsCompressorNode {
    const c = this.keep(this.ctx.createDynamicsCompressor());
    c.threshold.value = threshold;
    c.ratio.value = ratio;
    c.attack.value = 0.003;
    c.release.value = 0.12;
    return c;
  }

  series(...nodes: AudioNode[]): Stage {
    for (let i = 0; i < nodes.length - 1; i++) nodes[i]!.connect(nodes[i + 1]!);
    return [nodes[0]!, nodes[nodes.length - 1]!];
  }

  /** `amount` of the processed sound, the rest left as it was. */
  blend(amount: number, wet: Stage): Stage {
    const input = this.gain(1);
    const output = this.gain(1);
    const dry = this.gain(1 - amount);
    const level = this.gain(amount);
    input.connect(dry);
    dry.connect(output);
    input.connect(wet[0]);
    wet[1].connect(level);
    level.connect(output);
    return [input, output];
  }

  stop(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    for (const n of this.nodes) n.disconnect();
  }
}

const drive =
  (k: number) =>
  (x: number): number =>
    Math.tanh(k * x) / Math.tanh(k);

const impulses = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>();

/** A room's answer to a click: noise dying away over `seconds`. The same noise every time, so exports repeat exactly. */
function room(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  let made = impulses.get(ctx);
  if (!made) impulses.set(ctx, (made = new Map()));
  const key = Math.round(seconds * 20) / 20;
  let buffer = made.get(key);
  if (!buffer) {
    const length = Math.max(1, Math.round(key * ctx.sampleRate));
    buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    let seed = 0x2f6e2b1;
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        data[i] = (seed / 0x80000000) * Math.pow(1 - i / length, 3);
      }
    }
    made.set(key, buffer);
  }
  return buffer;
}

/**
 * Changes pitch without changing speed: two delay lines whose delay slides steadily, taking turns so that each jumps back
 * while it is silent.
 */
function pitchShift(rig: Rig, ratio: number): Stage {
  const { ctx } = rig;
  const cycle = 0.1;
  const half = cycle / 2;
  const length = Math.round(cycle * ctx.sampleRate);
  const slide = ctx.createBuffer(1, length, ctx.sampleRate);
  const turn = ctx.createBuffer(1, length, ctx.sampleRate);
  const s = slide.getChannelData(0);
  const t = turn.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const x = i / length;
    // A delay that shrinks raises the pitch, one that grows lowers it.
    s[i] = ratio > 1 ? 1 - x : x;
    t[i] = Math.sqrt(1 - Math.abs(2 * x - 1));
  }
  const depth = Math.abs(ratio - 1) * cycle;
  const input = rig.gain(1);
  const output = rig.gain(1);
  const begin = ctx.currentTime;
  for (const offset of [0, half]) {
    const line = rig.delay(0);
    const amount = rig.gain(depth);
    const voice = rig.gain(0);
    for (const [buffer, target] of [
      [slide, amount],
      [turn, voice.gain],
    ] as const) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      rig.run(source, begin + offset).connect(target as AudioNode);
    }
    amount.connect(line.delayTime);
    input.connect(line);
    line.connect(voice);
    voice.connect(output);
  }
  return [input, output];
}

function tone(rig: Rig, preset: string): Stage {
  switch (preset) {
    case 'bass':
      return rig.series(rig.filter('lowshelf', 160, { db: 11 }), rig.gain(0.8));
    case 'treble':
      return rig.series(rig.filter('highshelf', 3500, { db: 9 }), rig.gain(0.9));
    case 'warm':
      return rig.series(rig.filter('lowshelf', 260, { db: 5 }), rig.filter('highshelf', 3800, { db: -7 }));
    case 'punch':
      return rig.series(rig.compressor(-30, 7), rig.gain(1));
    case 'muffled':
      return rig.series(rig.filter('lowpass', 750), rig.filter('lowpass', 900));
    case 'telephone':
      return rig.series(
        rig.filter('highpass', 450),
        rig.filter('highpass', 450),
        rig.filter('lowpass', 3000),
        rig.filter('lowpass', 3000),
        rig.shaper(drive(2)),
        rig.gain(0.5),
      );
    case 'radio':
      return rig.series(
        rig.filter('highpass', 250),
        rig.filter('lowpass', 4200),
        rig.filter('peaking', 1300, { q: 1, db: 7 }),
        rig.shaper(drive(4)),
        rig.gain(0.35),
      );
    case 'lofi':
      return rig.series(
        rig.filter('lowpass', 3200),
        rig.shaper((x) => Math.round(x * 18) / 18),
        rig.filter('lowshelf', 220, { db: 4 }),
      );
    default:
      // Voice clarity: less rumble and mud, more of the consonants, a steadier level.
      return rig.series(
        rig.filter('highpass', 90),
        rig.filter('peaking', 320, { q: 1, db: -3 }),
        rig.filter('peaking', 3000, { q: 0.9, db: 5 }),
        rig.compressor(-22, 3),
        rig.gain(1.2),
      );
  }
}

/** Keeps the sound under `ceiling`: untouched up to most of the way there, rounded off above it. */
function limit(rig: Rig, boost: number, ceiling: number): Stage {
  // A shaper only sees -1…1, so the sound goes in at a quarter and the curve counts in fours.
  const knee = ceiling * 0.8;
  const room = ceiling - knee;
  const curve = (x: number): number => {
    const y = Math.abs(x * 4);
    return Math.sign(x) * (y <= knee ? y : knee + room * Math.tanh((y - knee) / room));
  };
  return rig.series(rig.gain(boost / 4), rig.shaper(curve));
}

/** Mixes each side with the other: 0 is mono, 1 as recorded, 2 wider. */
function width(rig: Rig, amount: number): Stage {
  const input = rig.gain(1);
  // A mono sound counts as two equal sides.
  input.channelCount = 2;
  input.channelCountMode = 'explicit';
  const split = rig.keep(rig.ctx.createChannelSplitter(2));
  const merge = rig.keep(rig.ctx.createChannelMerger(2));
  input.connect(split);
  for (const from of [0, 1])
    for (const to of [0, 1]) {
      const share = rig.gain(from === to ? (1 + amount) / 2 : (1 - amount) / 2);
      split.connect(share, from);
      share.connect(merge, 0, to);
    }
  return [input, merge];
}

const gainOf = (db: number): number => Math.pow(10, db / 20);

function stage(rig: Rig, fx: AudioFx): Stage | null {
  const num = (key: string, fallback: number): number => (typeof fx.params[key] === 'number' ? (fx.params[key] as number) : fallback);
  switch (fx.type) {
    case 'equaliser':
      return rig.series(
        rig.filter('lowshelf', 120, { db: num('low', 0) }),
        rig.filter('peaking', 400, { q: 1, db: num('lowMid', 0) }),
        rig.filter('peaking', 2500, { q: 1, db: num('highMid', 0) }),
        rig.filter('highshelf', 8000, { db: num('high', 0) }),
      );
    case 'compressor':
      return rig.series(rig.compressor(num('threshold', -22), num('ratio', 3)), rig.gain(gainOf(num('output', 0))));
    case 'limiter':
      return limit(rig, gainOf(num('boost', 4)), gainOf(num('ceiling', -1)));
    case 'stereo-width':
      return width(rig, num('width', 1.4));
    case 'chipmunk':
      return pitchShift(rig, num('pitch', 1.55));
    case 'deep-voice':
      return pitchShift(rig, num('pitch', 0.72));
    case 'robot': {
      const ring = rig.gain(0);
      rig.wobble(ring.gain, num('tone', 55), 1.4);
      const comb = rig.delay(0.008);
      const back = rig.gain(0.55);
      ring.connect(comb);
      comb.connect(back);
      back.connect(comb);
      const sum = rig.gain(0.8);
      ring.connect(sum);
      comb.connect(sum);
      return rig.blend(num('mix', 0.85), [ring, sum]);
    }
    case 'megaphone':
      return rig.blend(
        num('mix', 1),
        rig.series(
          rig.filter('highpass', 550),
          rig.filter('lowpass', 3600),
          rig.filter('peaking', 1700, { q: 1.4, db: 9 }),
          rig.shaper(drive(7)),
          // Distortion raises quiet sound a lot, so it is turned down to match.
          rig.gain(0.29),
        ),
      );
    case 'echo': {
      const input = rig.gain(1);
      const output = rig.gain(1);
      const line = rig.delay(num('delay', 0.26), 2);
      const back = rig.gain(Math.min(0.75, num('feedback', 0.4)));
      const level = rig.gain(num('mix', 0.45) * 1.6);
      input.connect(output);
      input.connect(line);
      line.connect(back);
      back.connect(line);
      line.connect(level);
      level.connect(output);
      return [input, output];
    }
    case 'reverb': {
      const mix = num('mix', 0.4);
      const input = rig.gain(1);
      const output = rig.gain(1);
      const dry = rig.gain(1 - mix * 0.5);
      const hall = rig.keep(rig.ctx.createConvolver());
      hall.buffer = room(rig.ctx, num('size', 1.8));
      const wet = rig.gain(mix * 1.8);
      input.connect(dry);
      dry.connect(output);
      input.connect(hall);
      hall.connect(wet);
      wet.connect(output);
      return [input, output];
    }
    case 'underwater': {
      const depth = num('depth', 0.7);
      const low = rig.filter('lowpass', 1500 - 1100 * depth, { q: 6 });
      rig.wobble(low.frequency, 1.4, 180 * depth);
      return rig.series(low, rig.gain(1 - 0.4 * depth));
    }
    case 'eight-d': {
      const pan = rig.keep(rig.ctx.createStereoPanner());
      rig.wobble(pan.pan, num('speed', 0.18), 0.95);
      return [pan, pan];
    }
    case 'chorus': {
      const input = rig.gain(1);
      const output = rig.gain(1);
      const mix = num('mix', 0.5);
      input.connect(output);
      for (const [base, rate] of [
        [0.019, 0.9],
        [0.028, 1.35],
      ] as const) {
        const line = rig.delay(base);
        rig.wobble(line.delayTime, rate, 0.005);
        const level = rig.gain(mix * 0.9);
        input.connect(line);
        line.connect(level);
        level.connect(output);
      }
      return [input, output];
    }
    case 'tremolo': {
      const depth = num('depth', 0.7);
      const g = rig.gain(1 - depth / 2);
      rig.wobble(g.gain, num('rate', 6), depth / 2);
      return [g, g];
    }
    case 'vibrato': {
      const line = rig.delay(0.008);
      rig.wobble(line.delayTime, num('rate', 5.5), 0.005 * num('depth', 0.6));
      return [line, line];
    }
    case 'audio-filter':
      return rig.blend(num('intensity', 1), tone(rig, String(fx.params['preset'] ?? 'clarity')));
    default:
      return null;
  }
}

/** The echo of an "echo out": whatever is fed to `send` (closed until told otherwise) repeats into `to`, dying away. */
export function buildEchoSend(ctx: BaseAudioContext, to: AudioNode): { send: GainNode; nodes: AudioNode[] } {
  const send = ctx.createGain();
  send.gain.value = 0;
  const line = ctx.createDelay(1);
  line.delayTime.value = 0.28;
  const back = ctx.createGain();
  back.gain.value = 0.55;
  send.connect(line);
  line.connect(back);
  back.connect(line);
  line.connect(to);
  return { send, nodes: [send, line, back] };
}

/** The effects of a clip one after another; null when none of them is known. */
export function buildAudioFx(ctx: BaseAudioContext, effects: readonly AudioFx[]): FxChain | null {
  const rig = new Rig(ctx);
  let input: AudioNode | null = null;
  let output: AudioNode | null = null;
  for (const fx of effects) {
    const made = stage(rig, fx);
    if (!made) continue;
    if (output) output.connect(made[0]);
    input ??= made[0];
    output = made[1];
  }
  return input && output ? { input, output, stop: () => rig.stop() } : null;
}
