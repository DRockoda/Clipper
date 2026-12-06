import { describe, expect, it } from 'vitest';
import { beepOnsets, flashTimes, frameMeans, meanAbsDiff, pairSync } from './av-sync';

describe('av-sync analysis', () => {
  it('finds the first frame of each flash', () => {
    const lumas = [20, 20, 240, 240, 20, 20, 20, 250, 20];
    expect(flashTimes(lumas, 2)).toEqual([1, 3.5]);
  });

  it('averages raw grey frames', () => {
    expect(frameMeans(new Uint8Array([0, 10, 20, 30, 255, 255]), 2)).toEqual([5, 25, 255]);
  });

  it('finds beep onsets after silence, including one at the very start', () => {
    const rate = 1000;
    const s = new Int16Array(3000);
    const beep = (at: number): void => {
      for (let i = at; i < at + 40; i++) s[i] = i % 2 ? 20000 : -20000;
    };
    beep(0);
    beep(1000);
    beep(2500);
    expect(beepOnsets(s, rate)).toEqual([0, 1, 2.5]);
  });

  it('finds sine beeps that fade in (mid-level samples before the peak)', () => {
    const rate = 48000;
    const s = new Int16Array(rate * 2);
    for (const at of [0, 1]) {
      const start = at * rate;
      for (let i = 0; i < 0.04 * rate; i++) {
        const fade = Math.min(1, i / (0.003 * rate));
        s[start + i] = Math.round(26000 * fade * Math.sin((2 * Math.PI * 1000 * i) / rate));
      }
    }
    const onsets = beepOnsets(s, rate);
    expect(onsets).toHaveLength(2);
    expect(onsets[0]!).toBeLessThan(0.002);
    expect(onsets[1]! - 1).toBeLessThan(0.002);
  });

  it('ignores loud samples inside one beep', () => {
    const s = new Int16Array(2000);
    for (let i = 500; i < 540; i++) s[i] = 30000;
    s[545] = 30000; // ringing just after: same beep
    expect(beepOnsets(s, 1000)).toEqual([0.5]);
  });

  it('pairs flashes with the nearest beep', () => {
    const r = pairSync([0, 5, 10], [0.01, 4.98, 10.0, 20]);
    expect(r.pairs).toBe(3);
    expect(r.offsetsMs).toEqual([10, -20, 0]);
    expect(r.maxAbsOffsetMs).toBe(20);
    expect(r.meanOffsetMs).toBeCloseTo(-3.33, 2);
  });

  it('measures bitmap differences on colour channels only', () => {
    const a = new Uint8Array([10, 20, 30, 255, 0, 0, 0, 0]);
    const b = new Uint8Array([13, 20, 27, 0, 0, 0, 0, 255]);
    expect(meanAbsDiff(a, b)).toBe(1);
  });
});
