import { valueAt } from './keyframes';
import { transitionValues } from './registry/transitions';
import type { AudioItem, Short } from './schema/project';
import type { Micros } from './time';
import { itemEnd } from './timeline';
import { transitionWindow } from './transitions';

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
  xIn: { start: Micros; end: Micros; equalPower: boolean } | null;
  xOut: { start: Micros; end: Micros; equalPower: boolean } | null;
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
        const fade = { start: w.start, end: w.end, equalPower: transitionValues(t).curve !== 'linear' };
        if (t.edge === 'in') e.xIn = fade;
        else e.xOut = fade;
        continue;
      }
      const a = entries.get(t.fromId);
      const b = entries.get(t.toId);
      if (!a || !b || itemEnd(a.item) !== b.item.start) continue;
      const w = transitionWindow(t, b.item.start);
      const equalPower = transitionValues(t).curve !== 'linear';
      // The outgoing clip plays on into the window; the incoming one starts early (as far as its media allows).
      a.end = Math.max(a.end, w.end);
      a.xOut = { start: w.start, end: w.end, equalPower };
      const early = Math.min(b.item.start - w.start, Math.floor(b.item.sourceIn / b.item.speed));
      b.start = b.item.start - early;
      b.sourceIn = b.item.sourceIn - Math.round(early * b.item.speed);
      b.xIn = { start: w.start, end: w.end, equalPower };
    }
    for (const e of entries.values()) if (e.start < to && e.end > from) out.push(e);
  });
  return out;
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Linear gain of a planned clip at timeline time `t`: volume (keyframed), fades and cross-fades. Ducking is separate. */
export function audioGainAt(e: AudioPlanEntry, t: Micros): number {
  const item = e.item;
  let g = dbToLinear(Math.min(12, valueAt(item, 'volumeDb', t - item.start, item.volumeDb)));
  if (item.fadeIn > 0) g *= clamp01((t - item.start) / item.fadeIn);
  if (item.fadeOut > 0) g *= clamp01((itemEnd(item) - t) / item.fadeOut);
  if (e.xIn && t < e.xIn.end) {
    const x = clamp01((t - e.xIn.start) / (e.xIn.end - e.xIn.start));
    g *= e.xIn.equalPower ? Math.sin((x * Math.PI) / 2) : x;
  }
  if (e.xOut && t > e.xOut.start) {
    const x = clamp01((t - e.xOut.start) / (e.xOut.end - e.xOut.start));
    g *= e.xOut.equalPower ? Math.cos((x * Math.PI) / 2) : 1 - x;
  }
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
