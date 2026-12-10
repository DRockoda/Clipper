import { describe, expect, it } from 'vitest';
import { setKeyframe, setPropertyValue, valueAt } from './keyframes';
import { newVideoItem } from './project';
import { ItemSchema, LayoutSchema, type VideoItem } from './schema/project';
import {
  addRegion,
  buildLayout,
  contentGhostShort,
  clearLayout,
  createShort,
  fitSrcToDst,
  layoutDividers,
  makeCustom,
  maxWindowRadius,
  containRect,
  growSrcToDst,
  mainRegionId,
  moveRegion,
  rearrange,
  isFacecam,
  setFacecamLayout,
  reflowLayout,
  regionPath,
  removeRegion,
  resetLayout,
  resetRegion,
  resizeRect,
  resolveLayout,
  setLayoutBackground,
  setLayoutMode,
  setLayoutParams,
  setWindowShape,
  sourceViewShort,
  splitItem,
  updateRegion,
  windowShape,
} from './index';

const canvas = { width: 1080, height: 1920 };
const wide = { width: 1920, height: 1080 };
const S = 1_000_000;

const aspect = (r: { width: number; height: number }, size: { width: number; height: number }): number =>
  (r.width * size.width) / (r.height * size.height);

function clip(layout = buildLayout('stack', canvas, wide)): VideoItem {
  return newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0, layout });
}

describe('speaker layouts', () => {
  it('stacks two speakers across the canvas', () => {
    const l = buildLayout('stack', canvas, wide);
    expect(l.regions).toHaveLength(2);
    const [a, b] = l.regions;
    expect(a!.dst).toEqual({ x: 0, y: 0, width: 1, height: 0.5 });
    expect(b!.dst.y).toBeCloseTo(0.5);
    expect(a!.dst.height + b!.dst.height).toBeCloseTo(1);
    // Each source window has the shape of its canvas window, so nothing is stretched.
    for (const r of l.regions) expect(aspect(r.src, wide)).toBeCloseTo(aspect(r.dst, canvas), 6);
    // Speakers start at the left and right halves of the source.
    expect(a!.src.x + a!.src.width / 2).toBeLessThan(0.5);
    expect(b!.src.x + b!.src.width / 2).toBeGreaterThan(0.5);
  });

  it('leaves a gap and puts a divider in it', () => {
    let l = buildLayout('stack', canvas, wide);
    l = rearrange({ ...l, params: { ...l.params, gap: 20, split: 0.4, divider: { width: 6, color: '#ffffff' } } }, canvas, wide);
    const [a, b] = l.regions;
    expect((b!.dst.y - (a!.dst.y + a!.dst.height)) * canvas.height).toBeCloseTo(20 * (canvas.width / 1080), 5);
    expect(a!.dst.height).toBeLessThan(b!.dst.height);
    const [line] = layoutDividers(l, l.regions, canvas);
    expect(line!.height).toBeCloseTo(6);
    const gapMid = ((a!.dst.y + a!.dst.height + b!.dst.y) / 2) * canvas.height;
    expect(line!.y + line!.height / 2).toBeCloseTo(gapMid);
  });

  it('builds every preset inside the canvas', () => {
    for (const mode of ['single', 'stack', 'stack3', 'side', 'pip', 'grid3', 'grid4'] as const) {
      const l = buildLayout(mode, canvas, wide);
      expect(LayoutSchema.safeParse(l).success, mode).toBe(true);
      for (const r of l.regions) {
        expect(r.dst.x, mode).toBeGreaterThanOrEqual(-1e-9);
        expect(r.dst.x + r.dst.width, mode).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.dst.y + r.dst.height, mode).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.src.x, mode).toBeGreaterThanOrEqual(-1e-9);
        expect(r.src.x + r.src.width, mode).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.src.y + r.src.height, mode).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
    expect(buildLayout('grid3', canvas, wide).regions).toHaveLength(3);
    expect(buildLayout('grid4', canvas, wide).regions).toHaveLength(4);
  });

  it('cuts a face cam above the screen, and the next layout starts afresh', () => {
    const item = setFacecamLayout(newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 }), canvas, wide);
    const l = item.layout!;
    expect(isFacecam(l)).toBe(true);
    expect(l.mode).toBe('stack');
    expect(l.regions.map((r) => r.name)).toEqual(['Face cam', 'Screen']);
    expect(l.regions[0]!.dst.height).toBeLessThan(0.4);
    // The camera starts on a corner of the picture, the screen below on its middle.
    expect(l.regions[0]!.src.width).toBeLessThan(0.45);
    expect(l.regions[0]!.src.x + l.regions[0]!.src.width / 2).toBeGreaterThan(0.7);
    expect(l.regions[1]!.src.height).toBeCloseTo(1, 3);
    for (const r of l.regions) expect(aspect(r.src, wide)).toBeCloseTo(aspect(r.dst, canvas), 3);
    // Reset puts the camera back on its corner, not on an even half.
    const moved = {
      ...item,
      layout: { ...l, regions: l.regions.map((r) => ({ ...r, src: { x: 0, y: 0, width: 0.3, height: 0.3 } })) },
    };
    expect(resetRegion(moved, l.regions[0]!.id, canvas, wide).layout!.regions[0]!.src).toEqual(l.regions[0]!.src);
    expect(resetLayout(moved, canvas, wide).layout!.regions.map((r) => r.name)).toEqual(['Face cam', 'Screen']);
    const next = setLayoutMode(item, 'side', canvas, wide).layout!;
    expect(isFacecam(next)).toBe(false);
    expect(next.params.split).toBe(0.5);
    expect(next.regions[0]!.dst.width).toBeCloseTo(next.regions[1]!.dst.width, 2);
  });

  it('puts the picture-in-picture window in its corner', () => {
    const l = buildLayout('pip', canvas, wide);
    const win = l.regions[1]!;
    expect(win.dst.x + win.dst.width).toBeLessThan(1);
    expect(win.dst.y + win.dst.height).toBeLessThan(1);
    expect(win.dst.x).toBeGreaterThan(0.5);
    expect(win.radius).toBe(0);
    expect(win.border).not.toBeNull();
    const tl = rearrange({ ...l, params: { ...l.params, pipCorner: 'top-left' } }, canvas, wide).regions[1]!;
    expect(tl.dst.x).toBeLessThan(0.1);
    expect(tl.dst.y).toBeLessThan(0.1);
  });

  it('keeps the source rectangles you drew when the mode changes', () => {
    let l = buildLayout('stack', canvas, wide);
    const drawn = { x: 0.1, y: 0.2, width: 0.3, height: 0.5 };
    l = { ...l, regions: l.regions.map((r, i) => (i === 0 ? { ...r, src: drawn } : r)) };
    const side = buildLayout('side', canvas, wide, l);
    const sameCentre = (r: { x: number; width: number; y: number; height: number }): [number, number] => [
      r.x + r.width / 2,
      r.y + r.height / 2,
    ];
    expect(sameCentre(side.regions[0]!.src)[0]).toBeCloseTo(sameCentre(drawn)[0], 3);
    expect(side.regions[0]!.id).toBe(l.regions[0]!.id);
    expect(side.mode).toBe('side');
  });

  it('never makes the frames smaller when the layout is switched back and forth', () => {
    const area = (l: { regions: Array<{ src: { width: number; height: number } }> }): number[] =>
      l.regions.map((r) => r.src.width * r.src.height);
    let l = buildLayout('stack', canvas, wide);
    const first = area(l);
    for (let round = 0; round < 4; round++) {
      for (const mode of ['side', 'stack3', 'pip', 'stack'] as const) l = buildLayout(mode, canvas, wide, l);
    }
    expect(area(l)).toEqual(first.map((v) => expect.closeTo(v, 6)));
    // Two speakers never overlap, and the frames fit their windows.
    expect(l.regions[0]!.src.x + l.regions[0]!.src.width).toBeLessThanOrEqual(l.regions[1]!.src.x + 1e-9);
    for (const r of l.regions) expect(aspect(r.src, wide)).toBeCloseTo(aspect(r.dst, canvas), 3);
  });

  it('starts the small window of a picture in picture as a small frame in the corner of the source', () => {
    const l = buildLayout('pip', canvas, wide);
    const small = l.regions[1]!.src;
    expect(small.height).toBeLessThanOrEqual(0.43);
    expect(small.x + small.width).toBeGreaterThan(0.9);
    expect(small.y + small.height).toBeGreaterThan(0.9);
    expect(l.regions[0]!.src.height).toBeCloseTo(1, 3);
  });

  it('fits a source rectangle to a window without leaving the frame', () => {
    const r = fitSrcToDst({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }, { width: 1080, height: 960 }, wide);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(r.y + r.height).toBeLessThanOrEqual(1 + 1e-9);
    expect(aspect(r, wide)).toBeCloseTo(1080 / 960, 6);
    // A rectangle bigger than the frame shrinks to it.
    const big = fitSrcToDst({ x: 0, y: 0, width: 1, height: 1 }, { width: 1080, height: 1920 }, wide);
    expect(big.height).toBeCloseTo(1);
    expect(big.width).toBeLessThan(1);
  });

  it('adds and removes windows, turning a preset into a custom layout', () => {
    const l = buildLayout('side', canvas, wide);
    const more = addRegion(l, canvas, wide);
    expect(more.mode).toBe('custom');
    expect(more.regions).toHaveLength(3);
    expect(new Set(more.regions.map((r) => r.id)).size).toBe(3);
    expect(removeRegion(more, more.regions[2]!.id).regions).toHaveLength(2);
    expect(removeRegion(buildLayout('single', canvas, wide), 'r1').regions).toHaveLength(1);
  });

  it('animates a source rectangle with keyframes (auto-reframing by hand)', () => {
    let item = clip(buildLayout('single', canvas, wide));
    const id = item.layout!.regions[0]!.id;
    const path = regionPath(id, 'src', 'x');
    const x0 = item.layout!.regions[0]!.src.x;
    item = setKeyframe(item, path, 0, 0.1);
    item = setKeyframe(item, path, 2 * S, 0.4);
    expect(valueAt(item, path, S)).toBeCloseTo(0.25);
    const mid = resolveLayout(item, S, canvas, wide)!.regions[0]!;
    expect(mid.src.x).toBeGreaterThan(0.1);
    expect(mid.src.x).toBeLessThan(0.4);
    // Still the shape of its window.
    expect(aspect(mid.src, wide)).toBeCloseTo(aspect(mid.dst, canvas), 6);
    // Writing a value with no keyframes changes the region itself.
    const plain = setPropertyValue(clip(buildLayout('single', canvas, wide)), path, 0, 0.3);
    expect(plain.layout!.regions[0]!.src.x).toBeCloseTo(0.3);
    expect(x0).not.toBeCloseTo(0.3);
  });

  it('animates a window on the canvas', () => {
    let item = clip(buildLayout('pip', canvas, wide));
    const id = item.layout!.regions[1]!.id;
    item = setKeyframe(item, regionPath(id, 'dst', 'x'), 0, 0.05);
    item = setKeyframe(item, regionPath(id, 'dst', 'x'), 2 * S, 0.55);
    const r = resolveLayout(item, S, canvas, wide)!.regions[1]!;
    expect(r.dst.x).toBeCloseTo(0.3);
  });

  it('returns null for a clip without a layout', () => {
    expect(resolveLayout(newVideoItem({ mediaId: 'm', start: 0, duration: S, sourceIn: 0 }), 0, canvas, wide)).toBeNull();
  });

  it('survives a project round trip and a split', () => {
    const item = clip();
    expect(ItemSchema.parse(JSON.parse(JSON.stringify(item)))).toEqual(item);
    const [left, right] = splitItem(item, 2 * S, 'right');
    expect(left.layout).toEqual(item.layout);
    expect(right.layout).toEqual(item.layout);
    expect(right.sourceIn).toBe(2 * S);
  });

  it('rejects a layout with no windows', () => {
    expect(LayoutSchema.safeParse({ mode: 'custom', regions: [] }).success).toBe(false);
  });
});

describe('editing a clip layout', () => {
  const plain = (): VideoItem => newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 });

  it('gives a plain clip a layout and takes it away again', () => {
    const item = setLayoutMode(plain(), 'side', canvas, wide);
    expect(item.layout?.mode).toBe('side');
    expect(item.layout?.regions).toHaveLength(2);
    expect(clearLayout(item).layout).toBeNull();
  });

  it('keeps source keyframes but drops window keyframes when the mode changes', () => {
    let item = setLayoutMode(plain(), 'pip', canvas, wide);
    const id = item.layout!.regions[1]!.id;
    item = setKeyframe(item, regionPath(id, 'src', 'x'), 0, 0.2);
    item = setKeyframe(item, regionPath(id, 'dst', 'x'), 0, 0.2);
    item = setKeyframe(item, 'transform.opacity', 0, 1);
    const next = setLayoutMode(item, 'stack', canvas, wide);
    expect(next.keyframes[regionPath(id, 'src', 'x')]).toBeDefined();
    expect(next.keyframes[regionPath(id, 'dst', 'x')]).toBeUndefined();
    expect(next.keyframes['transform.opacity']).toBeDefined();
    // Taking the layout away removes every region keyframe, and only those.
    const gone = clearLayout(next);
    expect(gone.keyframes[regionPath(id, 'src', 'x')]).toBeUndefined();
    expect(gone.keyframes['transform.opacity']).toBeDefined();
  });

  it('re-arranges the windows when the split or gap changes', () => {
    const item = setLayoutMode(plain(), 'stack', canvas, wide);
    const moved = setLayoutParams(item, { split: 0.3, gap: 40 }, canvas, wide);
    const [a, b] = moved.layout!.regions;
    expect(a!.dst.height).toBeLessThan(item.layout!.regions[0]!.dst.height);
    expect(b!.dst.y).toBeGreaterThan(a!.dst.y + a!.dst.height);
    // Source rectangles stay the shape of their windows.
    for (const r of moved.layout!.regions) expect(aspect(r.src, wide)).toBeCloseTo(aspect(r.dst, canvas), 6);
    // A plain clip has nothing to change.
    expect(setLayoutParams(plain(), { split: 0.3 }, canvas, wide).layout).toBeNull();
  });

  it('changes the background, a window look and the custom flag', () => {
    let item = setLayoutMode(plain(), 'pip', canvas, wide);
    item = setLayoutBackground(item, { type: 'gradient', from: '#000000', to: '#ffffff', angle: 45 });
    expect(item.layout!.background).toMatchObject({ type: 'gradient', angle: 45 });
    item = updateRegion(item, 'r2', { radius: 12, shadow: false });
    expect(item.layout!.regions[1]).toMatchObject({ radius: 12, shadow: false });
    expect(makeCustom(item).layout!.mode).toBe('custom');
    // Custom layouts are not re-arranged by presets.
    const custom = makeCustom(item);
    expect(rearrange(custom.layout!, canvas, wide)).toBe(custom.layout);
  });

  it('shows only the clip, whole, on a canvas the shape of its source while rectangles are drawn', () => {
    const item = setKeyframe(setLayoutMode(plain(), 'stack', canvas, wide), 'transform.opacity', 0, 0.5);
    const other = newVideoItem({ mediaId: 'n', start: 0, duration: S, sourceIn: 0 });
    const short = createShort('s');
    const withTracks = {
      ...short,
      tracks: [
        { ...short.tracks[0]!, items: [item] },
        { ...short.tracks[0]!, id: 'v2', items: [other] },
      ],
    };
    const view = sourceViewShort(withTracks, item.id, wide);
    expect(view.canvas).toMatchObject({ width: 1920, height: 1080 });
    expect(view.tracks[1]!.hidden).toBe(true);
    const shown = view.tracks[0]!.items[0] as VideoItem;
    expect(shown).toMatchObject({ layout: null, fit: 'fit', effects: [], keyframes: {} });
    // The original is untouched.
    expect((withTracks.tracks[0]!.items[0] as VideoItem).layout).not.toBeNull();
  });
});

describe('window shapes', () => {
  const plain = (): VideoItem => newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 });
  const pip = (): VideoItem => setLayoutMode(plain(), 'pip', canvas, wide);
  const px = (r: { x: number; y: number; width: number; height: number }) => ({
    x: r.x * canvas.width,
    y: r.y * canvas.height,
    width: r.width * canvas.width,
    height: r.height * canvas.height,
  });

  it('keeps a picture-in-picture window in its corner by default, square', () => {
    const w = pip().layout!.regions[1]!;
    const p = px(w.dst);
    expect(p.width).toBeCloseTo(p.height);
    expect(p.x + p.width + 40).toBeCloseTo(canvas.width);
    expect(p.y + p.height + 40).toBeCloseTo(canvas.height);
  });

  it('can be any shape and anywhere', () => {
    const item = setLayoutParams(pip(), { pipSize: 0.5, pipAspect: 0.5, pipX: 0.1, pipY: 0.2 }, canvas, wide);
    const w = item.layout!.regions[1]!;
    const p = px(w.dst);
    expect(w.dst.x).toBeCloseTo(0.1);
    expect(w.dst.y).toBeCloseTo(0.2);
    expect(p.width).toBeCloseTo(540);
    expect(p.height).toBeCloseTo(270);
    // What it shows is not stretched.
    expect(aspect(w.src, wide)).toBeCloseTo(aspect(w.dst, canvas), 6);
    // Back to the corner.
    const back = setLayoutParams(item, { pipX: null, pipY: null }, canvas, wide).layout!.regions[1]!;
    expect(px(back.dst).x + px(back.dst).width + 40).toBeCloseTo(canvas.width);
  });

  it('never leaves the canvas, however it is placed or sized', () => {
    const item = setLayoutParams(pip(), { pipSize: 0.9, pipAspect: 5, pipX: 0.9, pipY: 0.95 }, canvas, wide);
    const d = item.layout!.regions[1]!.dst;
    expect(d.x + d.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(d.y + d.height).toBeLessThanOrEqual(1 + 1e-9);
    expect(d.x).toBeGreaterThanOrEqual(0);
    expect(d.y).toBeGreaterThanOrEqual(0);
  });

  it('measures the roundest a corner can be', () => {
    expect(maxWindowRadius({ x: 0, y: 0, width: 1, height: 0.5 }, canvas)).toBeCloseTo(480);
    expect(maxWindowRadius({ x: 0, y: 0, width: 0.5, height: 1 }, canvas)).toBeCloseTo(270);
    expect(maxWindowRadius({ x: 0, y: 0, width: 1, height: 1 }, { width: 540, height: 960 })).toBeCloseTo(540 / 2 / 0.5);
  });

  it('turns a picture-in-picture window into a circle, a rectangle or rounded, and stays picture-in-picture', () => {
    let item = setLayoutParams(pip(), { pipSize: 0.4, pipAspect: 0.6, pipX: 0.3, pipY: 0.3 }, canvas, wide);
    item = setWindowShape(item, item.layout!.regions[1]!.id, 'circle', 0, canvas, wide);
    expect(item.layout!.mode).toBe('pip');
    let w = item.layout!.regions[1]!;
    expect(item.layout!.params.pipAspect).toBe(1);
    expect(w.radius).toBeCloseTo(maxWindowRadius(w.dst, canvas), 3);
    expect(windowShape(w, canvas)).toBe('circle');
    item = setWindowShape(item, w.id, 'rounded', 0, canvas, wide);
    w = item.layout!.regions[1]!;
    expect(w.radius).toBe(48);
    expect(windowShape(w, canvas)).toBe('rounded');
    item = setWindowShape(item, w.id, 'rectangle', 0, canvas, wide);
    expect(item.layout!.regions[1]!.radius).toBe(0);
    expect(windowShape(item.layout!.regions[1]!, canvas)).toBe('rectangle');
  });

  it('shapes a window of a custom layout, and a preset becomes custom when a window is made a circle', () => {
    const custom = makeCustom(setLayoutMode(plain(), 'stack', canvas, wide));
    const id = custom.layout!.regions[0]!.id;
    const circle = setWindowShape(custom, id, 'circle', 0, canvas, wide);
    const w = circle.layout!.regions[0]!;
    const p = px(w.dst);
    expect(p.width).toBeCloseTo(p.height);
    expect(w.radius).toBeCloseTo(p.width / 2);
    // It stays where its centre was.
    const before = px(custom.layout!.regions[0]!.dst);
    expect(p.x + p.width / 2).toBeCloseTo(before.x + before.width / 2);
    expect(p.y + p.height / 2).toBeCloseTo(before.y + before.height / 2);
    const stacked = setLayoutMode(plain(), 'stack', canvas, wide);
    expect(setWindowShape(stacked, stacked.layout!.regions[0]!.id, 'rounded', 0, canvas, wide).layout!.mode).toBe('custom');
  });

  it('makes a window a square (equal sides, same centre) and a square back into a rectangle', () => {
    const custom = makeCustom(setLayoutMode(plain(), 'stack', canvas, wide));
    const id = custom.layout!.regions[0]!.id;
    const before = px(custom.layout!.regions[0]!.dst);
    const square = setWindowShape(custom, id, 'square', 0, canvas, wide);
    const w = square.layout!.regions[0]!;
    const p = px(w.dst);
    expect(p.width).toBeCloseTo(p.height);
    expect(p.width).toBeCloseTo(Math.min(before.width, before.height));
    expect(p.x + p.width / 2).toBeCloseTo(before.x + before.width / 2);
    expect(w.radius).toBe(0);
    expect(windowShape(w, canvas)).toBe('square');
    const back = setWindowShape(square, id, 'rectangle', 0, canvas, wide).layout!.regions[0]!;
    expect(windowShape(back, canvas)).toBe('rectangle');
    expect(px(back.dst).height).toBeCloseTo(px(back.dst).width * 0.75);
  });

  it('turns a picture-in-picture window into a square', () => {
    let item = setLayoutParams(pip(), { pipSize: 0.4, pipAspect: 0.6 }, canvas, wide);
    item = setWindowShape(item, item.layout!.regions[1]!.id, 'square', 0, canvas, wide);
    expect(item.layout!.mode).toBe('pip');
    expect(windowShape(item.layout!.regions[1]!, canvas)).toBe('square');
  });

  it('lets a shape be animated: a circle at a time into a keyframed window writes keyframes there', () => {
    let custom = makeCustom(setLayoutMode(plain(), 'stack', canvas, wide));
    const id = custom.layout!.regions[0]!.id;
    custom = setKeyframe(custom, regionPath(id, 'dst', 'width'), 0, 1);
    const next = setWindowShape(custom, id, 'circle', S, canvas, wide);
    expect(next.keyframes[regionPath(id, 'dst', 'width')]!.length).toBeGreaterThan(1);
  });
});

describe('3 stacked, reflowing and resetting frames', () => {
  const square = { width: 1080, height: 1080 };
  const plain = (): VideoItem => newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 });
  const pip = (): VideoItem => setLayoutMode(plain(), 'pip', canvas, wide);
  const px = (d: { x: number; y: number; width: number; height: number }, c: { width: number; height: number }) => ({
    x: d.x * c.width,
    y: d.y * c.height,
    width: d.width * c.width,
    height: d.height * c.height,
  });

  it('stacks three windows with the gap between them and two dividers', () => {
    const base = buildLayout('stack3', canvas, wide);
    expect(base.regions).toHaveLength(3);
    const l = rearrange({ ...base, params: { ...base.params, gap: 30, divider: { width: 4, color: '#fff' } } }, canvas, wide);
    const [a, b, c] = l.regions.map((r) => px(r.dst, canvas));
    expect(a!.height).toBeCloseTo(b!.height);
    expect(b!.y - (a!.y + a!.height)).toBeCloseTo(30);
    expect(c!.y + c!.height).toBeCloseTo(canvas.height);
    expect(layoutDividers(l, l.regions, canvas)).toHaveLength(2);
  });

  it('arranges a preset again for a square canvas, inside it', () => {
    for (const mode of ['stack', 'stack3', 'pip'] as const) {
      const l = rearrange(buildLayout(mode, canvas, wide), square, wide);
      for (const r of l.regions) {
        expect(r.dst.x + r.dst.width, mode).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.dst.y + r.dst.height, mode).toBeLessThanOrEqual(1 + 1e-9);
      }
    }
  });

  it('keeps a hand-placed square window square when the canvas changes shape', () => {
    let item = makeCustom(setLayoutMode(plain(), 'pip', canvas, wide));
    const id = item.layout!.regions[1]!.id;
    item = setWindowShape(item, id, 'square', 0, canvas, wide);
    const before = px(item.layout!.regions[1]!.dst, canvas);
    expect(before.width).toBeCloseTo(before.height);
    const after = reflowLayout(item.layout!, canvas, square, wide);
    const r = after.regions[1]!;
    const p = px(r.dst, square);
    expect(p.width).toBeCloseTo(p.height);
    expect(r.dst.x + r.dst.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(r.dst.y + r.dst.height).toBeLessThanOrEqual(1 + 1e-9);
    // The main window still fills the arrangement.
    expect(after.regions[0]!.dst).toEqual(after.area);
  });

  it('keeps the arrangement in proportion when the canvas changes shape, and gives it back on the way home', () => {
    const landscape = { width: 1920, height: 1080 };
    const stack = buildLayout('stack', canvas, wide);
    const wideLayout = reflowLayout(stack, canvas, landscape, wide);
    // The 9:16 arrangement fills the height, is centred across, and the background fills the sides.
    expect(wideLayout.area!.height).toBeCloseTo(1);
    expect(wideLayout.area!.width * landscape.width).toBeCloseTo(607.5, 0);
    expect(wideLayout.area!.x).toBeCloseTo((1 - wideLayout.area!.width) / 2);
    for (const r of wideLayout.regions) {
      expect(r.dst.x).toBeGreaterThanOrEqual(wideLayout.area!.x - 1e-9);
      expect(r.dst.x + r.dst.width).toBeLessThanOrEqual(wideLayout.area!.x + wideLayout.area!.width + 1e-9);
    }
    // Each window keeps the proportions it had, so no speaker is squashed.
    stack.regions.forEach((r, i) => {
      expect(aspect(wideLayout.regions[i]!.dst, landscape)).toBeCloseTo(aspect(r.dst, canvas), 3);
      expect(wideLayout.regions[i]!.src).toEqual(r.src);
    });
    // The divider stays inside the arrangement.
    const divider = layoutDividers(
      { ...wideLayout, params: { ...wideLayout.params, divider: { width: 4, color: '#fff' } } },
      wideLayout.regions,
      landscape,
    )[0]!;
    expect(divider.width).toBeCloseTo(wideLayout.area!.width * landscape.width);
    // Back to portrait: the original arrangement, filling the canvas.
    const back = reflowLayout(wideLayout, landscape, canvas, wide);
    expect(back.area).toBeUndefined();
    back.regions.forEach((r, i) => {
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(r.dst[key]).toBeCloseTo(stack.regions[i]!.dst[key], 6);
    });
    // A wider canvas than the arrangement puts it at the bottom, with the rest above it.
    const squareWide = reflowLayout(buildLayout('stack', landscape, wide), landscape, canvas, wide);
    expect(squareWide.area!.y + squareWide.area!.height).toBeCloseTo(1);
    expect(squareWide.area!.width).toBeCloseTo(1);
  });

  it('fits a window of a given shape into a box, bottom aligned', () => {
    const full = { x: 0, y: 0, width: 1, height: 1 };
    const wideBox = containRect(16 / 9, full, canvas, 'bottom');
    expect(wideBox.width).toBe(1);
    expect(wideBox.y + wideBox.height).toBeCloseTo(1);
    expect((wideBox.width * canvas.width) / (wideBox.height * canvas.height)).toBeCloseTo(16 / 9);
    expect(containRect(9 / 16, full, canvas)).toEqual(full);
    const tall = containRect(0.4, full, canvas);
    expect(tall.height).toBe(1);
    expect(tall.x).toBeCloseTo((1 - tall.width) / 2);
  });

  it('grows the part of the video a main window shows when the window is reshaped', () => {
    const src = growSrcToDst({ x: 0.3, y: 0, width: 0.316, height: 1 }, { width: 1080, height: 608 }, wide);
    expect(src.width).toBeCloseTo(1);
    expect(src.height).toBeCloseTo(1);
    const pipLayout = buildLayout('pip', canvas, wide);
    expect(mainRegionId(pipLayout)).toBe(pipLayout.regions[0]!.id);
    expect(mainRegionId(buildLayout('stack', canvas, wide))).toBeNull();
  });

  it('remembers the preset a custom layout came from', () => {
    const item = makeCustom(setLayoutMode(plain(), 'stack3', canvas, wide));
    expect(item.layout!.mode).toBe('custom');
    expect(item.layout!.base).toBe('stack3');
    expect(removeRegion(setLayoutMode(plain(), 'stack', canvas, wide).layout!, 'r1').base).toBe('stack');
  });

  it('puts one frame back, and the layout becomes the preset again when all are back', () => {
    let item = makeCustom(setLayoutMode(plain(), 'stack', canvas, wide));
    const [a, b] = item.layout!.regions;
    item = setWindowShape(item, a!.id, 'circle', 0, canvas, wide);
    item = setWindowShape(item, b!.id, 'square', 0, canvas, wide);
    expect(item.layout!.mode).toBe('custom');
    item = resetRegion(item, a!.id, canvas, wide);
    expect(item.layout!.mode).toBe('custom');
    expect(item.layout!.regions[0]!.radius).toBe(0);
    expect(item.layout!.regions[0]!.dst).toEqual(buildLayout('stack', canvas, wide).regions[0]!.dst);
    item = resetRegion(item, b!.id, canvas, wide);
    expect(item.layout!.mode).toBe('stack');
  });

  it('resets a picture-in-picture window to its corner and default look', () => {
    let item = setLayoutParams(pip(), { pipX: 0.3, pipY: 0.4, pipSize: 0.6, pipRadius: 200 }, canvas, wide);
    item = resetRegion(item, item.layout!.regions[1]!.id, canvas, wide);
    expect(item.layout!.params.pipX).toBeNull();
    expect(item.layout!.params.pipSize).toBeCloseTo(0.38);
    expect(item.layout!.mode).toBe('pip');
  });

  it('resets the whole layout but keeps its background', () => {
    let item = setLayoutParams(setLayoutMode(plain(), 'stack', canvas, wide), { gap: 40, split: 0.3 }, canvas, wide);
    item = setLayoutBackground(item, { type: 'color', color: '#123456' });
    item = resetLayout(makeCustom(item), canvas, wide);
    expect(item.layout!.mode).toBe('stack');
    expect(item.layout!.params.gap).toBe(0);
    expect(item.layout!.background).toEqual({ type: 'color', color: '#123456' });
  });
});

describe('resizing a rectangle by its handles', () => {
  const r0 = { x: 0.3, y: 0.3, width: 0.2, height: 0.1 };
  it('moves only the sides a handle touches', () => {
    const e = resizeRect(r0, 'e', { x: 0.7, y: 0.9 });
    expect(e.x).toBeCloseTo(0.3, 9);
    expect(e.y).toBeCloseTo(0.3, 9);
    expect(e.width).toBeCloseTo(0.4, 9);
    expect(e.height).toBeCloseTo(0.1, 9);
    const nw = resizeRect(r0, 'nw', { x: 0.1, y: 0.2 });
    expect(nw.x).toBeCloseTo(0.1);
    expect(nw.y).toBeCloseTo(0.2);
    expect(nw.x + nw.width).toBeCloseTo(0.5);
    expect(nw.y + nw.height).toBeCloseTo(0.4);
  });
  it('with the centre held (Alt) the opposite side moves the same distance the other way', () => {
    const e = resizeRect(r0, 'e', { x: 0.7, y: 0.3 }, { fromCentre: true });
    expect(e.x).toBeCloseTo(0.1);
    expect(e.width).toBeCloseTo(0.6);
    expect(e.y).toBeCloseTo(0.3);
    expect(e.height).toBeCloseTo(0.1);
    const se = resizeRect(r0, 'se', { x: 0.6, y: 0.5 }, { fromCentre: true });
    expect(se.x + se.width / 2).toBeCloseTo(0.4);
    expect(se.y + se.height / 2).toBeCloseTo(0.35);
  });
  it('keeps the proportions with Shift, on a corner and on a side', () => {
    const ratio = r0.width / r0.height;
    const se = resizeRect(r0, 'se', { x: 0.9, y: 0.4 }, { keepRatio: true });
    expect(se.width / se.height).toBeCloseTo(ratio);
    expect(se.x).toBeCloseTo(0.3);
    expect(se.y).toBeCloseTo(0.3);
    const e = resizeRect(r0, 'e', { x: 0.7, y: 0.9 }, { keepRatio: true });
    expect(e.width / e.height).toBeCloseTo(ratio);
    expect(e.width).toBeCloseTo(0.4);
    // The other direction grows around the middle.
    expect(e.y + e.height / 2).toBeCloseTo(0.35);
  });
  it('Shift and Alt together keep the proportions around the centre, and nothing leaves the frame', () => {
    const both = resizeRect(r0, 'ne', { x: 0.7, y: 0.1 }, { keepRatio: true, fromCentre: true });
    expect(both.width / both.height).toBeCloseTo(r0.width / r0.height);
    expect(both.x + both.width / 2).toBeCloseTo(0.4);
    expect(both.y + both.height / 2).toBeCloseTo(0.35);
    const huge = resizeRect(r0, 'se', { x: 5, y: 5 }, { keepRatio: true, fromCentre: true });
    expect(huge.x).toBeGreaterThanOrEqual(-1e-9);
    expect(huge.y).toBeGreaterThanOrEqual(-1e-9);
    expect(huge.x + huge.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(huge.y + huge.height).toBeLessThanOrEqual(1 + 1e-9);
    expect(huge.width / huge.height).toBeCloseTo(r0.width / r0.height);
  });
  it('never gets smaller than the minimum', () => {
    const tiny = resizeRect(r0, 'w', { x: 0.9, y: 0.3 });
    expect(tiny.width).toBeGreaterThanOrEqual(0.04 - 1e-9);
  });
});

describe('the small window of a picture in picture', () => {
  it('starts with square corners and its frame in the corner of the source, not where a speaker was', () => {
    const stack = buildLayout('stack', canvas, wide);
    const pip = buildLayout('pip', canvas, wide, stack);
    expect(pip.regions[1]!.radius).toBe(0);
    const small = pip.regions[1]!.src;
    expect(small.x + small.width).toBeGreaterThan(0.9);
    expect(small.y + small.height).toBeGreaterThan(0.9);
    // Going on from a picture in picture keeps the frame the user placed.
    const moved = { ...pip, regions: pip.regions.map((r, i) => (i === 1 ? { ...r, src: { ...r.src, x: 0.3, y: 0.2 } } : r)) };
    const again = buildLayout('pip', canvas, wide, moved);
    expect(again.regions[1]!.src.x).toBeCloseTo(0.3, 3);
  });
});

describe('the greyed ghost of the hidden video while positioning a picture', () => {
  const shortOf = (item: VideoItem) => {
    const short = createShort('t');
    return { ...short, canvas: { ...short.canvas, ...canvas }, tracks: [{ ...short.tracks[0]!, items: [item] }] };
  };

  it('adds a see-through copy of the whole video, laid where it would lie if the window did not cut it', () => {
    const item = clip(buildLayout('stack', canvas, wide));
    const base = shortOf(item);
    const region = resolveLayout(item, 0, canvas, wide)!.regions[0]!;
    const ghosted = contentGhostShort(base, item.id, region.id, 0, wide);
    expect(ghosted.tracks).toHaveLength(base.tracks.length + 1);
    const copy = ghosted.tracks.at(-1)!.items[0] as VideoItem;
    expect(copy.transform.opacity).toBeLessThan(1);
    expect(copy.start).toBe(item.start);
    expect(copy.sourceIn).toBe(item.sourceIn);
    expect(copy.layout!.background.type).toBe('none');
    const whole = copy.layout!.regions[0]!;
    expect(whole.src).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    // The whole video has the source's own shape and the window's piece of it lies exactly on the window.
    expect(aspect(whole.dst, canvas)).toBeCloseTo(wide.width / wide.height, 3);
    expect(whole.dst.x + region.src.x * whole.dst.width).toBeCloseTo(region.dst.x, 6);
    expect(whole.dst.y + region.src.y * whole.dst.height).toBeCloseTo(region.dst.y, 6);
    expect(whole.dst.width * region.src.width).toBeCloseTo(region.dst.width, 6);
    // The short itself is untouched (the copy only lives in the preview).
    expect(base.tracks).toHaveLength(1);
  });

  it('returns the short as it is for a clip without a layout or an unknown window', () => {
    const plainItem = newVideoItem({ mediaId: 'm', start: 0, duration: 4 * S, sourceIn: 0 });
    const plain = shortOf(plainItem);
    expect(contentGhostShort(plain, plainItem.id, 'r0', 0, wide)).toBe(plain);
    const item = clip();
    const laid = shortOf(item);
    expect(contentGhostShort(laid, item.id, 'nope', 0, wide)).toBe(laid);
  });
});

describe('stacking the windows like layers', () => {
  const four = (): ReturnType<typeof buildLayout> => buildLayout('grid4', canvas, wide);

  it('moves a window up or down the stack and keeps every window where it is', () => {
    const layout = four();
    const ids = layout.regions.map((r) => r.id);
    const moved = moveRegion(layout, ids[3]!, 1);
    expect(moved.regions.map((r) => r.id)).toEqual([ids[0], ids[3], ids[1], ids[2]]);
    for (const r of moved.regions) expect(r.dst).toEqual(layout.regions.find((o) => o.id === r.id)!.dst);
    // A preset turned custom keeps the preset it came from, so the frames can be reset.
    expect(moved.mode).toBe('custom');
    expect(moved.base).toBe('grid4');
    expect(moveRegion(layout, ids[1]!, 3).regions.map((r) => r.id)).toEqual([ids[0], ids[2], ids[3], ids[1]]);
  });

  it('never moves the main window, nor puts another one below it', () => {
    const layout = four();
    const ids = layout.regions.map((r) => r.id);
    expect(moveRegion(layout, ids[0]!, 2)).toBe(layout);
    expect(moveRegion(layout, ids[2]!, 0).regions.map((r) => r.id)).toEqual([ids[0], ids[2], ids[1], ids[3]]);
    expect(moveRegion(layout, ids[2]!, 99).regions.map((r) => r.id)).toEqual([ids[0], ids[1], ids[3], ids[2]]);
    expect(moveRegion(layout, ids[2]!, 2)).toBe(layout);
    expect(moveRegion(layout, 'nope', 1)).toBe(layout);
  });
});
