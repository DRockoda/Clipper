import { beforeAll, describe, expect, it } from 'vitest';
import { setKeyframe, valueAt } from './keyframes';
import { layerGeometry } from './layout';
import {
  addMask,
  animateShape,
  canvasToPicture,
  copyMask,
  deletePoint,
  duplicateMask,
  ellipsePoints,
  evaluateMask,
  flattenOutline,
  insertPoint,
  isShapeAnimated,
  keyShape,
  lassoPoints,
  newMask,
  nearestOnOutline,
  pasteMask,
  pictureToCanvas,
  pointInPolygon,
  popOutMask,
  rectPoints,
  removeMask,
  resolveMasks,
  restructureMask,
  roundRectPoints,
  setPointSmooth,
  stopAnimatingShape,
  transformPoint,
  untransformPoint,
  writeMaskPoints,
  outlineBounds,
} from './mask';
import { maskPath, maskPointPath, parseMaskPath } from './mask-paths';
import { migrateProject } from './migrations';
import { createProject, createShort, newVideoItem } from './project';
import { registerBuiltins } from './registry';
import type { Short, VideoItem } from './schema/project';
import { findItem } from './timeline';

beforeAll(() => registerBuiltins());

const S = 1_000_000;
const clip = (extra: Partial<Parameters<typeof newVideoItem>[0]> = {}): VideoItem =>
  newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0, ...extra });

function shortWith(item: VideoItem): Short {
  const s = createShort('t');
  return { ...s, tracks: s.tracks.map((t, i) => (i === 0 ? { ...t, items: [item] } : t)) };
}

describe('mask paths', () => {
  it('parses the paths keyframes use', () => {
    expect(parseMaskPath('mask.mask_a.feather')).toEqual({ maskId: 'mask_a', prop: 'feather' });
    expect(parseMaskPath('mask.mask_a.p3.inX')).toEqual({ maskId: 'mask_a', point: 3, key: 'inX' });
    expect(parseMaskPath('mask.mask_a.bogus')).toBeNull();
    expect(parseMaskPath('transform.x')).toBeNull();
  });
});

describe('outline builders', () => {
  it('makes a rectangle whatever the drag direction', () => {
    const pts = rectPoints(0.6, 0.8, 0.2, 0.1);
    expect(outlineBounds(pts)).toEqual({ x0: 0.2, y0: 0.1, x1: 0.6, y1: 0.8 });
    expect(pts).toHaveLength(4);
  });

  it('draws an ellipse inside its box', () => {
    const b = outlineBounds(flattenOutline(ellipsePoints(0.5, 0.5, 0.2, 0.1), 32));
    expect(b.x0).toBeCloseTo(0.3, 2);
    expect(b.x1).toBeCloseTo(0.7, 2);
    expect(b.y0).toBeCloseTo(0.4, 2);
    expect(b.y1).toBeCloseTo(0.6, 2);
  });

  it('rounds corners into circles on screen', () => {
    // 16:9 picture: a corner radius of 0.2 × the shorter side.
    const pts = roundRectPoints(0.1, 0.1, 0.9, 0.9, 0.2, 16 / 9);
    expect(pts).toHaveLength(8);
    // The first curve starts at R - rx; the corner is 0.16 picture heights across.
    expect(0.9 - pts[1]!.x).toBeCloseTo(0.16 / (16 / 9), 3);
    // No radius is a plain rectangle.
    expect(roundRectPoints(0.1, 0.1, 0.9, 0.9, 0, 1)).toHaveLength(4);
  });

  it('simplifies a freehand stroke to a few points', () => {
    const stroke = Array.from({ length: 400 }, (_, i) => ({
      x: 0.5 + 0.3 * Math.cos((i / 400) * Math.PI * 2),
      y: 0.5 + 0.3 * Math.sin((i / 400) * Math.PI * 2),
    }));
    const pts = lassoPoints(stroke, 1);
    expect(pts.length).toBeGreaterThan(6);
    expect(pts.length).toBeLessThanOrEqual(48);
  });

  it('anchors a new mask at the middle of its outline', () => {
    const m = newMask('rect', rectPoints(0.2, 0.2, 0.6, 0.8));
    expect(m.anchorX).toBeCloseTo(0.4);
    expect(m.anchorY).toBeCloseTo(0.5);
    expect(m.mode).toBe('add');
    expect(m.opacity).toBe(1);
  });
});

describe('mask transform', () => {
  const t = { anchorX: 0.5, anchorY: 0.5, x: 0, y: 0, scale: 1, rotation: 0 };

  it('moves, scales and turns about the anchor', () => {
    const moved = transformPoint({ x: 0.7, y: 0.5 }, { ...t, x: 0.1, y: -0.1 }, 1);
    expect(moved.x).toBeCloseTo(0.8);
    expect(moved.y).toBeCloseTo(0.4);
    const scaled = transformPoint({ x: 0.7, y: 0.5 }, { ...t, scale: 2 }, 1);
    expect(scaled.x).toBeCloseTo(0.9);
    // A quarter turn in a square picture: right of the anchor goes below it.
    const turned = transformPoint({ x: 0.7, y: 0.5 }, { ...t, rotation: 90 }, 1);
    expect(turned.x).toBeCloseTo(0.5);
    expect(turned.y).toBeCloseTo(0.7);
  });

  it('turns in pixels, so a wide picture keeps its proportions', () => {
    // 2:1 picture: 0.1 across is 0.2 down after a quarter turn.
    const p = transformPoint({ x: 0.6, y: 0.5 }, { ...t, rotation: 90 }, 2);
    expect(p.x).toBeCloseTo(0.5);
    expect(p.y).toBeCloseTo(0.7);
  });

  it('undoes itself', () => {
    const x = { ...t, x: 0.12, y: -0.05, scale: 1.7, rotation: 33 };
    const p = { x: 0.31, y: 0.77 };
    const back = untransformPoint(transformPoint(p, x, 16 / 9), x, 16 / 9);
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });
});

describe('evaluating masks', () => {
  it('reads the stored values without keyframes', () => {
    const mask = newMask('rect', rectPoints(0.2, 0.2, 0.6, 0.6), { feather: 12, x: 0.1 });
    const item = addMask(clip(), mask);
    const [r] = resolveMasks(item, S, 1);
    expect(r!.feather).toBe(12);
    expect(r!.points[0]!.x).toBeCloseTo(0.3);
  });

  it('follows keyframes on the transform and on points', () => {
    const mask = newMask('rect', rectPoints(0.2, 0.2, 0.4, 0.4));
    let item = addMask(clip(), mask);
    item = setKeyframe(setKeyframe(item, maskPath(mask.id, 'x'), 0, 0), maskPath(mask.id, 'x'), 2 * S, 0.4);
    expect(valueAt(item, maskPath(mask.id, 'x'), S)).toBeCloseTo(0.2);
    const mid = resolveMasks(item, S, 1)[0]!;
    expect(mid.points[0]!.x).toBeCloseTo(0.4);
    item = setKeyframe(setKeyframe(item, maskPointPath(mask.id, 0, 'y'), 0, 0.2), maskPointPath(mask.id, 0, 'y'), 2 * S, 0);
    expect(evaluateMask(item, item.masks[0]!, S).base[0]!.y).toBeCloseTo(0.1);
    // Other points keep their stored values.
    expect(evaluateMask(item, item.masks[0]!, S).base[1]!.y).toBeCloseTo(0.2);
  });

  it('skips masks that are off', () => {
    const item = addMask(clip(), newMask('rect', rectPoints(0, 0, 1, 1), { enabled: false }));
    expect(resolveMasks(item, 0, 1)).toHaveLength(0);
  });

  it('keys the whole outline together', () => {
    const mask = newMask('rect', rectPoints(0.2, 0.2, 0.4, 0.4));
    let item = addMask(clip(), mask);
    expect(isShapeAnimated(item, mask.id)).toBe(false);
    item = animateShape(item, mask.id, 0);
    expect(isShapeAnimated(item, mask.id)).toBe(true);
    // Editing while animated writes keyframes, leaving the stored outline alone.
    const moved = item.masks[0]!.points.map((p) => ({ ...p, x: p.x + 0.3 }));
    item = writeMaskPoints(item, mask.id, 2 * S, moved);
    expect(evaluateMask(item, item.masks[0]!, 0).base[0]!.x).toBeCloseTo(0.2);
    expect(evaluateMask(item, item.masks[0]!, 2 * S).base[0]!.x).toBeCloseTo(0.5);
    expect(evaluateMask(item, item.masks[0]!, S).base[0]!.x).toBeCloseTo(0.35);
    item = keyShape(item, mask.id, S);
    expect(item.keyframes[maskPointPath(mask.id, 0, 'x')]).toHaveLength(3);
    const flat = stopAnimatingShape(item, mask.id, 2 * S);
    expect(isShapeAnimated(flat, mask.id)).toBe(false);
    expect(flat.masks[0]!.points[0]!.x).toBeCloseTo(0.5);
  });
});

describe('editing points', () => {
  it('adds a point on a straight edge', () => {
    const m = newMask('rect', rectPoints(0, 0, 1, 1));
    const { mask, index } = insertPoint(m, 0, 0.5);
    expect(mask.points).toHaveLength(5);
    expect(index).toBe(1);
    expect(mask.points[1]).toMatchObject({ x: 0.5, y: 0 });
    // A rectangle with an added point is a free path now.
    expect(mask.shape).toBe('pen');
  });

  it('adds a point on a curve without changing its shape', () => {
    const m = newMask('ellipse', ellipsePoints(0.5, 0.5, 0.3, 0.2));
    const before = flattenOutline(m.points, 64);
    const { mask } = insertPoint(m, 1, 0.37);
    expect(mask.points).toHaveLength(5);
    const after = flattenOutline(mask.points, 64);
    // Every sampled point of the old curve lies on the new outline (within sampling error).
    for (const p of before) {
      const hit = nearestOnOutline(mask.points, p, 1)!;
      expect(hit.distance).toBeLessThan(0.002);
    }
    expect(after.length).toBeGreaterThan(before.length - 1);
  });

  it('adds a point after the last one too', () => {
    const m = newMask('polygon', rectPoints(0, 0, 1, 1));
    const { mask, index } = insertPoint(m, 3, 0.5);
    expect(index).toBe(4);
    expect(mask.points[4]).toMatchObject({ x: 0, y: 0.5 });
  });

  it('keeps at least three points', () => {
    const tri = newMask('polygon', [
      { x: 0, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: 1, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: 0, y: 1, inX: 0, inY: 0, outX: 0, outY: 0 },
    ]);
    expect(deletePoint(tri, 0)).toBeNull();
    const quad = newMask('rect', rectPoints(0, 0, 1, 1));
    expect(deletePoint(quad, 1)?.points).toHaveLength(3);
  });

  it('makes a corner smooth and back', () => {
    const m = newMask('polygon', rectPoints(0.2, 0.2, 0.8, 0.8));
    const smooth = setPointSmooth(m, 1, true, 1);
    const p = smooth.points[1]!;
    expect(p.outX).toBeGreaterThan(0);
    expect(p.inX).toBeCloseTo(-p.outX);
    const corner = setPointSmooth(smooth, 1, false, 1);
    expect(corner.points[1]).toMatchObject({ inX: 0, inY: 0, outX: 0, outY: 0 });
  });

  it('drops outline keyframes when points are added', () => {
    const mask = newMask('rect', rectPoints(0.2, 0.2, 0.4, 0.4));
    let item = animateShape(addMask(clip(), mask), mask.id, 0);
    item = restructureMask(item, mask.id, 0, (m) => insertPoint(m, 0, 0.5).mask);
    expect(item.masks[0]!.points).toHaveLength(5);
    expect(isShapeAnimated(item, mask.id)).toBe(false);
  });

  it('finds points inside and near an outline', () => {
    const poly = flattenOutline(ellipsePoints(0.5, 0.5, 0.2, 0.2), 24);
    expect(pointInPolygon(poly, { x: 0.5, y: 0.5 })).toBe(true);
    expect(pointInPolygon(poly, { x: 0.9, y: 0.5 })).toBe(false);
    const hit = nearestOnOutline(ellipsePoints(0.5, 0.5, 0.2, 0.2), { x: 0.72, y: 0.5 }, 1)!;
    expect(hit.distance).toBeCloseTo(0.02, 2);
  });
});

describe('stack operations', () => {
  it('limits a clip to eight masks', () => {
    let item = clip();
    for (let i = 0; i < 10; i++) item = addMask(item, newMask('rect', rectPoints(0, 0, 0.5, 0.5)));
    expect(item.masks).toHaveLength(8);
  });

  it('removing a mask removes its keyframes', () => {
    const mask = newMask('rect', rectPoints(0.2, 0.2, 0.4, 0.4));
    let item = addMask(clip(), mask);
    item = setKeyframe(item, maskPath(mask.id, 'x'), 0, 0.1);
    item = setKeyframe(item, 'transform.x', 0, 0.4);
    const out = removeMask(item, mask.id);
    expect(out.masks).toHaveLength(0);
    expect(Object.keys(out.keyframes)).toEqual(['transform.x']);
  });

  it('duplicates a mask with its keyframes', () => {
    const mask = newMask('ellipse', ellipsePoints(0.5, 0.5, 0.1, 0.1));
    let item = addMask(clip(), mask);
    item = setKeyframe(item, maskPath(mask.id, 'y'), S, 0.2);
    const { item: twice, id } = duplicateMask(item, mask.id);
    expect(twice.masks).toHaveLength(2);
    expect(twice.keyframes[maskPath(id!, 'y')]).toEqual(item.keyframes[maskPath(mask.id, 'y')]);
  });
});

describe('copy and paste', () => {
  const build = (): { item: VideoItem; id: string } => {
    const mask = newMask('rect', rectPoints(0.2, 0.2, 0.4, 0.4));
    let item = addMask(clip(), mask);
    item = setKeyframe(item, maskPath(mask.id, 'x'), S, 0);
    item = setKeyframe(item, maskPath(mask.id, 'x'), 3 * S, 0.3);
    return { item, id: mask.id };
  };

  it('copies the shape at a moment, without keyframes', () => {
    const { item, id } = build();
    const clipboard = copyMask(item, id, 2 * S, false)!;
    expect(clipboard.keyframes).toEqual({});
    expect(clipboard.mask.x).toBeCloseTo(0.15);
    const other = pasteMask(clip({ id: 'other' }), clipboard, 0);
    expect(other.item.masks).toHaveLength(1);
    expect(other.item.masks[0]!.id).not.toBe(id);
    expect(Object.keys(other.item.keyframes)).toHaveLength(0);
  });

  it('pastes keyframes starting at the playhead', () => {
    const { item, id } = build();
    const clipboard = copyMask(item, id, 0, true)!;
    const pasted = pasteMask(clip(), clipboard, 500_000);
    const newId = pasted.id!;
    const track = pasted.item.keyframes[maskPath(newId, 'x')]!;
    expect(track.map((k) => k.t)).toEqual([500_000, 2_500_000]);
    expect(track.map((k) => k.v)).toEqual([0, 0.3]);
  });

  it('pastes onto the same clip at another time', () => {
    const { item, id } = build();
    const out = pasteMask(item, copyMask(item, id, 0, true)!, 0);
    expect(out.item.masks).toHaveLength(2);
    expect(out.item.keyframes[maskPath(id, 'x')]).toHaveLength(2);
  });
});

describe('pop-out', () => {
  const rect = (): ReturnType<typeof newMask> => newMask('rect', rectPoints(0.3, 0.3, 0.5, 0.5));

  it('moves the mask to a new clip on the track above', () => {
    const mask = rect();
    const base = addMask(clip({ id: 'orig' }), mask);
    const short = shortWith(base);
    const { short: out, id } = popOutMask(short, 'orig', mask.id);
    expect(id).toBeTruthy();
    const original = findItem(out, 'orig')!;
    const popped = findItem(out, id!)!;
    expect(original.item.type === 'video' && original.item.masks).toHaveLength(0);
    expect(popped.trackIndex).toBe(original.trackIndex + 1);
    if (popped.item.type !== 'video') throw new Error('expected a video clip');
    expect(popped.item.masks.map((m) => m.id)).toEqual([mask.id]);
    expect(popped.item.start).toBe(0);
    expect(popped.item.duration).toBe(4 * S);
    expect(popped.item.mediaId).toBe('m');
    const types = popped.item.effects.map((e) => e.type);
    expect(types).toEqual(['punch-in', 'outline', 'drop-shadow']);
    const punch = popped.item.effects[0]!.params;
    expect(punch.scale).toBeCloseTo(1.1);
    expect(punch.anchorX).toBeCloseTo(0.4);
    expect(punch.anchorY).toBeCloseTo(0.4);
  });

  it('takes the mask keyframes along and leaves the others', () => {
    const a = rect();
    const b = newMask('ellipse', ellipsePoints(0.7, 0.7, 0.1, 0.1));
    let item = addMask(addMask(clip({ id: 'orig' }), a), b);
    item = setKeyframe(item, maskPath(a.id, 'x'), 0, 0);
    item = setKeyframe(item, maskPath(b.id, 'x'), 0, 0.1);
    item = setKeyframe(item, 'transform.scale', 0, 1.2);
    const { short, id } = popOutMask(shortWith(item), 'orig', a.id, { outline: false, shadow: false, zoom: 1.5 });
    const original = findItem(short, 'orig')!.item;
    const popped = findItem(short, id!)!.item;
    if (original.type !== 'video' || popped.type !== 'video') throw new Error('expected video clips');
    expect(Object.keys(original.keyframes).sort()).toEqual([maskPath(b.id, 'x'), 'transform.scale'].sort());
    expect(Object.keys(popped.keyframes).sort()).toEqual([maskPath(a.id, 'x'), 'transform.scale'].sort());
    expect(popped.effects.map((e) => e.type)).toEqual(['punch-in']);
    expect(popped.effects[0]!.params.scale).toBe(1.5);
  });

  it('keeps effects scoped to other masks on the original only', () => {
    const a = rect();
    const b = newMask('ellipse', ellipsePoints(0.7, 0.7, 0.1, 0.1));
    let item = addMask(addMask(clip({ id: 'orig' }), a), b);
    item = {
      ...item,
      effects: [
        { id: 'fx1', type: 'blur', enabled: true, scope: 'inside', params: { radius: 20 } },
        { id: 'fx2', type: 'color', enabled: true, scope: 'all', params: {} },
      ],
    };
    const { short, id } = popOutMask(shortWith(item), 'orig', a.id);
    const popped = findItem(short, id!)!.item;
    if (popped.type !== 'video') throw new Error('expected a video clip');
    expect(popped.effects.map((e) => e.type)).toEqual(['color', 'punch-in', 'outline', 'drop-shadow']);
    expect((findItem(short, 'orig')!.item as VideoItem).effects).toHaveLength(2);
  });

  it('adds a track when the ones above are busy', () => {
    const mask = rect();
    let short = shortWith(addMask(clip({ id: 'orig' }), mask));
    short = {
      ...short,
      tracks: short.tracks.map((t, i) => (i === 1 ? { ...t, items: [clip({ id: 'busy', start: S })] } : t)),
    };
    const before = short.tracks.filter((t) => t.kind === 'video').length;
    const out = popOutMask(short, 'orig', mask.id);
    expect(out.short.tracks.filter((t) => t.kind === 'video')).toHaveLength(before + 1);
    expect(findItem(out.short, out.id!)!.trackIndex).toBe(2);
    // Video tracks stay before audio tracks.
    const kinds = out.short.tracks.map((t) => t.kind);
    expect(kinds.join(',')).toBe('video,video,video,audio,audio');
  });

  it('does nothing for a locked track or a missing mask', () => {
    const mask = rect();
    const short = shortWith(addMask(clip({ id: 'orig' }), mask));
    expect(popOutMask(short, 'orig', 'nope').id).toBeNull();
    const locked = { ...short, tracks: short.tracks.map((t, i) => (i === 0 ? { ...t, locked: true } : t)) };
    expect(popOutMask(locked, 'orig', mask.id).id).toBeNull();
  });
});

describe('picture and canvas coordinates', () => {
  it('maps both ways, with rotation and flips', () => {
    const g = layerGeometry(
      { width: 1080, height: 1920 },
      { width: 1920, height: 1080 },
      {
        transform: { x: 0.45, y: 0.55, scale: 1.3, rotation: 17, opacity: 1, flipH: true, flipV: false },
        crop: { left: 0.1, top: 0, right: 0, bottom: 0.2 },
        fit: 'fill',
      },
    );
    const p = { x: 0.23, y: 0.81 };
    const back = canvasToPicture(g, pictureToCanvas(g, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
    // The picture's centre is the layer's centre.
    const c = pictureToCanvas(g, { x: 0.5, y: 0.5 });
    expect(c.x).toBeCloseTo(g.cx);
    expect(c.y).toBeCloseTo(g.cy);
  });
});

describe('project files', () => {
  it('opens a version 4 project with no masks', () => {
    const v4 = { ...createProject('old'), schemaVersion: 4 };
    const upgraded = migrateProject(JSON.parse(JSON.stringify(v4)));
    expect(upgraded.schemaVersion).toBe(8);
  });

  it('fills in masks and effect scopes on old clips', () => {
    const p = createProject('old');
    const short = p.shorts[0]!;
    const item = {
      id: 'i1',
      type: 'video',
      start: 0,
      duration: S,
      mediaId: 'm',
      sourceIn: 0,
      effects: [{ id: 'fx', type: 'blur', params: { radius: 5 } }],
    };
    const raw = {
      ...p,
      schemaVersion: 4,
      shorts: [{ ...short, tracks: short.tracks.map((t, i) => (i === 0 ? { ...t, items: [item] } : t)) }],
    };
    const out = migrateProject(JSON.parse(JSON.stringify(raw)));
    const first = out.shorts[0]!.tracks[0]!.items[0]!;
    if (first.type !== 'video') throw new Error('expected a video clip');
    expect(first.masks).toEqual([]);
    expect(first.effects[0]!.scope).toBe('all');
  });
});
