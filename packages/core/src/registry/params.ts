import type { ParamValue, Params } from '../schema/project';

/**
 * Parameter schemas (SPEC §9.2). Effects, transitions and text animations describe their
 * parameters once; the Inspector builds its controls from them and the renderer reads resolved
 * values through `resolveParams`.
 */

interface ParamBase {
  key: string;
  label: string;
  /** Shown as a tooltip. */
  hint?: string;
}

export interface NumberParam extends ParamBase {
  type: 'number';
  min: number;
  max: number;
  step?: number;
  default: number;
  /** Display unit. 'percent' shows value × 100 with a % sign. */
  unit?: 'px' | 'deg' | 's' | 'x' | 'dB' | 'percent' | 'Hz';
  /** Can be animated with keyframes (default true; durations and timings usually aren't). */
  keyframeable?: boolean;
}

export interface ColorParam extends ParamBase {
  type: 'color';
  default: string;
}

export interface SelectParam extends ParamBase {
  type: 'select';
  options: ReadonlyArray<{ value: string; label: string }>;
  default: string;
  /**
   * Values outside `options` are kept rather than reset to the default (choices that come from
   * content packs: a project made with a pack this PC doesn't have keeps its choice).
   */
  open?: boolean;
}

export interface BooleanParam extends ParamBase {
  type: 'boolean';
  default: boolean;
}

/** Stored text with its own editor (a curve, an imported LUT): never shown as a plain field. */
export interface TextParam extends ParamBase {
  type: 'text';
  default: string;
}

export type ParamDef = NumberParam | ColorParam | SelectParam | BooleanParam | TextParam;

export function isKeyframeable(p: ParamDef): p is NumberParam {
  return p.type === 'number' && p.keyframeable !== false;
}

/** Defaults overlaid with stored values; stored values of the wrong type fall back to the default. */
export function resolveStatic(defs: readonly ParamDef[], stored: Params): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const def of defs) {
    const v = stored[def.key];
    out[def.key] = typeof v === typeof def.default ? clampParam(def, v!) : def.default;
  }
  return out;
}

export function clampParam(def: ParamDef, v: ParamValue): ParamValue {
  if (def.type === 'number' && typeof v === 'number') return Math.min(def.max, Math.max(def.min, v));
  if (def.type === 'select' && !def.open && !def.options.some((o) => o.value === v)) return def.default;
  return v;
}

export function defaultParams(defs: readonly ParamDef[]): Params {
  const out: Params = {};
  for (const def of defs) out[def.key] = def.default;
  return out;
}

export const num = (r: Record<string, ParamValue>, key: string): number => {
  const v = r[key];
  return typeof v === 'number' ? v : 0;
};
export const str = (r: Record<string, ParamValue>, key: string): string => {
  const v = r[key];
  return typeof v === 'string' ? v : '';
};
export const bool = (r: Record<string, ParamValue>, key: string): boolean => r[key] === true;
