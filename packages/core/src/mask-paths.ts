/**
 * Keyframe paths of masks (SPEC §6.7): 'mask.<maskId>.<prop>' for the mask's own numbers and
 * 'mask.<maskId>.p<i>.<key>' for the numbers of outline point i (mask ids hold no dots). Kept apart so
 * keyframes.ts and mask.ts can both use them.
 */

export const MASK_PROPS = ['x', 'y', 'scale', 'rotation', 'feather', 'expansion', 'opacity'] as const;
export type MaskProp = (typeof MASK_PROPS)[number];

export const POINT_KEYS = ['x', 'y', 'inX', 'inY', 'outX', 'outY'] as const;
export type PointKey = (typeof POINT_KEYS)[number];

export type MaskPathRef = { maskId: string; prop: MaskProp } | { maskId: string; point: number; key: PointKey };

export const maskPath = (maskId: string, prop: MaskProp): string => `mask.${maskId}.${prop}`;
export const maskPointPath = (maskId: string, point: number, key: PointKey): string => `mask.${maskId}.p${point}.${key}`;
export const maskPrefix = (maskId: string): string => `mask.${maskId}.`;

export function parseMaskPath(path: string): MaskPathRef | null {
  const p = path.split('.');
  if (p[0] !== 'mask' || !p[1]) return null;
  if (p.length === 3 && (MASK_PROPS as readonly string[]).includes(p[2]!)) return { maskId: p[1], prop: p[2] as MaskProp };
  if (p.length === 4 && /^p\d+$/.test(p[2]!) && (POINT_KEYS as readonly string[]).includes(p[3]!)) {
    return { maskId: p[1], point: Number(p[2]!.slice(1)), key: p[3] as PointKey };
  }
  return null;
}
