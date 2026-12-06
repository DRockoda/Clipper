import type { ParamValue, Transition } from '../schema/project';
import type { Micros } from '../time';
import { resolveStatic, type ParamDef } from './params';

/** Transition registry (SPEC §6.8, §9.2). The renderer registers the two-input shader for each id. */

export interface TransitionDef {
  type: string;
  name: string;
  /** Video transitions blend pictures; audio ones cross-fade sound. */
  kind: 'video' | 'audio';
  description: string;
  defaultDuration: Micros;
  params: readonly ParamDef[];
}

const transitions = new Map<string, TransitionDef>();

export function registerTransition(def: TransitionDef): void {
  transitions.set(def.type, def);
}

export function transitionDef(type: string): TransitionDef | undefined {
  return transitions.get(type);
}

export function listTransitions(kind?: TransitionDef['kind']): TransitionDef[] {
  return [...transitions.values()].filter((t) => !kind || t.kind === kind);
}

export function transitionValues(t: Transition): Record<string, ParamValue> {
  const def = transitions.get(t.type);
  return def ? resolveStatic(def.params, t.params) : { ...t.params };
}

/** Ctrl+D adds these. */
export const DEFAULT_VIDEO_TRANSITION = 'cross-dissolve';
export const DEFAULT_AUDIO_TRANSITION = 'crossfade';
