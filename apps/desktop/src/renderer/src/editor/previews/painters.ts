import { addMask, ellipsePoints, newEffect, newMask, VideoItemSchema, type Effect, type Params, type VideoItem } from '@clipper/core';
import { drawFilter, drawStack, drawTransition } from './engine';
import type { TilePainter } from './PreviewTile';

const clamp = (x: number): number => Math.min(1, Math.max(0, x));

/** A filter's tile rests on the filtered picture; hovered, it shows the original and wipes the filter over it. */
const FILTER_LOOP = 3;
/** A transition's tile: the first picture, the change, the second picture. */
const TRANSITION_LOOP = 2.4;

// One painter per look, kept, so a tile isn't redrawn every time its list renders.
const painters = new Map<string, TilePainter>();

function kept(key: string, make: () => TilePainter): TilePainter {
  let hit = painters.get(key);
  if (!hit) painters.set(key, (hit = make()));
  return hit;
}

export const filterPainter = (look: string | null): TilePainter =>
  kept(`filter:${look}`, () => (target, { a }, seconds) => {
    if (seconds === null) return drawFilter(target, a, look);
    const t = seconds % FILTER_LOOP;
    drawFilter(target, a, look, { reveal: clamp((t - 0.5) / 0.7), zoom: 1 + 0.08 * (t / FILTER_LOOP), time: t });
  });

/** Half way through, a dip or a flash is a plain colour, a flip is edge on and a wink is shut, so those rest earlier. */
const REST: Record<string, number> = { dip: 0.3, flash: 0.3, 'light-fade': 0.35, flip: 0.25, wink: 0.3 };

export const transitionPainter = (type: string): TilePainter =>
  kept(`transition:${type}`, () => (target, { a, b }, seconds) => {
    if (seconds === null) return drawTransition(target, a, b, type, REST[type] ?? 0.5);
    const t = seconds % TRANSITION_LOOP;
    drawTransition(target, a, b, type, clamp((t - 0.5) / 1.1), { zoom: 1 + 0.08 * (t / TRANSITION_LOOP), time: t });
  });

/** How long the stand-in clip of an effect tile is, and where in it the tile rests. */
const EFFECT_LOOP = 3;
const EFFECT_REST: Record<string, number> = { fade: 0.2, dip: 0.15, flash: 0.1, 'punch-in': 1.4, 'ken-burns': 2.2, shake: 0.55 };

/** Settings that make an effect show on a tile, where its own defaults change nothing. */
const DEMO: Record<string, Params> = {
  color: { contrast: 0.3, saturation: 0.45, temperature: 0.3 },
};

type Stack = ReadonlyArray<Pick<Effect, 'type' | 'enabled' | 'params'> & Partial<Pick<Effect, 'scope'>>>;

/** A three-second clip carrying the effects. Outline and drop shadow need a cut-out shape to draw round, so they get one. */
function standIn(effects: Stack): VideoItem {
  const item = VideoItemSchema.parse({
    id: 'preview',
    type: 'video',
    mediaId: 'preview',
    start: 0,
    duration: EFFECT_LOOP * 1_000_000,
    sourceIn: 0,
    effects: effects.map((e, i) => ({ ...newEffect(e.type, { ...DEMO[e.type], ...e.params }), id: `preview-${i}`, enabled: e.enabled })),
  });
  return effects.some((e) => e.type === 'outline' || e.type === 'drop-shadow')
    ? addMask(item, newMask('ellipse', ellipsePoints(0.5, 0.5, 0.3, 0.4)))
    : item;
}

/** One effect, or the stack of a preset. */
export const effectPainter = (effects: Stack): TilePainter =>
  kept(`effects:${JSON.stringify(effects)}`, () => {
    const item = standIn(effects);
    const rest = EFFECT_REST[effects[0]?.type ?? ''] ?? 1;
    return (target, { a }, seconds) => drawStack(target, a, item, seconds === null ? rest : seconds % EFFECT_LOOP);
  });
