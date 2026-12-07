import { parseMaskPath, type MaskPathRef } from './mask-paths';
import { parseRegionPath } from './region-paths';
import type { Ease, Item, Keyframe, Keyframes, ParamValue } from './schema/project';
import type { Micros } from './time';

/**
 * Keyframed properties (SPEC §6.5). Any numeric property can be animated: its keyframes live in
 * `item.keyframes[path]`, with times relative to the item's start. A property with keyframes
 * ignores its static value.
 *
 * Paths: 'transform.x', 'crop.left', 'volumeDb', 'pan', 'style.size', 'effects.<effectId>.<param>',
 * 'layout.<regionId>.…' (region-paths.ts) and 'mask.<maskId>.…' (mask-paths.ts).
 */

/** Keyframes closer than this count as the same keyframe (half a frame at 60 fps). */
export const KEYFRAME_EPSILON: Micros = 8_000;

export function ease(kind: Ease, x: number): number {
  switch (kind) {
    case 'hold':
      return 0;
    case 'ease-in':
      return x * x * x;
    case 'ease-out':
      return 1 - (1 - x) ** 3;
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
    default:
      return x;
  }
}

/** Value of a keyframe track at `t`; before the first and after the last keyframe it holds. */
export function evalKeyframes(track: readonly Keyframe[], t: Micros): number {
  const n = track.length;
  if (n === 0) return Number.NaN;
  if (t <= track[0]!.t) return track[0]!.v;
  if (t >= track[n - 1]!.t) return track[n - 1]!.v;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = track[lo]!;
  const b = track[hi]!;
  const x = (t - a.t) / (b.t - a.t);
  return a.v + (b.v - a.v) * ease(a.ease, x);
}

/** Static (un-keyframed) value of a numeric property, or undefined if the path doesn't resolve. */
export function staticValue(item: Item, path: string): ParamValue | undefined {
  const parts = path.split('.');
  if (parts[0] === 'effects') {
    if (!('effects' in item)) return undefined;
    const effect = item.effects.find((e) => e.id === parts[1]);
    return effect?.params[parts[2] ?? ''];
  }
  const ref = parseRegionPath(path);
  if (ref) return item.type === 'video' ? item.layout?.regions.find((r) => r.id === ref.regionId)?.[ref.kind][ref.key] : undefined;
  const mref = parseMaskPath(path);
  if (mref) return item.type === 'video' ? maskNumber(item, mref) : undefined;
  let node: unknown = item;
  for (const p of parts) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[p];
  }
  return typeof node === 'number' || typeof node === 'string' || typeof node === 'boolean' ? node : undefined;
}

/** The stored number a mask path points at. */
function maskNumber(item: Extract<Item, { type: 'video' }>, ref: MaskPathRef): number | undefined {
  const mask = item.masks.find((m) => m.id === ref.maskId);
  if (!mask) return undefined;
  return 'prop' in ref ? mask[ref.prop] : mask.points[ref.point]?.[ref.key];
}

/** Animated value of a numeric property at item-local time `local`. */
export function valueAt(item: Item, path: string, local: Micros, fallback = 0): number {
  const track = itemKeyframes(item)[path];
  if (track?.length) return evalKeyframes(track, local);
  const v = staticValue(item, path);
  return typeof v === 'number' ? v : fallback;
}

export function itemKeyframes(item: Item): Keyframes {
  return item.keyframes;
}

export function isAnimated(item: Item, path: string): boolean {
  return (item.keyframes[path]?.length ?? 0) > 0;
}

/** Index of the keyframe at `t` (within KEYFRAME_EPSILON), or -1. */
export function keyframeIndexAt(track: readonly Keyframe[] | undefined, t: Micros): number {
  if (!track) return -1;
  return track.findIndex((k) => Math.abs(k.t - t) <= KEYFRAME_EPSILON);
}

function withKeyframes<T extends Item>(item: T, path: string, track: Keyframe[]): T {
  const keyframes = { ...item.keyframes };
  if (track.length) keyframes[path] = track;
  else delete keyframes[path];
  return { ...item, keyframes };
}

/** Adds or replaces the keyframe at `t`. */
export function setKeyframe<T extends Item>(item: T, path: string, t: Micros, v: number, easing?: Ease): T {
  const track = [...(item.keyframes[path] ?? [])];
  const i = keyframeIndexAt(track, t);
  if (i >= 0) track[i] = { ...track[i]!, v, ease: easing ?? track[i]!.ease };
  else {
    track.push({ t: Math.round(t), v, ease: easing ?? 'linear' });
    track.sort((a, b) => a.t - b.t);
  }
  return withKeyframes(item, path, track);
}

export function removeKeyframe<T extends Item>(item: T, path: string, t: Micros): T {
  const track = item.keyframes[path];
  const i = keyframeIndexAt(track, t);
  if (!track || i < 0) return item;
  return withKeyframes(
    item,
    path,
    track.filter((_, j) => j !== i),
  );
}

/** Removes every keyframe of a property, keeping its value at `local` as the static value. */
export function clearKeyframes<T extends Item>(item: T, path: string, local: Micros): T {
  if (!isAnimated(item, path)) return item;
  const v = valueAt(item, path, local);
  return setStaticValue(withKeyframes(item, path, []), path, v);
}

/** Writes the static value of a property (no keyframes involved). */
export function setStaticValue<T extends Item>(item: T, path: string, v: ParamValue): T {
  const parts = path.split('.');
  if (parts[0] === 'effects') {
    if (!('effects' in item)) return item;
    const [, id, param] = parts;
    return { ...item, effects: item.effects.map((e) => (e.id === id && param ? { ...e, params: { ...e.params, [param]: v } } : e)) };
  }
  const ref = parseRegionPath(path);
  if (ref) {
    if (item.type !== 'video' || !item.layout || typeof v !== 'number') return item;
    const regions = item.layout.regions.map((r) => (r.id === ref.regionId ? { ...r, [ref.kind]: { ...r[ref.kind], [ref.key]: v } } : r));
    return { ...item, layout: { ...item.layout, regions } };
  }
  const mref = parseMaskPath(path);
  if (mref) {
    if (item.type !== 'video' || typeof v !== 'number') return item;
    const masks = item.masks.map((m) => {
      if (m.id !== mref.maskId) return m;
      if ('prop' in mref) return { ...m, [mref.prop]: v };
      const points = m.points.map((p, i) => (i === mref.point ? { ...p, [mref.key]: v } : p));
      return { ...m, points };
    });
    return { ...item, masks };
  }
  const write = (node: Record<string, unknown>, i: number): Record<string, unknown> => {
    const key = parts[i]!;
    if (i === parts.length - 1) return { ...node, [key]: v };
    const child = node[key];
    return { ...node, [key]: write(child && typeof child === 'object' ? (child as Record<string, unknown>) : {}, i + 1) };
  };
  return write(item as unknown as Record<string, unknown>, 0) as unknown as T;
}

/**
 * The Inspector's write path: an animated property gets a keyframe at the playhead, a static one
 * just changes.
 */
export function setPropertyValue<T extends Item>(item: T, path: string, local: Micros, v: number): T {
  return isAnimated(item, path) ? setKeyframe(item, path, local, v) : setStaticValue(item, path, v);
}

/** Turns animation on for a property (first keyframe at the playhead, at its current value) or off. */
export function toggleAnimation<T extends Item>(item: T, path: string, local: Micros): T {
  if (isAnimated(item, path)) return clearKeyframes(item, path, local);
  return setKeyframe(item, path, local, valueAt(item, path, local));
}

/** Every distinct keyframe time on an item (for the markers drawn on timeline clips). */
export function keyframeTimes(item: Item): Micros[] {
  const times = new Set<number>();
  for (const track of Object.values(item.keyframes)) for (const k of track) times.add(k.t);
  return [...times].sort((a, b) => a - b);
}

/** Next/previous keyframe time after/before `local`, across `paths` (all properties if omitted). */
export function adjacentKeyframe(item: Item, local: Micros, direction: 1 | -1, paths?: string[]): Micros | null {
  const tracks = paths ? paths.map((p) => item.keyframes[p] ?? []) : Object.values(item.keyframes);
  let best: number | null = null;
  for (const track of tracks)
    for (const k of track) {
      const d = (k.t - local) * direction;
      if (d > KEYFRAME_EPSILON / 2 && (best === null || d < (best - local) * direction)) best = k.t;
    }
  return best;
}

/** Shifts every keyframe by `delta` (used when an item's start edge is trimmed or split). */
export function shiftKeyframes(keyframes: Keyframes, delta: Micros): Keyframes {
  if (delta === 0) return keyframes;
  const out: Keyframes = {};
  for (const [path, track] of Object.entries(keyframes)) out[path] = track.map((k) => ({ ...k, t: k.t + delta }));
  return out;
}

/** Scales keyframe times (speed changes keep keyframes on the same picture). */
export function scaleKeyframes(keyframes: Keyframes, factor: number): Keyframes {
  if (factor === 1) return keyframes;
  const out: Keyframes = {};
  for (const [path, track] of Object.entries(keyframes)) out[path] = track.map((k) => ({ ...k, t: Math.round(k.t * factor) }));
  return out;
}

/** Drops keyframes of effects that no longer exist. */
export function pruneEffectKeyframes(keyframes: Keyframes, effectIds: Set<string>): Keyframes {
  let changed = false;
  const out: Keyframes = {};
  for (const [path, track] of Object.entries(keyframes)) {
    if (path.startsWith('effects.') && !effectIds.has(path.split('.')[1]!)) changed = true;
    else out[path] = track;
  }
  return changed ? out : keyframes;
}
