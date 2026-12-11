import { audioEchoAt, audioGainAt, audioSweepAt, AudioItemSchema, fadeShapeOf, type AudioPlanEntry } from '@clipper/core';
import { buildAudioFx, buildEchoSend, type AudioFx } from '@clipper/playback';

/**
 * What the sound tiles show: the waveform of a short made-up voice run through the effect, filter or transition by the same code the
 * editor uses. Nothing is recorded, so there is no file to ship.
 */

const RATE = 44_100;

/** A babble of vowels at `pitch` Hz: a buzzing source shaped by two moving formants. The same every time. */
export function voice(ctx: BaseAudioContext, seconds: number, pitch: number): AudioBuffer {
  const length = Math.round(seconds * RATE);
  const buffer = ctx.createBuffer(1, length, RATE);
  const out = buffer.getChannelData(0);
  // Syllables: where each begins, how long it lasts, its two formants and its pitch.
  const vowels: Array<[number, number, number, number, number]> = [
    [0.02, 0.22, 730, 1090, 1],
    [0.3, 0.16, 270, 2290, 1.12],
    [0.52, 0.3, 570, 840, 0.94],
    [0.92, 0.18, 530, 1840, 1.06],
    [1.16, 0.34, 640, 1190, 0.86],
  ];
  const formant = (f: number, f1: number, f2: number): number =>
    Math.exp(-(((f - f1) / 130) ** 2)) + 0.6 * Math.exp(-(((f - f2) / 190) ** 2)) + 0.06;
  for (const [from, long, f1, f2, bend] of vowels) {
    const start = Math.round((from / 1.6) * seconds * RATE);
    const size = Math.round((long / 1.6) * seconds * RATE);
    const base = pitch * bend;
    for (let i = 0; i < size && start + i < length; i++) {
      const envelope = Math.min(1, i / (0.012 * RATE), (size - i) / (0.05 * RATE));
      let v = 0;
      for (let h = 1; h * base < 3200; h++) v += (formant(h * base, f1, f2) / Math.sqrt(h)) * Math.sin((2 * Math.PI * h * base * i) / RATE);
      // A little swell and fall across the syllable, so it looks and sounds spoken.
      out[start + i] = (out[start + i] ?? 0) + v * envelope * (0.45 + 0.55 * Math.sin((Math.PI * i) / size));
    }
  }
  const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  for (let i = 0; i < length; i++) out[i] = (out[i]! / top) * 0.55;
  return buffer;
}

const play = (ctx: OfflineAudioContext, buffer: AudioBuffer, to: AudioNode, when = 0): AudioBufferSourceNode => {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(to);
  source.start(when);
  return source;
};

/** What a tile draws: one buffer, or the outgoing and incoming sides of a transition. */
export type SoundPicture = AudioBuffer[];

const made = new Map<string, Promise<SoundPicture>>();

function kept(key: string, make: () => Promise<SoundPicture>): Promise<SoundPicture> {
  let hit = made.get(key);
  if (!hit) {
    hit = make();
    made.set(key, hit);
    hit.catch(() => made.delete(key));
  }
  return hit;
}

/** The voice through the effects (none: the voice as it is). */
export function effectSound(effects: readonly AudioFx[]): Promise<SoundPicture> {
  return kept(`fx:${JSON.stringify(effects)}`, async () => {
    const ctx = new OfflineAudioContext(2, Math.round(2.4 * RATE), RATE);
    const fx = buildAudioFx(ctx, effects);
    if (fx) fx.output.connect(ctx.destination);
    play(ctx, voice(ctx, 1.6, 150), fx?.input ?? ctx.destination);
    return [await ctx.startRendering()];
  });
}

/** The trouble each clean-up tool deals with: what it does to a sample of the voice, before and after. */
const TROUBLE: Record<string, (v: number, t: number, hiss: number) => [number, number]> = {
  'noise-reduction': (v, _t, hiss) => [v + hiss * 0.14, v],
  'noise-gate': (v, _t, hiss) => (Math.abs(v) < 0.03 ? [v + hiss * 0.3, 0] : [v, v]),
  'auto-gain': (v, t) => [v * (t < 1.2 ? 0.3 : 1.7), v],
  'de-esser': (v, t, hiss) => {
    const s = t % 0.5 < 0.07 ? hiss : 0;
    return [v + s * 0.9, v + s * 0.25];
  },
  'hum-removal': (v, t) => [v + 0.2 * Math.sin(2 * Math.PI * 50 * t), v],
  'rumble-filter': (v, t) => [v + 0.35 * Math.sin(2 * Math.PI * 3 * t), v],
};

/** Stereo width shows the two sides a little apart: a mono voice itself would look unchanged. */
const SIDES = 'stereo-width';

/**
 * The clean-up tools run in FFmpeg, not in the browser, so their tiles are a sketch: the voice with the trouble and the voice
 * without it, side by side. Null for effects whose tile is the real thing.
 */
export function sketchSound(type: string): (() => Promise<SoundPicture>) | null {
  const trouble = TROUBLE[type];
  if (!trouble && type !== SIDES) return null;
  return () =>
    kept(`sketch:${type}`, async () => {
      const ctx = new OfflineAudioContext(1, 1, RATE);
      const clean = voice(ctx, 2.4, 150);
      const from = clean.getChannelData(0);
      const sides = [0, 1].map(() => ctx.createBuffer(1, clean.length, RATE));
      let seed = 0x1d872b41;
      for (let i = 0; i < clean.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        const [before, after] = trouble
          ? trouble(from[i]!, i / RATE, seed / 0x80000000)
          : [from[i]!, (from[i - Math.round(0.11 * RATE)] ?? 0) * 0.75];
        sides[0]!.getChannelData(0)[i] = before;
        sides[1]!.getChannelData(0)[i] = after;
      }
      return sides;
    });
}

/** Settings that make an effect show on its tile, where its own defaults change nothing or very little. */
export const SOUND_DEMO: Record<string, Record<string, number>> = {
  equaliser: { low: 10, lowMid: -6, highMid: 8, high: -8 },
  limiter: { boost: 12, ceiling: -6 },
};

const CLIP = 1.5;
const OVERLAP = 0.9;

/** Two voices, the first handing over to the second with the transition. */
export function transitionSound(type: string): Promise<SoundPicture> {
  return kept(`transition:${type}`, async () => {
    const total = CLIP * 2;
    const shape = fadeShapeOf(type);
    const fade = { start: (CLIP - OVERLAP / 2) * 1e6, end: (CLIP + OVERLAP / 2) * 1e6, shape };
    const item = AudioItemSchema.parse({ id: 'preview', type: 'audio', mediaId: 'preview', start: 0, duration: 1, sourceIn: 0 });
    const side = (which: 'out' | 'in'): AudioPlanEntry => ({
      item: { ...item, start: which === 'out' ? 0 : CLIP * 1e6, duration: CLIP * 1e6 },
      trackIndex: 0,
      start: which === 'out' ? 0 : fade.start,
      end: which === 'out' ? fade.end : total * 1e6,
      sourceIn: 0,
      xIn: which === 'in' ? fade : null,
      xOut: which === 'out' ? fade : null,
    });
    const render = async (which: 'out' | 'in'): Promise<AudioBuffer> => {
      const e = side(which);
      const ctx = new OfflineAudioContext(2, Math.round(total * RATE), RATE);
      const from = e.start / 1e6;
      const to = e.end / 1e6;
      const curve = (value: (t: number) => number): Float32Array =>
        Float32Array.from({ length: Math.ceil((to - from) * 100) + 1 }, (_, i) => value(Math.min(e.end, e.start + i * 10_000)));
      const level = ctx.createGain();
      level.gain.setValueCurveAtTime(
        curve((t) => audioGainAt(e, t)),
        from,
        to - from,
      );
      const low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.setValueCurveAtTime(
        curve((t) => audioSweepAt(e, t)),
        from,
        to - from,
      );
      const input = ctx.createGain();
      input.connect(low);
      low.connect(level);
      level.connect(ctx.destination);
      if (shape === 'echo' && which === 'out') {
        const echo = buildEchoSend(ctx, ctx.destination);
        echo.send.gain.setValueCurveAtTime(
          curve((t) => audioEchoAt(e, t)),
          from,
          to - from,
        );
        input.connect(echo.send);
      }
      // Each side keeps talking for as long as it is heard.
      play(ctx, voice(ctx, to - from, which === 'out' ? 140 : 215), input, from);
      return ctx.startRendering();
    };
    return Promise.all([render('out'), render('in')]);
  });
}
