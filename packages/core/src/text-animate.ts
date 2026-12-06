import { combineStates, IDENTITY_STATE, textAnimationDef, type UnitState } from './registry/text-animations';
import type { TextItem } from './schema/project';
import type { Micros } from './time';

/** Where a character sits in the text, for per-unit animations. */
export interface UnitIndex {
  char: number;
  chars: number;
  word: number;
  words: number;
}

export interface TextAnimationFrame {
  /** Applied to the whole text block. */
  block: UnitState;
  /** Per-character state, when a word or character animation is running. */
  perUnit: ((u: UnitIndex) => UnitState) | null;
  /** False when the text looks the same as when settled (the raster can be cached). */
  animating: boolean;
}

/** How a text item's in/out/loop animations look at item-local time `local` (SPEC §6.9). */
export function textAnimationFrame(item: TextItem, local: Micros): TextAnimationFrame {
  let block: UnitState = IDENTITY_STATE;
  const units: Array<(u: UnitIndex) => UnitState> = [];
  let animating = false;
  const { in: enter, out: exit, loop } = item.animation;

  const apply = (type: string, p: number): void => {
    const def = textAnimationDef(type);
    if (!def) return;
    animating = true;
    if (def.unit === 'block') block = combineStates(block, def.state(p, 0, 1));
    else if (def.unit === 'word') units.push((u) => def.state(p, u.word, u.words));
    else units.push((u) => def.state(p, u.char, u.chars));
  };

  // In and out share the item if they'd overlap.
  const total = (enter?.duration ?? 0) + (exit?.duration ?? 0);
  const squeeze = total > item.duration ? item.duration / total : 1;
  if (enter) {
    const d = enter.duration * squeeze;
    if (local < d) apply(enter.type, Math.max(0, local) / d);
  }
  if (exit) {
    const d = exit.duration * squeeze;
    const fromEnd = item.duration - local;
    if (fromEnd < d) apply(exit.type, Math.max(0, fromEnd) / d);
  }
  if (loop) {
    const def = textAnimationDef(loop.type);
    if (def?.loop) {
      animating = true;
      const phase = (Math.max(0, local) / 1e6) * loop.speed;
      if (def.unit === 'block') block = combineStates(block, def.loop(phase, 0, 1));
      else if (def.unit === 'word') units.push((u) => def.loop!(phase, u.word, u.words));
      else units.push((u) => def.loop!(phase, u.char, u.chars));
    }
  }

  const perUnit = units.length ? (u: UnitIndex) => units.reduce((s, f) => combineStates(s, f(u)), IDENTITY_STATE) : null;
  return { block, perUnit, animating };
}
