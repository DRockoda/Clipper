import { describe, expect, it } from 'vitest';
import { dbToGain, placeBuffer } from './audio-scheduler';

const clip = { start: 10, end: 20, sourceIn: 100 };
const anchor = { ctx: 5, timeline: 10 };

describe('placeBuffer', () => {
  it('maps source time to context time through the anchor', () => {
    expect(placeBuffer(clip, { timestamp: 102, duration: 0.5 }, anchor, 10)).toEqual({ when: 7, offset: 0, duration: 0.5 });
  });

  it('trims a buffer that starts before the clip (sourceIn inside the buffer)', () => {
    const p = placeBuffer(clip, { timestamp: 99.9, duration: 0.2 }, anchor, 10)!;
    expect(p.when).toBeCloseTo(5);
    expect(p.offset).toBeCloseTo(0.1);
    expect(p.duration).toBeCloseTo(0.1);
  });

  it('drops buffers that end before the clip starts', () => {
    expect(placeBuffer(clip, { timestamp: 99.9, duration: 0.05 }, anchor, 10)).toBeNull();
    expect(placeBuffer(clip, { timestamp: 99.95, duration: 0.05 }, anchor, 10)).toBeNull();
  });

  it('trims at the clip end and drops buffers past it', () => {
    const p = placeBuffer(clip, { timestamp: 109.9, duration: 0.5 }, anchor, 10)!;
    expect(p.duration).toBeCloseTo(0.1);
    expect(placeBuffer(clip, { timestamp: 110, duration: 0.5 }, anchor, 10)).toBeNull();
  });

  it('skips what lies before the playhead when playback starts mid-clip', () => {
    const p = placeBuffer(clip, { timestamp: 104.8, duration: 0.4 }, { ctx: 1, timeline: 15 }, 15)!;
    expect(p.when).toBeCloseTo(1);
    expect(p.offset).toBeCloseTo(0.2);
    expect(p.duration).toBeCloseTo(0.2);
  });
});

describe('dbToGain', () => {
  it('converts decibels', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(-60)).toBe(0);
  });
});

describe('placeBuffer at other speeds', () => {
  it('maps source time through the rate and returns buffer-time offsets', () => {
    const fast = { start: 10, end: 20, sourceIn: 100, rate: 2 };
    // Source 104 plays at timeline 12 when running at 2×.
    const p = placeBuffer(fast, { timestamp: 104, duration: 1 }, anchor, 10)!;
    expect(p.when).toBeCloseTo(7);
    expect(p.offset).toBeCloseTo(0);
    expect(p.duration).toBeCloseTo(1);
    // Starting mid-buffer: 0.25 s of timeline is 0.5 s of source.
    const q = placeBuffer(fast, { timestamp: 104, duration: 1 }, { ctx: 1, timeline: 12.25 }, 12.25)!;
    expect(q.offset).toBeCloseTo(0.5);
    expect(q.duration).toBeCloseTo(0.5);
  });
});
