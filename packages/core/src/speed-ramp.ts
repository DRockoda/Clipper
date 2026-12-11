import { setSpeed } from './edits';
import type { Short } from './schema/project';
import type { Micros } from './time';
import { findItem, splitAt } from './timeline';

/**
 * Speed ramps ("velocity"): the clip is cut into equal pieces of its footage and each is given its own speed, following a
 * curve. The pieces are ordinary clips, so every other control still works on them and one undo puts the clip back.
 */

export interface SpeedRamp {
  id: string;
  name: string;
  description: string;
  /** Speed multipliers from the start of the clip to its end. */
  curve: readonly number[];
}

export const SPEED_RAMPS: readonly SpeedRamp[] = [
  {
    id: 'montage',
    name: 'Montage',
    description: 'Quick, slow, quick, slow, quick.',
    curve: [1.6, 2.2, 0.7, 0.5, 1.8, 2.2, 0.7, 0.5, 1.6, 2],
  },
  {
    id: 'hero',
    name: 'Hero moment',
    description: 'Slows right down in the middle.',
    curve: [1.6, 1.8, 1.4, 0.6, 0.35, 0.35, 0.6, 1.4, 1.8, 1.6],
  },
  {
    id: 'bullet',
    name: 'Bullet time',
    description: 'Very fast, then very slow, then very fast.',
    curve: [3, 3, 2, 0.5, 0.2, 0.2, 0.5, 2, 3, 3],
  },
  { id: 'jumpy', name: 'Jumpy', description: 'Jumps between normal and fast.', curve: [1, 3, 1, 3, 1, 3, 1, 3, 1, 3] },
  { id: 'fast-in', name: 'Fast in', description: 'Starts fast and settles.', curve: [3, 2.8, 2.4, 2, 1.6, 1.3, 1.1, 1, 1, 1] },
  { id: 'fast-out', name: 'Fast out', description: 'Ends in a rush.', curve: [1, 1, 1, 1.1, 1.3, 1.6, 2, 2.4, 2.8, 3] },
];

/** The shortest piece worth making. */
const MIN_PIECE: Micros = 100_000;

/** Applies a ramp to a clip (and its linked sound). Returns the short unchanged when the clip is too short for it. */
export function applySpeedRamp(short: Short, itemId: string, rampId: string, frame: Micros): { short: Short; ids: string[] } {
  const ramp = SPEED_RAMPS.find((r) => r.id === rampId);
  const ref = findItem(short, itemId);
  const none = { short, ids: [] };
  if (!ramp || !ref || ref.track.locked || ref.item.type === 'text' || (ref.item.type === 'video' && ref.item.freeze)) return none;
  const item = ref.item;
  const pieces = ramp.curve.length;
  if (item.duration / pieces < MIN_PIECE) return none;
  const base = item.speed;
  // Cut into pieces of the same length (the same stretch of footage each, as the speed is constant so far).
  let out = short;
  const ids = [item.id];
  let last = item.id;
  for (let i = 1; i < pieces; i++) {
    const time = item.start + Math.round(Math.round((item.duration * i) / pieces / frame) * frame);
    const cut = splitAt(out, time, linkedTo(out, last));
    const right = cut.rightIds.find((id) => findItem(cut.short, id)?.track.id === ref.track.id);
    if (!right) return none;
    out = cut.short;
    ids.push(right);
    last = right;
  }
  // Last piece first, so each change only moves what comes after it.
  for (let i = pieces - 1; i >= 0; i--) out = setSpeed(out, [ids[i]!], base * ramp.curve[i]!, frame);
  return { short: out, ids };
}

/** The item and whatever is linked to it. */
function linkedTo(short: Short, id: string): string[] {
  const group = findItem(short, id)?.item.linkGroupId;
  if (!group) return [id];
  return short.tracks.flatMap((t) => t.items.filter((i) => i.linkGroupId === group).map((i) => i.id));
}
