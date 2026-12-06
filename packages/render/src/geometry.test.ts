import { describe, expect, it } from 'vitest';
import { containRect, coverCrop, rotatedSize } from './geometry';

describe('coverCrop', () => {
  it('crops the sides of a landscape source for a portrait canvas', () => {
    const crop = coverCrop(1920, 1080, 1080, 1920);
    expect(crop.height).toBe(1);
    expect(crop.width).toBeCloseTo(1080 / 1920 / (1920 / 1080), 6);
    expect(crop.x + crop.width / 2).toBeCloseTo(0.5, 6);
  });

  it('crops top and bottom of a tall source for a wide box', () => {
    const crop = coverCrop(1080, 1920, 1920, 1080);
    expect(crop.width).toBe(1);
    expect(crop.y + crop.height / 2).toBeCloseTo(0.5, 6);
  });

  it('is the full image when aspects match', () => {
    expect(coverCrop(1920, 1080, 1280, 720)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

describe('containRect', () => {
  it('letterboxes a landscape source inside a portrait box', () => {
    const r = containRect(1920, 1080, { x: 0, y: 0, width: 1080, height: 1920 });
    expect(r.width).toBe(1080);
    expect(r.height).toBeCloseTo(607.5, 6);
    expect(r.y).toBeCloseTo((1920 - 607.5) / 2, 6);
  });
});

describe('rotatedSize', () => {
  it('swaps for quarter turns', () => {
    expect(rotatedSize(1920, 1080, 90)).toEqual({ width: 1080, height: 1920 });
    expect(rotatedSize(1920, 1080, 180)).toEqual({ width: 1920, height: 1080 });
  });
});
