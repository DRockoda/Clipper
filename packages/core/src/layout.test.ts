import { describe, expect, it } from 'vitest';
import { History } from './history';
import { coverUv, hitTestLayer, layerCorners, layerGeometry, snapToGuides } from './layout';
import { DEFAULT_CROP, DEFAULT_TRANSFORM } from './schema/project';

const canvas = { width: 1080, height: 1920 };
const source = { width: 1920, height: 1080 };

describe('layerGeometry', () => {
  it('fill covers the canvas, fit fits inside it', () => {
    const fill = layerGeometry(canvas, source, { transform: { ...DEFAULT_TRANSFORM }, crop: { ...DEFAULT_CROP }, fit: 'fill' });
    expect(fill.height).toBeCloseTo(1920);
    expect(fill.width).toBeCloseTo(3413.33, 1);
    const fit = layerGeometry(canvas, source, { transform: { ...DEFAULT_TRANSFORM }, crop: { ...DEFAULT_CROP }, fit: 'fit' });
    expect(fit.width).toBeCloseTo(1080);
    expect(fit.height).toBeCloseTo(607.5);
    expect([fit.cx, fit.cy]).toEqual([540, 960]);
  });

  it('crop changes the aspect used for fitting and the UV rect', () => {
    const g = layerGeometry(canvas, source, {
      transform: { ...DEFAULT_TRANSFORM },
      crop: { left: 0.25, right: 0.25, top: 0, bottom: 0 },
      fit: 'fit',
    });
    // 960×1080 visible → fits 1080 wide.
    expect(g.width).toBeCloseTo(1080);
    expect(g.height).toBeCloseTo(1215);
    expect(g.crop).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
  });

  it('rotation moves corners and hit testing follows it', () => {
    const g = {
      ...layerGeometry(canvas, source, { transform: { ...DEFAULT_TRANSFORM, scale: 0.5 }, crop: { ...DEFAULT_CROP }, fit: 'fit' }),
      rotation: Math.PI / 2,
    };
    const [tl] = layerCorners(g);
    expect(tl.x).toBeCloseTo(540 + 151.875);
    expect(hitTestLayer(g, { x: 540, y: 960 + 260 })).toBe(true);
    expect(hitTestLayer(g, { x: 540 + 260, y: 960 })).toBe(false);
  });
});

describe('coverUv', () => {
  it('crops the sides of a landscape source for a vertical canvas', () => {
    const uv = coverUv(canvas, source);
    expect(uv.height).toBe(1);
    expect(uv.width).toBeCloseTo(0.3164, 3);
    expect(uv.x).toBeCloseTo((1 - uv.width) / 2);
  });
});

describe('snapToGuides', () => {
  it('snaps within the threshold only', () => {
    expect(snapToGuides(538, [540, 0], 4)).toEqual({ value: 540, guide: 540 });
    expect(snapToGuides(530, [540], 4)).toEqual({ value: 530, guide: null });
  });
});

describe('History', () => {
  it('undoes and redoes with labels', () => {
    const h = new History<number>();
    let state = 1;
    h.record(state, 'add');
    state = 2;
    h.record(state, 'double');
    state = 4;
    const u1 = h.undo(state)!;
    expect([u1.state, u1.label]).toEqual([2, 'double']);
    state = u1.state;
    expect(h.redoLabel).toBe('double');
    const r = h.redo(state)!;
    expect(r.state).toBe(4);
    state = r.state;
    h.undo(state);
    h.record(2, 'other');
    expect(h.canRedo).toBe(false);
  });

  it('caps its length', () => {
    const h = new History<number>(3);
    for (let i = 0; i < 10; i++) h.record(i, `s${i}`);
    expect(h.size).toBe(3);
  });
});
