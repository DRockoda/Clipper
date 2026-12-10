import { audioEchoAt, audioGainAt, audioSweepAt, AudioItemSchema, fadeShapeOf, type AudioPlanEntry } from '@clipper/core';
import { buildAudioFx, buildEchoSend, type AudioFx } from '@clipper/playback';

/**
 * What the sound tiles show and play: a short made-up voice run through the effect, filter or transition by the same code the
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

export interface SoundPicture {
  /** What is heard. */
  mix: AudioBuffer;
  /** One buffer, or the outgoing and incoming sides of a transition. */
  parts: AudioBuffer[];
}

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
    const mix = await ctx.startRendering();
    return { mix, parts: [mix] };
  });
}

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
    const parts = await Promise.all([render('out'), render('in')]);
    const mixer = new OfflineAudioContext(2, parts[0]!.length, RATE);
    for (const part of parts) play(mixer, part, mixer.destination);
    return { mix: await mixer.startRendering(), parts };
  });
}
