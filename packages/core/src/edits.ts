import { COLOUR_TOOLS, isColourTool, type ColourTool } from './colour-tools';
import { createId } from './ids';
import { pruneEffectKeyframes, scaleKeyframes } from './keyframes';
import { newVideoItem } from './project';
import { effectDef } from './registry/effects';
import { defaultParams } from './registry/params';
import { DEFAULT_AUDIO_TRANSITION, DEFAULT_VIDEO_TRANSITION, transitionDef } from './registry/transitions';
import type { AudioItem, Effect, Item, Marker, Params, Short, SourceItem, Track, VisualItem } from './schema/project';
import type { Micros } from './time';
import {
  allItems,
  clearRange,
  expandLinked,
  findItem,
  isFrozen,
  isSourceItem,
  itemEnd,
  rippleInsertSpace,
  sortItems,
  splitAt,
  trimStartTo,
  withTracks,
  type MediaDurationLookup,
} from './timeline';
import { addTransition, nearestCut, normalizeTransitions, transitionAtCut } from './transitions';

/** v0.2 editing operations: speed, freeze frames, markers, ripple and rolling edits, effects (SPEC §6.3, §6.8). */

const MIN_DURATION = 1;

// ---------------------------------------------------------------------------------------------
// Speed and freeze frames
// ---------------------------------------------------------------------------------------------

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 10;

/**
 * Changes the speed of items (and their linked partners), keeping the same source range: the
 * items get shorter or longer, and later items on the same tracks move to make room or close up
 * (`ripple`, the default). Without it, later items stay where they are: a longer clip covers what is in its way and a
 * shorter one leaves a gap.
 */
export function setSpeed(short: Short, ids: Iterable<string>, speed: number, frame: Micros = 1, ripple = true): Short {
  const s = Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
  const targets = expandLinked(short, ids);
  const tracks = short.tracks.map((track) => {
    if (track.locked) return track;
    const changed = track.items.filter((i) => targets.has(i.id) && isSourceItem(i) && !isFrozen(i));
    if (!changed.length) return track;
    // Work left to right, shifting everything after each changed item by its length change.
    let items = sortItems(track.items);
    for (const target of sortItems(changed) as SourceItem[]) {
      const current = items.find((i) => i.id === target.id) as SourceItem;
      const sourceLen = current.duration * current.speed;
      // Times are whole microseconds, and a frame (33333.3 at 30 fps) often is not.
      const duration = Math.max(Math.round(frame), Math.round(Math.round(sourceLen / s / frame) * frame));
      const delta = duration - current.duration;
      const end = itemEnd(current);
      const retimed = { ...current, speed: s, duration, keyframes: scaleKeyframes(current.keyframes, current.speed / s) } as Item;
      if (ripple) {
        items = items.map((i) => {
          if (i.id === current.id) return retimed;
          return i.start >= end ? { ...i, start: Math.max(0, i.start + delta) } : i;
        });
      } else {
        // Whatever the longer clip now reaches is cut back or covered.
        const cleared = clearRange({ ...track, items: items.filter((i) => i.id !== current.id) }, retimed.start, itemEnd(retimed));
        items = sortItems([...cleared.items, retimed]);
      }
    }
    return { ...track, items: sortItems(items) };
  });
  return normalizeTransitions(withTracks(short, tracks));
}

/**
 * Freezes the frame under `time` for `duration`: the clip is split there and a still of that frame
 * is inserted, pushing everything after it (on every unlocked track) later.
 */
export function insertFreezeFrame(short: Short, itemId: string, time: Micros, duration: Micros): { short: Short; id: string | null } {
  const ref = findItem(short, itemId);
  if (!ref || ref.item.type !== 'video' || ref.track.locked || time < ref.item.start || time >= itemEnd(ref.item))
    return { short, id: null };
  const item = ref.item;
  const sourceTime = item.freeze ? item.sourceIn : Math.round(item.sourceIn + (time - item.start) * item.speed);
  let next = time > item.start ? splitAt(short, time, expandLinked(short, [itemId])).short : short;
  next = rippleInsertSpace(next, time, duration);
  const still = newVideoItem({
    mediaId: item.mediaId,
    start: time,
    duration,
    sourceIn: sourceTime,
    speed: 1,
    freeze: true,
    transform: { ...item.transform },
    crop: { ...item.crop },
    fit: item.fit,
    layout: item.layout,
    masks: item.masks.map((m) => ({ ...m, points: m.points.map((p) => ({ ...p })) })),
    effects: item.effects.map((e) => ({ ...e, id: createId('fx'), params: { ...e.params } })),
  });
  const tracks = [...next.tracks];
  const track = tracks[ref.trackIndex]!;
  tracks[ref.trackIndex] = { ...track, items: sortItems([...track.items, still]) };
  return { short: normalizeTransitions(withTracks(next, tracks)), id: still.id };
}

// ---------------------------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------------------------

export const MARKER_COLORS = ['#f5a524', '#f05252', '#31c48d', '#3f83f8', '#e74694', '#6e4fff'];

export function addMarker(short: Short, time: Micros, fields: Partial<Omit<Marker, 'id' | 'time'>> = {}): { short: Short; id: string } {
  const existing = short.markers.find((m) => m.time === time);
  if (existing) return { short, id: existing.id };
  const marker: Marker = { id: createId('mk'), time, name: fields.name ?? '', color: fields.color ?? MARKER_COLORS[0]! };
  return { short: { ...short, markers: [...short.markers, marker].sort((a, b) => a.time - b.time) }, id: marker.id };
}

export function updateMarker(short: Short, id: string, patch: Partial<Omit<Marker, 'id'>>): Short {
  if (!short.markers.some((m) => m.id === id)) return short;
  return { ...short, markers: short.markers.map((m) => (m.id === id ? { ...m, ...patch } : m)).sort((a, b) => a.time - b.time) };
}

export function removeMarkers(short: Short, ids: Iterable<string>): Short {
  const drop = new Set(ids);
  return short.markers.some((m) => drop.has(m.id)) ? { ...short, markers: short.markers.filter((m) => !drop.has(m.id)) } : short;
}

/** Next marker after (direction 1) or before (-1) `time`. */
export function adjacentMarker(short: Short, time: Micros, direction: 1 | -1): Marker | null {
  const list = direction > 0 ? short.markers.filter((m) => m.time > time) : short.markers.filter((m) => m.time < time).reverse();
  return list[0] ?? null;
}

// ---------------------------------------------------------------------------------------------
// Ripple and rolling edits
// ---------------------------------------------------------------------------------------------

/**
 * Ripple edit (B): trims an edge and moves everything after it so no gap opens or closes. The
 * item's start stays put; later items on every unlocked track shift by the change in length.
 */
export function rippleTrim(
  short: Short,
  id: string,
  edge: 'start' | 'end',
  delta: Micros,
  mediaDuration: MediaDurationLookup,
): { short: Short; applied: Micros } {
  const ids = expandLinked(short, [id]);
  const refs = allItems(short).filter((r) => ids.has(r.item.id) && !r.track.locked);
  if (!refs.length) return { short, applied: 0 };
  // Positive `change` lengthens the item. A start-edge drag to the right shortens it.
  let lo = -Infinity;
  let hi = Infinity;
  for (const { item } of refs) {
    lo = Math.max(lo, MIN_DURATION - item.duration);
    if (isSourceItem(item) && !isFrozen(item)) {
      if (edge === 'start') hi = Math.min(hi, Math.floor(item.sourceIn / item.speed));
      else {
        const total = mediaDuration(item.mediaId);
        if (Number.isFinite(total)) hi = Math.min(hi, Math.floor((total - item.sourceIn) / item.speed) - item.duration);
      }
    }
  }
  const editPoint = Math.max(...refs.map((r) => itemEnd(r.item)));
  // Shortening pulls later items left: don't let them run into items that stay.
  for (const track of short.tracks) {
    if (track.locked) continue;
    const moving = track.items.filter((i) => !ids.has(i.id) && i.start >= editPoint);
    const staying = track.items.filter((i) => !ids.has(i.id) && i.start < editPoint);
    const ownEnd = Math.max(0, ...track.items.filter((i) => ids.has(i.id)).map((i) => i.start + MIN_DURATION));
    if (!moving.length) continue;
    const firstMoving = Math.min(...moving.map((i) => i.start));
    lo = Math.max(lo, Math.max(ownEnd, ...staying.map(itemEnd)) - firstMoving);
  }
  const change = edge === 'end' ? delta : -delta;
  const applied = Math.min(hi, Math.max(lo, change));
  if (applied === 0 || lo > hi) return { short, applied: 0 };
  const tracks = short.tracks.map((track) => {
    if (track.locked) return track;
    let changed = false;
    const items = track.items.map((i) => {
      if (ids.has(i.id)) {
        changed = true;
        if (edge === 'end') return { ...i, duration: i.duration + applied };
        // Start edge: same position, content trimmed from the front.
        const trimmed = trimStartTo(i, i.start - applied);
        return { ...trimmed, start: i.start };
      }
      if (i.start >= editPoint) {
        changed = true;
        return { ...i, start: i.start + applied };
      }
      return i;
    });
    return changed ? { ...track, items: sortItems(items) } : track;
  });
  return { short: normalizeTransitions(withTracks(short, tracks)), applied: edge === 'end' ? applied : -applied };
}

/**
 * Rolling edit (N): moves the cut between two touching items, lengthening one and shortening the
 * other, so nothing else moves. Linked partners that meet at the same cut roll too.
 */
export function rollEdit(
  short: Short,
  leftId: string,
  rightId: string,
  delta: Micros,
  mediaDuration: MediaDurationLookup,
): { short: Short; applied: Micros } {
  const left = findItem(short, leftId);
  const right = findItem(short, rightId);
  if (!left || !right || left.trackIndex !== right.trackIndex || itemEnd(left.item) !== right.item.start || left.track.locked) {
    return { short, applied: 0 };
  }
  const cut = right.item.start;
  // Pairs rolling together: the given one plus linked partners meeting at the same cut.
  const pairs: Array<[Item, Item, number]> = [[left.item, right.item, left.trackIndex]];
  const leftLinked = expandLinked(short, [leftId]);
  const rightLinked = expandLinked(short, [rightId]);
  short.tracks.forEach((track, ti) => {
    if (ti === left.trackIndex || track.locked) return;
    const l = track.items.find((i) => leftLinked.has(i.id) && itemEnd(i) === cut);
    const r = track.items.find((i) => rightLinked.has(i.id) && i.start === cut);
    if (l && r) pairs.push([l, r, ti]);
  });
  let lo = -Infinity;
  let hi = Infinity;
  for (const [l, r] of pairs) {
    lo = Math.max(lo, MIN_DURATION - l.duration);
    hi = Math.min(hi, r.duration - MIN_DURATION);
    if (isSourceItem(l) && !isFrozen(l)) {
      const total = mediaDuration(l.mediaId);
      if (Number.isFinite(total)) hi = Math.min(hi, Math.floor((total - l.sourceIn) / l.speed) - l.duration);
    }
    if (isSourceItem(r) && !isFrozen(r)) lo = Math.max(lo, -Math.floor(r.sourceIn / r.speed));
  }
  const applied = Math.min(hi, Math.max(lo, delta));
  if (applied === 0 || lo > hi) return { short, applied: 0 };
  const tracks = [...short.tracks];
  for (const [l, r, ti] of pairs) {
    const track = tracks[ti]!;
    tracks[ti] = {
      ...track,
      items: track.items.map((i) =>
        i.id === l.id ? { ...i, duration: i.duration + applied } : i.id === r.id ? trimStartTo(i, i.start + applied) : i,
      ),
    };
  }
  return { short: normalizeTransitions(withTracks(short, tracks)), applied };
}

/** The item ending exactly at `time` and the one starting there, on a track. */
export function itemsAtCut(track: Track, time: Micros): { left: Item; right: Item } | null {
  const left = track.items.find((i) => itemEnd(i) === time);
  const right = track.items.find((i) => i.start === time);
  return left && right ? { left, right } : null;
}

// ---------------------------------------------------------------------------------------------
// Default transitions (Ctrl+D)
// ---------------------------------------------------------------------------------------------

/**
 * Adds the default transition (cross dissolve on video tracks, cross-fade on audio) at the cut
 * nearest the playhead on each given track. Cuts that already have one are left alone.
 */
export function addDefaultTransitions(
  short: Short,
  playhead: Micros,
  trackIndexes: Iterable<number>,
  maxDistance: Micros,
  duration?: Micros,
): { short: Short; ids: string[] } {
  let next = short;
  const ids: string[] = [];
  for (const ti of trackIndexes) {
    const track = next.tracks[ti];
    if (!track || track.locked) continue;
    const cut = nearestCut(next, ti, playhead, maxDistance);
    if (!cut || transitionAtCut(track, cut)) continue;
    const type = track.kind === 'audio' ? DEFAULT_AUDIO_TRANSITION : DEFAULT_VIDEO_TRANSITION;
    const def = transitionDef(type);
    const r = addTransition(next, cut, type, duration ?? def?.defaultDuration ?? 500_000, { params: def ? defaultParams(def.params) : {} });
    next = r.short;
    if (r.id) ids.push(r.id);
  }
  return { short: next, ids };
}

// ---------------------------------------------------------------------------------------------
// Effect stacks
// ---------------------------------------------------------------------------------------------

/** An item that carries an effect stack. */
export type EffectsItem = VisualItem | AudioItem;

export function newEffect(type: string, params?: Params): Effect {
  const def = effectDef(type);
  return { id: createId('fx'), type, enabled: true, scope: 'all', params: { ...(def ? defaultParams(def.params) : {}), ...params } };
}

export function addEffect<T extends EffectsItem>(item: T, effect: Effect, index?: number): T {
  // Some effects a clip holds only once: adding one again switches the one it has back on.
  const had = effectDef(effect.type)?.single ? item.effects.find((e) => e.type === effect.type) : undefined;
  if (had) return updateEffect(item, had.id, (e) => ({ ...e, enabled: true }));
  const effects = [...item.effects];
  effects.splice(index ?? (isColourTool(effect.type) ? colourPlace(effects, effect.type) : effects.length), 0, effect);
  return { ...item, effects };
}

/** Colour tools go ahead of the other effects, in the order they work, so filters and effects see the corrected picture. */
function colourPlace(effects: readonly Effect[], type: ColourTool): number {
  const rank = (t: string): number => (isColourTool(t) ? COLOUR_TOOLS.indexOf(t) : COLOUR_TOOLS.length);
  const at = effects.findIndex((e) => rank(e.type) > rank(type));
  return at < 0 ? effects.length : at;
}

export function removeEffect<T extends EffectsItem>(item: T, effectId: string): T {
  const effects = item.effects.filter((e) => e.id !== effectId);
  return { ...item, effects, keyframes: pruneEffectKeyframes(item.keyframes, new Set(effects.map((e) => e.id))) };
}

export function moveEffect<T extends EffectsItem>(item: T, effectId: string, toIndex: number): T {
  const from = item.effects.findIndex((e) => e.id === effectId);
  if (from < 0) return item;
  const effects = [...item.effects];
  const [moved] = effects.splice(from, 1);
  effects.splice(Math.max(0, Math.min(effects.length, toIndex)), 0, moved!);
  return { ...item, effects };
}

export function updateEffect<T extends EffectsItem>(item: T, effectId: string, fn: (e: Effect) => Effect): T {
  return { ...item, effects: item.effects.map((e) => (e.id === effectId ? fn(e) : e)) };
}

/** Replaces an item's stack with copies of `effects` (applying a saved preset). Keyframes are not part of presets. */
export function applyEffectStack<T extends EffectsItem>(
  item: T,
  effects: ReadonlyArray<Pick<Effect, 'type' | 'enabled' | 'params'> & Partial<Pick<Effect, 'scope'>>>,
  append = false,
): T {
  const copies = effects.map((e) => ({
    id: createId('fx'),
    type: e.type,
    enabled: e.enabled,
    scope: e.scope ?? 'all',
    params: { ...e.params },
  }));
  // Where a clip holds only one of something (a colour tool, the blend mode), the preset's own replaces it.
  const single = new Set(copies.filter((c) => effectDef(c.type)?.single).map((c) => c.type));
  const base = append ? { ...item, effects: item.effects.filter((e) => !single.has(e.type)) } : removeAllEffects(item);
  return { ...base, effects: [...base.effects, ...copies] };
}

function removeAllEffects<T extends EffectsItem>(item: T): T {
  return { ...item, effects: [], keyframes: pruneEffectKeyframes(item.keyframes, new Set()) };
}
