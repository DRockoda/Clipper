/**
 * Keyframe paths of speaker-layout regions: 'layout.<regionId>.<src|dst>.<x|y|width|height>'
 * (region ids hold no dots). Kept apart so keyframes.ts and speaker-layout.ts can both use them.
 */

export type RegionRectKind = 'src' | 'dst';
export type RectKey = 'x' | 'y' | 'width' | 'height';
export const RECT_KEYS: readonly RectKey[] = ['x', 'y', 'width', 'height'];

/** Keyframe path of one number of a region's rectangle. */
export function regionPath(regionId: string, kind: RegionRectKind, key: RectKey): string {
  return `layout.${regionId}.${kind}.${key}`;
}

export function parseRegionPath(path: string): { regionId: string; kind: RegionRectKind; key: RectKey } | null {
  const p = path.split('.');
  if (p.length !== 4 || p[0] !== 'layout') return null;
  if ((p[2] !== 'src' && p[2] !== 'dst') || !RECT_KEYS.includes(p[3] as RectKey)) return null;
  return { regionId: p[1]!, kind: p[2], key: p[3] as RectKey };
}
