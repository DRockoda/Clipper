import type { NumberParam, ParamDef, SelectParam } from './params';

/** Short builders for parameter definitions, shared by the built-in effect and transition lists. */

export const n = (key: string, label: string, min: number, max: number, def: number, extra: Partial<NumberParam> = {}): NumberParam => ({
  type: 'number',
  key,
  label,
  min,
  max,
  default: def,
  ...extra,
});
export const seconds = (key: string, label: string, def: number, max = 5): NumberParam =>
  n(key, label, 0, max, def, { unit: 's', step: 0.05, keyframeable: false });
export const color = (key: string, label: string, def: string): ParamDef => ({ type: 'color', key, label, default: def });
export const select = (key: string, label: string, options: Array<[string, string]>, def: string): SelectParam => ({
  type: 'select',
  key,
  label,
  options: options.map(([value, l]) => ({ value, label: l })),
  default: def,
});

export const DIRECTIONS: Array<[string, string]> = [
  ['left', 'Left'],
  ['right', 'Right'],
  ['up', 'Up'],
  ['down', 'Down'],
];
