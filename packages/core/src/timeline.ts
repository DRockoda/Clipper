import { createId } from './ids';
import { shiftKeyframes } from './keyframes';
import { createTrack, newAudioItem, newVideoItem } from './project';
import type { AudioItem, Item, MediaAsset, Short, SourceItem, Track, VideoItem } from './schema/project';
import type { Micros } from './time';

/**
 * Pure timeline editing operations (SPEC §6.3). Every function takes a Short and returns a new one
 * (unchanged parts are shared), so undo/redo is just keeping old Shorts around.
 *
 * Model: Premiere-style free placement. Clips on one track never overlap; dropping or moving
 * onto occupied space *overwrites* what's underneath (trims/splits it). "Insert" mode pushes
 * later clips right instead. Linked items (a clip's video + audio) move and trim together.
 * Callers pass times already snapped to the frame grid.
 */

/** Media duration lookup: Infinity for stills (any length allowed). */
export type MediaDurationLookup = (mediaId: string) => Micros;

export interface ItemRef {
  item: Item;
  track: Track;
  trackIndex: number;
}

export const itemEnd = (item: Item): Micros => item.start + item.duration;

export const isSourceItem = (item: Item): item is SourceItem => item.type === 'video' || item.type === 'audio';

/** A freeze frame shows one source frame, so its length isn't limited by the media. */
export const isFrozen = (item: Item): boolean => item.type === 'video' && item.freeze;

/** Source time reached at the item's end. */
export const sourceOut = (item: SourceItem): Micros =>
  isFrozen(item) ? item.sourceIn : item.sourceIn + Math.round(item.duration * item.speed);

export function shortDuration(short: Short): Micros {
  let end = 0;
  for (const t of short.tracks) for (const i of t.items) end = Math.max(end, itemEnd(i));
  return end;
}

export function allItems(short: Short): ItemRef[] {
  const out: ItemRef[] = [];
  short.tracks.forEach((track, trackIndex) => track.items.forEach((item) => out.push({ item, track, trackIndex })));
  return out;
}

export function findItem(short: Short, id: string): ItemRef | undefined {
  for (const [trackIndex, track] of short.tracks.entries()) {
    const item = track.items.find((i) => i.id === id);
    if (item) return { item, track, trackIndex };
  }
  return undefined;
}

/** Tracks of one kind, in order (V1, V2, … / A1, A2, …) with their index in `short.tracks`. */
export function tracksOfKind(short: Short, kind: Track['kind']): Array<{ track: Track; index: number }> {
  return short.tracks.flatMap((track, index) => (track.kind === kind ? [{ track, index }] : []));
}

/** Adds the link partners of every id (Alt-click skips this in the UI). */
export function expandLinked(short: Short, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  const groups = new Set<string>();
  for (const ref of allItems(short)) if (out.has(ref.item.id) && ref.item.linkGroupId) groups.add(ref.item.linkGroupId);
  if (groups.size) for (const ref of allItems(short)) if (ref.item.linkGroupId && groups.has(ref.item.linkGroupId)) out.add(ref.item.id);
  return out;
}

export const sortItems = (items: Item[]): Item[] => [...items].sort((a, b) => a.start - b.start);

export function withTracks(short: Short, tracks: Track[]): Short {
  return tracks.every((t, i) => t === short.tracks[i]) && tracks.length === short.tracks.length ? short : { ...short, tracks };
}

/** Moves an item's start edge to `newStart`, keeping its end (adjusts sourceIn; keyframes stay on their picture). */
export function trimStartTo<T extends Item>(item: T, newStart: Micros): T {
  const delta = newStart - item.start;
  const next = { ...item, start: newStart, duration: item.duration - delta, keyframes: shiftKeyframes(item.keyframes, -delta) };
  if (isSourceItem(item) && !isFrozen(item)) (next as SourceItem).sourceIn = Math.max(0, Math.round(item.sourceIn + delta * item.speed));
  return next;
}

/** Splits an item at `time` (must be strictly inside). The right part gets `rightId`. */
export function splitItem<T extends Item>(item: T, time: Micros, rightId: string, rightLink?: string): [T, T] {
  const left = { ...item, duration: time - item.start };
  const right = trimStartTo({ ...item, id: rightId }, time);
  if (rightLink !== undefined) right.linkGroupId = rightLink;
  return [left, right];
}

/**
 * Clears [start, end) on a track: items inside are removed, items crossing an edge are trimmed,
 * an item spanning the whole range is split around it.
 */
export function clearRange(track: Track, start: Micros, end: Micros): Track {
  if (end <= start) return track;
  let changed = false;
  const items: Item[] = [];
  for (const item of track.items) {
    const iEnd = itemEnd(item);
    if (iEnd <= start || item.start >= end) {
      items.push(item);
      continue;
    }
    changed = true;
    if (item.start < start && iEnd > end) {
      const [left, right] = splitItem(item, start, createId('item'));
      items.push(left, trimStartTo(right, end));
    } else if (item.start < start) {
      items.push({ ...item, duration: start - item.start });
    } else if (iEnd > end) {
      items.push(trimStartTo(item, end));
    }
    // fully inside: dropped
  }
  return changed ? { ...track, items: sortItems(items) } : track;
}

/** Shifts everything at or after `at` right by `amount` on unlocked tracks, splitting clips that span `at`. */
export function rippleInsertSpace(short: Short, at: Micros, amount: Micros): Short {
  const splitLinks = new Map<string, string>();
  const tracks = short.tracks.map((track) => {
    if (track.locked) return track;
    let changed = false;
    const items: Item[] = [];
    for (const item of track.items) {
      if (item.start >= at) {
        items.push({ ...item, start: item.start + amount });
        changed = true;
      } else if (itemEnd(item) > at) {
        let link: string | undefined;
        if (item.linkGroupId) {
          link = splitLinks.get(item.linkGroupId) ?? createId('link');
          splitLinks.set(item.linkGroupId, link);
        }
        const [left, right] = splitItem(item, at, createId('item'), link);
        items.push(left, { ...right, start: right.start + amount });
        changed = true;
      } else items.push(item);
    }
    return changed ? { ...track, items: sortItems(items) } : track;
  });
  return withTracks(short, tracks);
}

/**
 * Where a clip's picture or sound goes: a track (index into short.tracks), `'new'` for a new track of its kind (a new top
 * layer for video, a new row after the others for audio), `'free'` for the first track of its kind with nothing in the
 * way (a new one if there is none), or `'none'` to leave that part out.
 */
export type TrackTarget = number | 'new' | 'free' | 'none';

export interface InsertClipOptions {
  media: MediaAsset;
  sourceIn: Micros;
  sourceOut: Micros;
  at: Micros;
  /** Defaults to the first video / audio track. */
  videoTrackIndex?: TrackTarget;
  audioTrackIndex?: TrackTarget;
  mode?: 'overwrite' | 'insert';
}

/** Whether nothing on the track is in `[start, end)` and it can take clips. */
export function trackIsFree(track: Track, start: Micros, end: Micros): boolean {
  return !track.locked && track.items.every((i) => itemEnd(i) <= start || i.start >= end);
}

/** Places a source range on the timeline: linked video + audio items as the media has them. */
export function insertClip(short: Short, opts: InsertClipOptions): { short: Short; ids: string[] } {
  const duration = opts.sourceOut - opts.sourceIn;
  if (duration <= 0) return { short, ids: [] };
  const hasPicture = opts.media.hasVideo || opts.media.kind === 'image';
  const videoWish = opts.videoTrackIndex ?? tracksOfKind(short, 'video')[0]?.index;
  const audioWish = opts.audioTrackIndex ?? tracksOfKind(short, 'audio')[0]?.index;
  const wantVideo = hasPicture && videoWish !== undefined && videoWish !== 'none';
  const wantAudio = opts.media.hasAudio && audioWish !== undefined && audioWish !== 'none';
  const link = wantVideo && wantAudio ? createId('link') : undefined;
  const base = { start: opts.at, duration, linkGroupId: link, mediaId: opts.media.id, sourceIn: opts.sourceIn, speed: 1 };

  let next = opts.mode === 'insert' ? rippleInsertSpace(short, opts.at, duration) : short;
  const tracks = [...next.tracks];
  const ids: string[] = [];
  let videoIdx: number | undefined;
  let audioIdx: number | undefined;
  const addTrackOf = (kind: Track['kind']): number => {
    const name = `${kind === 'video' ? 'V' : 'A'}${tracks.filter((t) => t.kind === kind).length + 1}`;
    // A new picture layer goes on top of the others; a new sound row after them.
    const at = kind === 'video' ? tracks.map((t) => t.kind).lastIndexOf('video') + 1 : tracks.length;
    tracks.splice(at, 0, createTrack(kind, name));
    // Tracks after the new one move along by one.
    if (videoIdx !== undefined && videoIdx >= at) videoIdx++;
    if (audioIdx !== undefined && audioIdx >= at) audioIdx++;
    return at;
  };
  const end = opts.at + duration;
  if (wantVideo && typeof videoWish === 'number') videoIdx = videoWish;
  if (wantAudio && typeof audioWish === 'number') audioIdx = audioWish;
  if (wantVideo && videoIdx === undefined) {
    if (videoWish === 'free') {
      const found = tracks.findIndex((t) => t.kind === 'video' && trackIsFree(t, opts.at, end));
      if (found >= 0) videoIdx = found;
    }
    videoIdx ??= addTrackOf('video');
  }
  if (wantAudio && audioIdx === undefined) {
    if (audioWish === 'free') {
      const found = tracks.findIndex((t) => t.kind === 'audio' && trackIsFree(t, opts.at, end));
      if (found >= 0) audioIdx = found;
    }
    audioIdx ??= addTrackOf('audio');
  }
  const place = (index: number, item: Item): void => {
    const cleared = clearRange(tracks[index]!, item.start, itemEnd(item));
    tracks[index] = { ...cleared, items: sortItems([...cleared.items, item]) };
    ids.push(item.id);
  };
  if (wantVideo && videoIdx !== undefined) place(videoIdx, newVideoItem(base));
  if (wantAudio && audioIdx !== undefined) place(audioIdx, newAudioItem(base));
  next = withTracks(next, tracks);
  return { short: next, ids };
}

/** A new empty track: on top of the other pictures (video) or after the other sounds (audio). */
export function addTrackOfKind(short: Short, kind: Track['kind']): Short {
  const n = tracksOfKind(short, kind).length + 1;
  const tracks = [...short.tracks];
  const at = kind === 'video' ? tracks.map((t) => t.kind).lastIndexOf('video') + 1 : tracks.length;
  tracks.splice(at, 0, createTrack(kind, `${kind === 'video' ? 'V' : 'A'}${n}`));
  return withTracks(short, tracks);
}

/** Lowest delta (≤ 0) keeping every listed item at or after 0. */
function clampLeft(items: Item[], delta: Micros): Micros {
  const minStart = Math.min(...items.map((i) => i.start));
  return Math.max(delta, -minStart);
}

/**
 * Moves items by `delta` in time and by `trackDelta` lanes within their own kind (video items
 * among video tracks, audio among audio). Overwrites whatever sits at the destination.
 */
export function moveItems(
  short: Short,
  ids: Iterable<string>,
  delta: Micros,
  trackDelta: { video: number; audio: number } = { video: 0, audio: 0 },
): Short {
  const idSet = new Set(ids);
  const moving = allItems(short).filter((r) => idSet.has(r.item.id) && !r.track.locked);
  if (!moving.length) return short;
  delta = clampLeft(
    moving.map((m) => m.item),
    delta,
  );
  const lanes = { video: tracksOfKind(short, 'video'), audio: tracksOfKind(short, 'audio') };

  // Destination track for each moving item; refuse lane changes into locked tracks.
  const dest = new Map<string, number>();
  for (const m of moving) {
    const kindLanes = lanes[m.track.kind];
    const lane = kindLanes.findIndex((l) => l.index === m.trackIndex);
    const target = kindLanes[Math.min(kindLanes.length - 1, Math.max(0, lane + trackDelta[m.track.kind]))]!;
    dest.set(m.item.id, target.track.locked ? m.trackIndex : target.index);
  }
  if (delta === 0 && moving.every((m) => dest.get(m.item.id) === m.trackIndex)) return short;

  let tracks = short.tracks.map((t) =>
    t.items.some((i) => idSet.has(i.id)) && !t.locked ? { ...t, items: t.items.filter((i) => !idSet.has(i.id)) } : t,
  );
  for (const m of moving) {
    const index = dest.get(m.item.id)!;
    const moved = { ...m.item, start: m.item.start + delta };
    const cleared = clearRange(tracks[index]!, moved.start, itemEnd(moved));
    tracks = tracks.map((t, i) => (i === index ? { ...cleared, items: sortItems([...cleared.items, moved]) } : t));
  }
  return withTracks(short, tracks);
}

const MIN_DURATION = 1;

/**
 * Trims the start or end edge of an item (and, unless `solo`, its linked partners) by `delta`.
 * Clamped by the source media, neighbouring clips and a minimum length of `minDuration`.
 * Returns the delta actually applied too.
 */
export function trimItem(
  short: Short,
  id: string,
  edge: 'start' | 'end',
  delta: Micros,
  mediaDuration: MediaDurationLookup,
  options: { minDuration?: Micros; solo?: boolean } = {},
): { short: Short; applied: Micros } {
  const minDur = Math.max(MIN_DURATION, Math.ceil(options.minDuration ?? MIN_DURATION));
  const ids = options.solo ? new Set([id]) : expandLinked(short, [id]);
  const refs = allItems(short).filter((r) => ids.has(r.item.id) && !r.track.locked);
  if (!refs.length) return { short, applied: 0 };
  let lo = -Infinity;
  let hi = Infinity;
  for (const { item, track } of refs) {
    const others = track.items.filter((i) => i.id !== item.id);
    if (edge === 'start') {
      const prevEnd = Math.max(0, ...others.filter((o) => itemEnd(o) <= item.start).map(itemEnd));
      lo = Math.max(lo, prevEnd - item.start);
      if (isSourceItem(item) && !isFrozen(item)) lo = Math.max(lo, -Math.floor(item.sourceIn / item.speed));
      hi = Math.min(hi, item.duration - minDur);
    } else {
      const nextStart = Math.min(Infinity, ...others.filter((o) => o.start >= itemEnd(item)).map((o) => o.start));
      hi = Math.min(hi, nextStart - itemEnd(item));
      if (isSourceItem(item) && !isFrozen(item)) {
        const total = mediaDuration(item.mediaId);
        if (Number.isFinite(total)) hi = Math.min(hi, Math.floor((total - item.sourceIn) / item.speed) - item.duration);
      }
      lo = Math.max(lo, minDur - item.duration);
    }
  }
  const applied = Math.min(hi, Math.max(lo, delta));
  if (applied === 0 || lo > hi) return { short, applied: 0 };
  const tracks = short.tracks.map((track) => {
    if (!track.items.some((i) => ids.has(i.id)) || track.locked) return track;
    return {
      ...track,
      items: track.items.map((i) => {
        if (!ids.has(i.id)) return i;
        return edge === 'start' ? trimStartTo(i, i.start + applied) : { ...i, duration: i.duration + applied };
      }),
    };
  });
  return { short: withTracks(short, tracks), applied };
}

/** Splits items under `time` (Ctrl+K / razor). Only `ids` if given, else every unlocked track. */
export function splitAt(short: Short, time: Micros, ids?: Iterable<string>): { short: Short; rightIds: string[] } {
  const only = ids ? new Set(ids) : null;
  const links = new Map<string, string>();
  const rightIds: string[] = [];
  const tracks = short.tracks.map((track) => {
    if (track.locked) return track;
    let changed = false;
    const items = track.items.flatMap((item) => {
      if ((only && !only.has(item.id)) || time <= item.start || time >= itemEnd(item)) return [item];
      let link: string | undefined;
      if (item.linkGroupId) {
        link = links.get(item.linkGroupId) ?? createId('link');
        links.set(item.linkGroupId, link);
      }
      const [left, right] = splitItem(item, time, createId('item'), link);
      rightIds.push(right.id);
      changed = true;
      return [left, right];
    });
    return changed ? { ...track, items } : track;
  });
  return { short: withTracks(short, tracks), rightIds };
}

export function removeItems(short: Short, ids: Iterable<string>): Short {
  const idSet = new Set(ids);
  const tracks = short.tracks.map((t) =>
    t.locked || !t.items.some((i) => idSet.has(i.id)) ? t : { ...t, items: t.items.filter((i) => !idSet.has(i.id)) },
  );
  return withTracks(short, tracks);
}

/** Merges overlapping/touching ranges. */
function mergeRanges(ranges: Array<[Micros, Micros]>): Array<[Micros, Micros]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: Array<[Micros, Micros]> = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Removes `ranges` of time from every unlocked track, shifting later items left. */
function removeTime(short: Short, ranges: Array<[Micros, Micros]>): Short {
  const merged = mergeRanges(ranges);
  const shiftFor = (t: Micros): Micros => merged.filter(([, e]) => e <= t).reduce((sum, [s, e]) => sum + (e - s), 0);
  const tracks = short.tracks.map((track) => {
    if (track.locked) return track;
    let changed = false;
    const items = track.items.map((item) => {
      const shift = shiftFor(item.start);
      if (!shift) return item;
      changed = true;
      return { ...item, start: item.start - shift };
    });
    return changed ? { ...track, items } : track;
  });
  return withTracks(short, tracks);
}

/** True when no item on an unlocked track overlaps any of the ranges. */
function rangesEmpty(short: Short, ranges: Array<[Micros, Micros]>): boolean {
  return short.tracks.every((t) => t.locked || t.items.every((i) => ranges.every(([s, e]) => itemEnd(i) <= s || i.start >= e)));
}

/**
 * Shift+Delete: removes the items and closes the gap they leave. When the gap is empty on every
 * unlocked track, all tracks shift together (keeps sync); otherwise only the affected tracks do.
 */
export function rippleDelete(short: Short, ids: Iterable<string>): Short {
  const idSet = new Set(ids);
  const deleted = allItems(short).filter((r) => idSet.has(r.item.id) && !r.track.locked);
  if (!deleted.length) return short;
  const removed = removeItems(short, idSet);
  const ranges = deleted.map((d) => [d.item.start, itemEnd(d.item)] as [Micros, Micros]);
  if (rangesEmpty(removed, mergeRanges(ranges))) return removeTime(removed, ranges);

  // Per-track ripple.
  const tracks = removed.tracks.map((track, index) => {
    const own = mergeRanges(deleted.filter((d) => d.trackIndex === index).map((d) => [d.item.start, itemEnd(d.item)] as [Micros, Micros]));
    if (!own.length) return track;
    return {
      ...track,
      items: track.items.map((i) => {
        const shift = own.filter(([, e]) => e <= i.start).reduce((sum, [s, e]) => sum + (e - s), 0);
        return shift ? { ...i, start: i.start - shift } : i;
      }),
    };
  });
  return withTracks(removed, tracks);
}

/** Removes stretches of time where no unlocked track has anything (keeps tracks in sync). */
export function closeGaps(short: Short): Short {
  const busy = mergeRanges(
    short.tracks.filter((t) => !t.locked).flatMap((t) => t.items.map((i) => [i.start, itemEnd(i)] as [Micros, Micros])),
  );
  const gaps: Array<[Micros, Micros]> = [];
  let cursor = 0;
  for (const [s, e] of busy) {
    if (s > cursor) gaps.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  return gaps.length ? removeTime(short, gaps) : short;
}

export function linkItems(short: Short, ids: Iterable<string>): Short {
  const idSet = new Set(ids);
  if (idSet.size < 2) return short;
  const group = createId('link');
  return mapItems(short, (i) => (idSet.has(i.id) ? { ...i, linkGroupId: group } : i));
}

/** Unlinks the items' whole groups. */
export function unlinkItems(short: Short, ids: Iterable<string>): Short {
  const all = expandLinked(short, ids);
  return mapItems(short, (i) => {
    if (!all.has(i.id) || !i.linkGroupId) return i;
    const { linkGroupId: _drop, ...rest } = i;
    return rest as Item;
  });
}

/** True when any item is linked to something. */
export function hasLinks(short: Short, ids: Iterable<string>): boolean {
  const idSet = new Set(ids);
  return allItems(short).some((r) => idSet.has(r.item.id) && r.item.linkGroupId);
}

export function mapItems(short: Short, fn: (item: Item, track: Track) => Item): Short {
  const tracks = short.tracks.map((track) => {
    let changed = false;
    const items = track.items.map((i) => {
      const next = fn(i, track);
      if (next !== i) changed = true;
      return next;
    });
    return changed ? { ...track, items } : track;
  });
  return withTracks(short, tracks);
}

export function updateItem<T extends Item>(short: Short, id: string, fn: (item: T) => T): Short {
  return mapItems(short, (i) => (i.id === id ? fn(i as T) : i));
}

// ---------------------------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------------------------

export interface ClipboardData {
  items: Array<{ item: Item; kind: Track['kind']; lane: number }>;
}

/** Copies items with their lane (track position within its kind) and relative timing. */
export function copyItems(short: Short, ids: Iterable<string>): ClipboardData | null {
  const idSet = new Set(ids);
  const lanes = { video: tracksOfKind(short, 'video'), audio: tracksOfKind(short, 'audio') };
  const picked = allItems(short).filter((r) => idSet.has(r.item.id));
  if (!picked.length) return null;
  const minStart = Math.min(...picked.map((p) => p.item.start));
  const minLane = { video: Infinity, audio: Infinity };
  const items = picked.map((p) => {
    const lane = lanes[p.track.kind].findIndex((l) => l.index === p.trackIndex);
    minLane[p.track.kind] = Math.min(minLane[p.track.kind], lane);
    return { item: { ...p.item, start: p.item.start - minStart }, kind: p.track.kind, lane };
  });
  return { items: items.map((i) => ({ ...i, lane: i.lane - minLane[i.kind] })) };
}

/** Pastes at `at` (overwrite), starting from lane 0 of each kind unless given. Fresh ids and link groups. */
export function pasteItems(
  short: Short,
  data: ClipboardData,
  at: Micros,
  baseLane: { video: number; audio: number } = { video: 0, audio: 0 },
): { short: Short; ids: string[] } {
  const lanes = { video: tracksOfKind(short, 'video'), audio: tracksOfKind(short, 'audio') };
  const linkMap = new Map<string, string>();
  const tracks = [...short.tracks];
  const ids: string[] = [];
  for (const entry of data.items) {
    const kindLanes = lanes[entry.kind];
    if (!kindLanes.length) continue;
    const target = kindLanes[Math.min(kindLanes.length - 1, baseLane[entry.kind] + entry.lane)]!;
    if (target.track.locked) continue;
    let link: string | undefined;
    if (entry.item.linkGroupId) {
      link = linkMap.get(entry.item.linkGroupId) ?? createId('link');
      linkMap.set(entry.item.linkGroupId, link);
    }
    const item = { ...entry.item, id: createId('item'), start: entry.item.start + at, linkGroupId: link };
    const cleared = clearRange(tracks[target.index]!, item.start, itemEnd(item));
    tracks[target.index] = { ...cleared, items: sortItems([...cleared.items, item]) };
    ids.push(item.id);
  }
  return { short: withTracks(short, tracks), ids };
}

// ---------------------------------------------------------------------------------------------
// Snapping
// ---------------------------------------------------------------------------------------------

export interface SnapTarget {
  time: Micros;
  kind: 'playhead' | 'edge' | 'marker' | 'start';
}

export function snapTargets(short: Short, options: { playhead?: Micros; exclude?: Set<string> } = {}): SnapTarget[] {
  const out: SnapTarget[] = [{ time: 0, kind: 'start' }];
  if (options.playhead !== undefined) out.push({ time: options.playhead, kind: 'playhead' });
  for (const m of short.markers) out.push({ time: m.time, kind: 'marker' });
  for (const t of short.tracks)
    for (const i of t.items) {
      if (options.exclude?.has(i.id)) continue;
      out.push({ time: i.start, kind: 'edge' }, { time: itemEnd(i), kind: 'edge' });
    }
  return out;
}

/** Nearest target within `threshold` of any of `edges` (e.g. a moving clip's start and end). */
export function snapDelta(edges: Micros[], targets: SnapTarget[], threshold: Micros): { delta: Micros; target: SnapTarget } | null {
  let best: { delta: Micros; target: SnapTarget } | null = null;
  for (const edge of edges)
    for (const target of targets) {
      const d = target.time - edge;
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, target };
    }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Evaluation: what plays at a time
// ---------------------------------------------------------------------------------------------

export interface ActiveVisual {
  item: VideoItem;
  trackIndex: number;
  /** Time in the source, microseconds. */
  sourceTime: Micros;
}

/** Visible video items at `time`, bottom (V1) to top. */
export function activeVisuals(short: Short, time: Micros): ActiveVisual[] {
  const out: ActiveVisual[] = [];
  short.tracks.forEach((track, trackIndex) => {
    if (track.kind !== 'video' || track.hidden) return;
    for (const item of track.items) {
      if (item.type !== 'video' || time < item.start || time >= itemEnd(item)) continue;
      out.push({ item, trackIndex, sourceTime: Math.round(item.sourceIn + (time - item.start) * item.speed) });
    }
  });
  return out;
}

export interface AudioSegment {
  item: AudioItem;
  trackIndex: number;
}

/** Audible audio items overlapping [from, to), honouring mute/solo-less v0.1 track flags. */
export function audioSegments(short: Short, from: Micros, to: Micros): AudioSegment[] {
  const out: AudioSegment[] = [];
  short.tracks.forEach((track, trackIndex) => {
    if (track.kind !== 'audio' || track.muted) return;
    for (const item of track.items) if (item.type === 'audio' && item.start < to && itemEnd(item) > from) out.push({ item, trackIndex });
  });
  return out;
}

/** Items whose ranges are hit by [from, to) on a lane — for box selection. */
export function itemsInBox(short: Short, from: Micros, to: Micros, trackIndexes: Set<number>): string[] {
  return allItems(short)
    .filter((r) => trackIndexes.has(r.trackIndex) && r.item.start < to && itemEnd(r.item) > from)
    .map((r) => r.item.id);
}

/** Transitions whose two clips are both still on the track. */
function keepTransitions(track: Track, items: Item[]): Track['transitions'] {
  const ids = new Set(items.map((i) => i.id));
  return track.transitions.filter((t) => ids.has(t.fromId) && ids.has(t.toId)); // an edge's two ids are the same clip
}

/**
 * The short's end anchor: cuts the short off at `end`. Everything after it goes and clips that cross it are shortened.
 * Applies to every track, locked or not, because the short has one length.
 */
export function trimShortEnd(short: Short, end: Micros): Short {
  const cut = Math.max(1, Math.round(end));
  if (shortDuration(short) <= cut) return short;
  const tracks = short.tracks.map((track) => {
    if (!track.items.some((i) => itemEnd(i) > cut)) return track;
    const items = track.items.filter((i) => i.start < cut).map((i) => (itemEnd(i) > cut ? { ...i, duration: cut - i.start } : i));
    return { ...track, items, transitions: keepTransitions(track, items) };
  });
  return { ...short, tracks, markers: short.markers.filter((m) => m.time <= cut) };
}

/**
 * The short's start anchor: drops everything before `start` and moves what is left back to time 0. Clips that cross
 * `start` lose their beginning (their source position moves on with it).
 */
export function trimShortStart(short: Short, start: Micros): Short {
  const cut = Math.round(start);
  if (cut <= 0 || cut >= shortDuration(short)) return short;
  const tracks = short.tracks.map((track) => {
    const items = track.items
      .filter((i) => itemEnd(i) > cut)
      .map((i) => {
        const trimmed = i.start < cut ? trimStartTo(i, cut) : i;
        return { ...trimmed, start: trimmed.start - cut };
      });
    return { ...track, items, transitions: keepTransitions(track, items) };
  });
  return { ...short, tracks, markers: short.markers.filter((m) => m.time >= cut).map((m) => ({ ...m, time: m.time - cut })) };
}

/** The part of the short between its anchors: all of it unless a range was set (kept inside the short). */
export function shortRange(short: Short): { start: Micros; end: Micros } {
  const total = shortDuration(short);
  const r = short.range;
  if (!r) return { start: 0, end: total };
  const end = Math.min(total, Math.max(1, r.end));
  return { start: Math.min(Math.max(0, r.start), Math.max(0, end - 1)), end };
}

/** True when the anchors cut something off (the range is smaller than the short). */
export function hasRange(short: Short): boolean {
  const r = shortRange(short);
  return r.start > 0 || r.end < shortDuration(short);
}

/** Sets the range; a range that is the whole short is removed. Nothing on the timeline is touched. */
export function withRange(short: Short, start: Micros, end: Micros): Short {
  const total = shortDuration(short);
  const s = Math.max(0, Math.min(Math.round(start), total - 1));
  const e = Math.max(s + 1, Math.min(Math.round(end), total));
  const { range: _old, ...rest } = short;
  void _old;
  return s <= 0 && e >= total ? rest : { ...rest, range: { start: s, end: e } };
}

/** The short as it is exported when only the part between the anchors is wanted: everything outside is cut off. */
export function cropToRange(short: Short): Short {
  const { start, end } = shortRange(short);
  const { range: _gone, ...rest } = short;
  void _gone;
  return trimShortStart(trimShortEnd(rest, end), start);
}

// ---------------------------------------------------------------------------------------------
// Shorts inside shorts
// ---------------------------------------------------------------------------------------------

/** Copies of tracks with new ids all through (rows, clips, transitions, linked groups), so a copy can sit beside the original. */
export function freshTracks(tracks: Track[]): Track[] {
  const links = new Map<string, string>();
  return tracks.map((track) => {
    const ids = new Map<string, string>();
    const items = track.items.map((item) => {
      const id = createId('item');
      ids.set(item.id, id);
      let link: string | undefined;
      if (item.linkGroupId) {
        link = links.get(item.linkGroupId) ?? createId('link');
        links.set(item.linkGroupId, link);
      }
      return { ...item, id, linkGroupId: link };
    });
    const transitions = track.transitions.flatMap((t) => {
      const fromId = ids.get(t.fromId);
      const toId = ids.get(t.toId);
      return fromId && toId ? [{ ...t, id: createId('trn'), fromId, toId }] : [];
    });
    return { ...track, id: createId('trk'), items, transitions };
  });
}

/**
 * Puts a copy of `source` into `target` from time `at`, with its clips, effects, transitions and layers as they are.
 * Each row of the source goes on a free row of the same kind, or on a new one; nothing already in `target` is touched.
 */
export function placeShort(target: Short, source: Short, at: Micros): { short: Short; ids: string[] } {
  const tracks = [...target.tracks];
  const used = new Set<string>();
  const ids: string[] = [];
  for (const row of freshTracks(source.tracks)) {
    if (!row.items.length) continue;
    const items = row.items.map((i) => ({ ...i, start: i.start + at }));
    const from = Math.min(...items.map((i) => i.start));
    const to = Math.max(...items.map(itemEnd));
    let index = tracks.findIndex(
      (t) => t.kind === row.kind && !t.locked && !used.has(t.id) && t.items.every((i) => itemEnd(i) <= from || i.start >= to),
    );
    if (index < 0) {
      const n = tracks.filter((t) => t.kind === row.kind).length + 1;
      const made = createTrack(row.kind, `${row.kind === 'video' ? 'V' : 'A'}${n}`);
      // A new layer goes on top of the others; a new sound row goes at the bottom.
      index = row.kind === 'video' ? tracks.map((t) => t.kind).lastIndexOf('video') + 1 : tracks.length;
      tracks.splice(index, 0, made);
    }
    const host = tracks[index]!;
    used.add(host.id);
    tracks[index] = { ...host, items: sortItems([...host.items, ...items]), transitions: [...host.transitions, ...row.transitions] };
    ids.push(...items.map((i) => i.id));
  }
  return { short: withTracks(target, tracks), ids };
}
