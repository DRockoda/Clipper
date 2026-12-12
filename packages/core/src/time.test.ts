import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  formatTimecode,
  parseClock,
  frameDurationMicros,
  frameIndexAt,
  frameStartMicros,
  parseRational,
  secondsToMicros,
  snapToFrame,
} from './time';

const fps30 = { num: 30, den: 1 };
const ntsc = { num: 30000, den: 1001 };

describe('parseRational', () => {
  it('parses ffprobe rates', () => {
    expect(parseRational('30000/1001')).toEqual(ntsc);
    expect(parseRational('25')).toEqual({ num: 25, den: 1 });
  });
  it('rejects empty and zero rates', () => {
    expect(parseRational('0/0')).toBeNull();
    expect(parseRational('')).toBeNull();
    expect(parseRational(undefined)).toBeNull();
    expect(parseRational('abc')).toBeNull();
  });
});

describe('frame math', () => {
  it('computes frame duration', () => {
    expect(frameDurationMicros(fps30)).toBeCloseTo(33333.333, 2);
    expect(frameDurationMicros(ntsc)).toBeCloseTo(33366.667, 2);
  });

  it('round-trips frame index and start time without drift over an hour', () => {
    const lastFrame = 30 * 3600;
    for (const index of [0, 1, 29, 30, 1799, lastFrame]) {
      expect(frameIndexAt(frameStartMicros(index, fps30), fps30)).toBe(index);
      expect(frameIndexAt(frameStartMicros(index, ntsc), ntsc)).toBe(index);
    }
  });

  it('snaps to the nearest frame boundary', () => {
    expect(snapToFrame(secondsToMicros(1.01), fps30)).toBe(1_000_000);
    expect(snapToFrame(secondsToMicros(1.02), fps30)).toBe(1_033_333);
  });
});

describe('formatTimecode', () => {
  it('formats with frames', () => {
    expect(formatTimecode(secondsToMicros(3661.5), fps30)).toBe('01:01:01:15');
  });
  it('formats without fps', () => {
    expect(formatTimecode(secondsToMicros(12.4))).toBe('0:12.40');
    expect(formatTimecode(secondsToMicros(3725.25))).toBe('1:02:05.25');
  });
  it('handles negative times', () => {
    expect(formatTimecode(secondsToMicros(-1.5))).toBe('-0:01.50');
  });
});

describe('formatDuration', () => {
  it('writes hours, minutes and seconds, with hundredths only when there are some', () => {
    expect(formatDuration(75)).toBe('0:01:15');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatDuration(0.37)).toBe('0:00:00.37');
    expect(formatDuration(5.5)).toBe('0:00:05.5');
    expect(formatDuration(59.999)).toBe('0:01:00');
  });
  it('reads back through parseClock', () => {
    for (const s of [0.37, 5.5, 75, 3723]) expect(parseClock(formatDuration(s))).toBeCloseTo(s, 5);
  });
});
