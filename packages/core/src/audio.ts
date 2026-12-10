import { valueAt } from './keyframes';
import { transitionValues } from './registry/transitions';
import type { AudioItem, Short, Transition } from './schema/project';
import type { Micros } from './time';
import { itemEnd } from './timeline';
import { transitionWindow } from './transitions';

/**
 * How a sound transition changes the level: 'power' and 'linear' and 'exp' are cross-fades, 'through' fades the first sound out
 * before the next comes in, 'muffle' dulls the first and opens the next, 'echo' lets the first echo away.
 */
export type FadeShape = 'power' | 'linear' | 'exp' | 'through' | 'muffle' | 'echo';

export interface Fade {
  start: Micros;
  end: Micros;
  shape: FadeShape;
}

const SHAPES: Record<string, FadeShape> = {
  'fade-linear': 'linear',
  'fade-exponential': 'exp',
  'fade-through': 'through',
  'muffle-sweep': 'muffle',
  'echo-out': 'echo',
};

/** The shape of a sound transition type's fades, with its own settings. */
export const fadeShapeOf = (type: string): FadeShape => SHAPES[type] ?? 'power';

const shapeOf = (t: Transition): FadeShape => (transitionValues(t).curve === 'linear' ? 'linear' : fadeShapeOf(t.type));

/**
 * What the sound does over a stretch of the timeline (SPEC §6.8): which clips play, over which
 * range (cross-fades extend them into each other), and their gain and pan over time. The preview
 * and the export mix both build their schedules from this.
 */

export interface AudioPlanEntry {
  item: AudioItem;
  trackIndex: number;
  /** Timeline range that plays; a cross-fade extends it past the item's own edges. */
  start: Micros;
  end: Micros;
  /** Source time at `start`. */
  sourceIn: Micros;
  /** Cross-fade windows at the start and end (null when there's none). */
  xIn: Fade | null;
  xOut: Fade | null;
}

export function dbToLinear(db: number): number {
  return db <= -60 ? 0 : Math.pow(10, db / 20);
}

export function linearToDb(g: number): number {
  return g <= 1e-6 ? -120 : 20 * Math.log10(g);
}

/** Audible clips overlapping [from, to), with cross-fades applied. */
export function audioPlan(short: Short, from: Micros, to: Micros): AudioPlanEntry[] {
  const out: AudioPlanEntry[] = [];
  short.tracks.forEach((track, trackIndex) => {
    if (track.kind !== 'audio' || track.muted) return;
    const entries = new Map<string, AudioPlanEntry>();
    for (const item of track.items) {
      if (item.type !== 'audio') continue;
      entries.set(item.id, { item, trackIndex, start: item.start, end: itemEnd(item), sourceIn: item.sourceIn, xIn: null, xOut: null });
    }
    for (const t of track.transitions) {
      if (t.edge) {
        // Sound fading in from silence at the clip's start, or out to silence at its end.
        const e = entries.get(t.toId);
        if (!e) continue;
        const at = t.edge === 'in' ? e.item.start : itemEnd(e.item);
        const w = transitionWindow(t, at);
        const fade = { start: w.start, end: w.end, shape: shapeOf(t) };
        if (t.edge === 'in') e.xIn = fade;
        else e.xOut = fade;
        continue;
      }
      const a = entries.get(t.fromId);
      const b = entries.get(t.toId);
      if (!a || !b || itemEnd(a.item) !== b.item.start) continue;
      const w = transitionWindow(t, b.item.start);
      const shape = shapeOf(t);
      // The outgoing clip plays on into the window; the incoming one starts early (as far as its media allows).
      a.end = Math.max(a.end, w.end);
      a.xOut = { start: w.start, end: w.end, shape };
      const early = Math.min(b.item.start - w.start, Math.floor(b.item.sourceIn / b.item.speed));
      b.start = b.item.start - early;
      b.sourceIn = b.item.sourceIn - Math.round(early * b.item.speed);
      b.xIn = { start: w.start, end: w.end, shape };
    }
    for (const e of entries.values()) if (e.start < to && e.end > from) out.push(e);
  });
  return out;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** The level of one side of a transition, `x` of the way through it (0…1). */
export function fadeLevel(shape: FadeShape, side: 'in' | 'out', x: number): number {
  // The outgoing side is the incoming one played backwards.
  const y = side === 'in' ? x : 1 - x;
  if (shape === 'linear') return y;
  if (shape === 'exp') return y * y * y;
  if (shape === 'through') return y <= 0.5 ? 0 : Math.sin((y - 0.5) * Math.PI);
  return Math.sin((y * Math.PI) / 2);
}

const OPEN_HZ = 20_000;
const SHUT_HZ = 300;

/** Where a muffle sweep's low-pass filter stands at timeline time `t` (Hz; 20 000 lets everything through). */
export function audioSweepAt(e: AudioPlanEntry, t: Micros): number {
  const closed = (f: Fade | null, side: 'in' | 'out'): number => {
    if (f?.shape !== 'muffle') return 0;
    const x = clamp01((t - f.start) / (f.end - f.start));
    return side === 'out' ? x : 1 - x;
  };
  const shut = Math.max(closed(e.xIn, 'in'), closed(e.xOut, 'out'));
  return OPEN_HZ * Math.pow(SHUT_HZ / OPEN_HZ, shut);
}

/** How much of the sound is fed into the echo of an "echo out" at timeline time `t` (0…1). */
export function audioEchoAt(e: AudioPlanEntry, t: Micros): number {
  const f = e.xOut;
  if (f?.shape !== 'echo' || t < f.start || t > f.end) return 0;
  return Math.sin(clamp01((t - f.start) / (f.end - f.start)) * Math.PI);
}

/** Linear gain of a planned clip at timeline time `t`: volume (keyframed), fades and cross-fades. Ducking is separate. */
export function audioGainAt(e: AudioPlanEntry, t: Micros): number {
  const item = e.item;
  let g = dbToLinear(Math.min(12, valueAt(item, 'volumeDb', t - item.start, item.volumeDb)));
  if (item.fadeIn > 0) g *= clamp01((t - item.start) / item.fadeIn);
  if (item.fadeOut > 0) g *= clamp01((itemEnd(item) - t) / item.fadeOut);
  if (e.xIn && t < e.xIn.end) g *= fadeLevel(e.xIn.shape, 'in', clamp01((t - e.xIn.start) / (e.xIn.end - e.xIn.start)));
  if (e.xOut && t > e.xOut.start) g *= fadeLevel(e.xOut.shape, 'out', clamp01((t - e.xOut.start) / (e.xOut.end - e.xOut.start)));
  return g;
}

export function audioPanAt(e: AudioPlanEntry, t: Micros): number {
  return Math.max(-1, Math.min(1, valueAt(e.item, 'pan', t - e.item.start, e.item.pan)));
}

/** True when gain changes over time (otherwise a constant gain is enough). */
export function hasGainEnvelope(e: AudioPlanEntry): boolean {
  const i = e.item;
  return !!(i.keyframes.volumeDb?.length || i.fadeIn > 0 || i.fadeOut > 0 || e.xIn || e.xOut || i.duck.enabled);
}

export function hasPanEnvelope(e: AudioPlanEntry): boolean {
  return !!e.item.keyframes.pan?.length;
}

/** Source time a planned clip plays at timeline time `t`. */
export function audioSourceTime(e: AudioPlanEntry, t: Micros): Micros {
  return e.sourceIn + (t - e.start) * e.item.speed;
}

/** Samples `fn` from `from` to `to` every `step` microseconds (both ends included). */
export function sampleCurve(fn: (t: Micros) => number, from: Micros, to: Micros, step: Micros): Float32Array {
  const n = Math.max(2, Math.ceil((to - from) / step) + 1);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = fn(Math.min(to, from + i * step));
  return out;
}

/** Peak level (linear, 0…1) of a planned clip's source at timeline time `t`, or null if unknown. */
export type LevelLookup = (e: AudioPlanEntry, t: Micros) => number | null;

export const DUCK_STEP: Micros = 10_000;

/**
 * Ducking gain (linear multipliers, one per DUCK_STEP from `target.start`) for a clip with ducking
 * on: it dips by `amountDb` while any clip on another track without ducking is louder than
 * `thresholdDb`, sliding down over `attack` and back up over `release`. Computed from the clip's
 * start, so the preview and the export get the same curve wherever playback starts.
 */
export function duckCurve(target: AudioPlanEntry, others: AudioPlanEntry[], level: LevelLookup): Float32Array {
  const { amountDb, thresholdDb, attack, release } = target.item.duck;
  const keys = others.filter(
    (o) => o.trackIndex !== target.trackIndex && !o.item.duck.enabled && o.start < target.end && o.end > target.start,
  );
  const n = Math.max(2, Math.ceil((target.end - target.start) / DUCK_STEP) + 1);
  const out = new Float32Array(n);
  let db = 0;
  const down = attack > 0 ? (Math.abs(amountDb) * DUCK_STEP) / attack : Infinity;
  const up = release > 0 ? (Math.abs(amountDb) * DUCK_STEP) / release : Infinity;
  for (let i = 0; i < n; i++) {
    const t = target.start + i * DUCK_STEP;
    let loud = false;
    for (const o of keys) {
      if (t < o.start || t >= o.end) continue;
      const l = level(o, t);
      if (l !== null && linearToDb(l * audioGainAt(o, t)) >= thresholdDb) {
        loud = true;
        break;
      }
    }
    const goal = loud ? amountDb : 0;
    db = goal < db ? Math.max(goal, db - down) : Math.min(goal, db + up);
    out[i] = dbToLinear(db);
  }
  return out;
}
