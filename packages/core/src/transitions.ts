import { createId } from './ids';
import type { Item, Params, Short, Track, Transition } from './schema/project';
import type { Micros } from './time';
import { itemEnd, withTracks } from './timeline';

/**
 * Transitions sit on a cut: two items of one track where the first ends exactly where the second
 * starts (SPEC §6.3, §6.8). They are stored on the track and re-checked after every edit
 * (`normalizeTransitions`), so moving a clip away from a cut simply drops its transition.
 */

export interface Cut {
  trackIndex: number;
  from: Item;
  to: Item;
  /** Where the first item ends and the second starts (for a free edge: the start or end of the clip). */
  time: Micros;
  /**
   * Set for the free start ('in') or end ('out') of a clip, where no other clip touches it: a transition there fades the clip
   * in from nothing or out to nothing, and `from` and `to` are both that clip.
   */
  edge?: 'in' | 'out';
}

/** Abutting pairs on a track, in time order. */
export function cutsOnTrack(track: Track, trackIndex: number): Cut[] {
  const items = [...track.items].sort((a, b) => a.start - b.start);
  const out: Cut[] = [];
  for (let i = 1; i < items.length; i++) {
    const from = items[i - 1]!;
    const to = items[i]!;
    if (itemEnd(from) === to.start) out.push({ trackIndex, from, to, time: to.start });
  }
  return out;
}

/** The free starts and ends of clips on a track (where no other clip touches them), in time order. */
export function edgesOnTrack(track: Track, trackIndex: number): Cut[] {
  const out: Cut[] = [];
  for (const item of [...track.items].sort((a, b) => a.start - b.start)) {
    if (!track.items.some((i) => i !== item && itemEnd(i) === item.start))
      out.push({ trackIndex, from: item, to: item, time: item.start, edge: 'in' });
    if (!track.items.some((i) => i !== item && i.start === itemEnd(item)))
      out.push({ trackIndex, from: item, to: item, time: itemEnd(item), edge: 'out' });
  }
  return out;
}

/**
 * The cut closest to `time` on a track, if any is within `maxDistance`: a cut between two clips, or the free start or end of a clip
 * (a cut wins a tie).
 */
export function nearestCut(short: Short, trackIndex: number, time: Micros, maxDistance = Infinity): Cut | null {
  const track = short.tracks[trackIndex];
  if (!track) return null;
  let best: Cut | null = null;
  for (const cut of [...cutsOnTrack(track, trackIndex), ...edgesOnTrack(track, trackIndex)]) {
    const d = Math.abs(cut.time - time);
    if (d <= maxDistance && (!best || d < Math.abs(best.time - time))) best = cut;
  }
  return best;
}

/** The time a transition is anchored to: its cut, or the start or end of the clip it fades. */
export function transitionAnchor(track: Track, t: Pick<Transition, 'toId' | 'fromId' | 'edge'>): Micros | null {
  if (t.edge === 'out') {
    const from = track.items.find((i) => i.id === t.fromId);
    return from ? itemEnd(from) : null;
  }
  return track.items.find((i) => i.id === t.toId)?.start ?? null;
}

/** Timeline range a transition covers. */
export function transitionWindow(t: Pick<Transition, 'duration' | 'alignment'>, cutTime: Micros): { start: Micros; end: Micros } {
  if (t.alignment === 'start') return { start: cutTime, end: cutTime + t.duration };
  if (t.alignment === 'end') return { start: cutTime - t.duration, end: cutTime };
  const half = Math.floor(t.duration / 2);
  return { start: cutTime - half, end: cutTime - half + t.duration };
}

/**
 * Longest transition a cut allows. Each side may use at most half of its clip, so transitions at
 * both ends of a short clip never overlap.
 */
export function maxTransitionDuration(from: Item, to: Item, alignment: Transition['alignment']): Micros {
  if (alignment === 'start') return Math.floor(to.duration / 2);
  if (alignment === 'end') return Math.floor(from.duration / 2);
  return Math.min(from.duration, to.duration);
}

/** Re-resolves every transition against the current items: re-points `fromId`, clamps durations, drops stale ones. */
export function normalizeTransitions(short: Short): Short {
  const tracks = short.tracks.map((track) => {
    if (!track.transitions.length) return track;
    const byId = new Map(track.items.map((i) => [i.id, i]));
    const seen = new Set<string>();
    let changed = false;
    const transitions: Transition[] = [];
    for (const t of track.transitions) {
      const to = byId.get(t.toId);
      let from: Item | undefined;
      let alignment = t.alignment;
      if (t.edge && to) {
        // On the free start or end of a clip; it goes when another clip is put against that edge.
        from = t.fromId === t.toId ? to : undefined;
        const touched = track.items.some((i) => i !== to && (t.edge === 'in' ? itemEnd(i) === to.start : i.start === itemEnd(to)));
        if (touched) from = undefined;
        alignment = t.edge === 'in' ? 'start' : 'end';
      } else from = to ? track.items.find((i) => i !== to && itemEnd(i) === to.start) : undefined;
      const key = `${t.edge ?? 'cut'}:${t.toId}`;
      if (!to || !from || seen.has(key)) {
        changed = true;
        continue;
      }
      seen.add(key);
      const max = maxTransitionDuration(from, to, alignment);
      if (max <= 0) {
        changed = true;
        continue;
      }
      // Whole microseconds, like every time in a project (a drag snapped to a 30 fps frame isn't).
      const duration = Math.round(Math.min(t.duration, max));
      if (from.id !== t.fromId || duration !== t.duration || alignment !== t.alignment) {
        changed = true;
        transitions.push({ ...t, fromId: from.id, duration, alignment });
      } else transitions.push(t);
    }
    return changed ? { ...track, transitions } : track;
  });
  return withTracks(short, tracks);
}

export interface TransitionRef {
  transition: Transition;
  track: Track;
  trackIndex: number;
}

export function findTransition(short: Short, id: string): TransitionRef | undefined {
  for (const [trackIndex, track] of short.tracks.entries()) {
    const transition = track.transitions.find((t) => t.id === id);
    if (transition) return { transition, track, trackIndex };
  }
  return undefined;
}

/** The transition on the cut into `toId` (or out of `fromId`). */
export function transitionAtCut(track: Track, cut: Pick<Cut, 'to' | 'edge'>): Transition | undefined {
  return track.transitions.find((t) => t.toId === cut.to.id && t.edge === cut.edge);
}

/** Adds (or replaces) the transition on a cut. Returns its id, or null if the cut is too short for one. */
export function addTransition(
  short: Short,
  cut: Cut,
  type: string,
  duration: Micros,
  options: { params?: Params; alignment?: Transition['alignment'] } = {},
): { short: Short; id: string | null } {
  const track = short.tracks[cut.trackIndex];
  if (!track) return { short, id: null };
  // A free edge has one fixed place: it starts at the clip's start, or ends at its end.
  const alignment = cut.edge === 'in' ? 'start' : cut.edge === 'out' ? 'end' : (options.alignment ?? 'center');
  const max = maxTransitionDuration(cut.from, cut.to, alignment);
  if (max <= 0) return { short, id: null };
  const id = createId('tr');
  const transition: Transition = {
    id,
    type,
    fromId: cut.from.id,
    toId: cut.to.id,
    duration: Math.round(Math.min(duration, max)),
    alignment,
    ...(cut.edge ? { edge: cut.edge } : {}),
    params: options.params ?? {},
  };
  const tracks = [...short.tracks];
  tracks[cut.trackIndex] = {
    ...track,
    transitions: [...track.transitions.filter((t) => !(t.toId === cut.to.id && t.edge === cut.edge)), transition],
  };
  return { short: withTracks(short, tracks), id };
}

export function updateTransition(short: Short, id: string, fn: (t: Transition) => Transition): Short {
  const ref = findTransition(short, id);
  if (!ref) return short;
  const tracks = [...short.tracks];
  tracks[ref.trackIndex] = { ...ref.track, transitions: ref.track.transitions.map((t) => (t.id === id ? fn(t) : t)) };
  return normalizeTransitions(withTracks(short, tracks));
}

export function removeTransitions(short: Short, ids: Iterable<string>): Short {
  const drop = new Set(ids);
  const tracks = short.tracks.map((track) =>
    track.transitions.some((t) => drop.has(t.id)) ? { ...track, transitions: track.transitions.filter((t) => !drop.has(t.id)) } : track,
  );
  return withTracks(short, tracks);
}

/** Every transition with its cut time and window, for drawing on the timeline. */
export function transitionSpans(short: Short): Array<TransitionRef & { cut: Micros; start: Micros; end: Micros }> {
  const out: Array<TransitionRef & { cut: Micros; start: Micros; end: Micros }> = [];
  short.tracks.forEach((track, trackIndex) => {
    for (const transition of track.transitions) {
      const at = transitionAnchor(track, transition);
      if (at === null) continue;
      out.push({ transition, track, trackIndex, cut: at, ...transitionWindow(transition, at) });
    }
  });
  return out;
}
