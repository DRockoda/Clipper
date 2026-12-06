import type { Micros } from '../time';

/**
 * Text animation registry (SPEC §6.9, §9.2). Each animation is a timing function: given progress
 * through the animation, it returns how the whole block and each unit (word or character) looks.
 */

export type AnimationSlot = 'in' | 'out' | 'loop';

/** How a unit (or the whole block) is drawn. Offsets are in em; scale 1 = normal. */
export interface UnitState {
  opacity: number;
  dx: number;
  dy: number;
  scale: number;
  rotation: number;
}

export const IDENTITY_STATE: Readonly<UnitState> = { opacity: 1, dx: 0, dy: 0, scale: 1, rotation: 0 };

export interface TextAnimationDef {
  type: string;
  name: string;
  slots: readonly AnimationSlot[];
  /** What it moves: the whole block, each word, or each character. */
  unit: 'block' | 'word' | 'char';
  defaultDuration: Micros;
  /**
   * State for one unit. `p` runs 0→1 through an in animation (0 = hidden, 1 = settled); out
   * animations are played with p running 1→0. For loops `p` is the phase in cycles (0…∞).
   * `index`/`count` place the unit in the text (0 for block animations).
   */
  state(p: number, index: number, count: number): UnitState;
  /** Loop version (when 'loop' is in `slots`): `phase` counts cycles from 0. */
  loop?(phase: number, index: number, count: number): UnitState;
}

const animations = new Map<string, TextAnimationDef>();

export function registerTextAnimation(def: TextAnimationDef): void {
  animations.set(def.type, def);
}

export function textAnimationDef(type: string): TextAnimationDef | undefined {
  return animations.get(type);
}

export function listTextAnimations(slot?: AnimationSlot): TextAnimationDef[] {
  return [...animations.values()].filter((a) => !slot || a.slots.includes(slot));
}

/** Staggered progress for unit `index` of `count`: units start one after another, overlapping a little. */
export function stagger(p: number, index: number, count: number, overlap = 2): number {
  if (count <= 1) return clamp01(p);
  const span = overlap / (count + overlap - 1);
  const start = (index / (count + overlap - 1)) * 1;
  return clamp01((p - start) / span);
}

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

export function combineStates(a: UnitState, b: UnitState): UnitState {
  return {
    opacity: a.opacity * b.opacity,
    dx: a.dx + b.dx,
    dy: a.dy + b.dy,
    scale: a.scale * b.scale,
    rotation: a.rotation + b.rotation,
  };
}
