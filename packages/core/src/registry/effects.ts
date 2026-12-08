import { evalKeyframes } from '../keyframes';
import type { Effect, Item, ParamValue } from '../schema/project';
import type { Micros } from '../time';
import { resolveStatic, type ParamDef } from './params';

/**
 * Effect registry (SPEC §6.8, §9.2). An effect definition is data: id, name, category and
 * parameter schema. The renderer registers a matching GPU step for each id (packages/render).
 *
 * - 'pixel' effects change the picture (blur, colour, grain…), applied in stack order.
 * - 'geometry' effects move the layer (punch-in, Ken Burns, shake); they combine with the transform.
 * - 'opacity' effects fade the layer.
 *
 * Pixel effects run before the clip's masks cut the picture, except those with `stage: 'post-mask'`
 * (outline, drop shadow), which work on the cut shape. Pixel effects can also be limited to the inside
 * or outside of the masks (`Effect.scope`).
 */

export type EffectCategory = 'blur' | 'color' | 'motion' | 'stylize' | 'distort' | 'fade' | 'key';
export type EffectKind = 'pixel' | 'geometry' | 'opacity';

export interface EffectDef {
  type: string;
  name: string;
  category: EffectCategory;
  kind: EffectKind;
  description: string;
  params: readonly ParamDef[];
  /** Item types it can be added to. */
  appliesTo: ReadonlyArray<'video' | 'text'>;
  /** 'post-mask': runs after the masks have cut the picture (it needs the shape's edge). */
  stage?: 'post-mask';
}

const effects = new Map<string, EffectDef>();

export function registerEffect(def: EffectDef): void {
  effects.set(def.type, def);
}

export function effectDef(type: string): EffectDef | undefined {
  return effects.get(type);
}

export function listEffects(): EffectDef[] {
  return [...effects.values()];
}

export const EFFECT_CATEGORIES: ReadonlyArray<{ id: EffectCategory; label: string }> = [
  { id: 'motion', label: 'Motion' },
  { id: 'fade', label: 'Fades' },
  { id: 'blur', label: 'Blur' },
  { id: 'color', label: 'Colour' },
  { id: 'stylize', label: 'Stylize' },
  { id: 'distort', label: 'Distort' },
  { id: 'key', label: 'Keying' },
];

/** An effect's parameter values at item-local time `local`: defaults, stored values, then keyframes. */
export function effectValues(effect: Effect, item: Item, local: Micros): Record<string, ParamValue> {
  const def = effects.get(effect.type);
  if (!def) return { ...effect.params };
  const out = resolveStatic(def.params, effect.params);
  const prefix = `effects.${effect.id}.`;
  for (const [path, track] of Object.entries(item.keyframes)) {
    if (!path.startsWith(prefix) || !track.length) continue;
    const key = path.slice(prefix.length);
    const p = def.params.find((d) => d.key === key);
    if (p?.type === 'number') out[key] = Math.min(p.max, Math.max(p.min, evalKeyframes(track, local)));
  }
  return out;
}

/** Enabled effects of an item that the registry knows. */
export function activeEffects(item: Item): Array<{ effect: Effect; def: EffectDef }> {
  if (item.type === 'audio') return [];
  const out: Array<{ effect: Effect; def: EffectDef }> = [];
  for (const effect of item.effects) {
    if (!effect.enabled) continue;
    const def = effects.get(effect.type);
    if (def) out.push({ effect, def });
  }
  return out;
}
