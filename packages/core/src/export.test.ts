import { describe, expect, it } from 'vitest';
import {
  audioBitrate,
  DEFAULT_EXPORT_OPTIONS,
  estimateBytes,
  expandPattern,
  exportFps,
  exportSize,
  MB,
  normalizeExportOptions,
  platformPreset,
  presetFitsCanvas,
  safeFileName,
  targetBitrates,
  videoBitrate,
} from './export';
import { formatClock, parseClock } from './time';

describe('export sizing', () => {
  it('scales the short side to the resolution, keeping the shape', () => {
    expect(exportSize({ width: 1080, height: 1920 }, { resolution: '720', customWidth: 0 })).toEqual({ width: 720, height: 1280 });
    expect(exportSize({ width: 1920, height: 1080 }, { resolution: '2160', customWidth: 0 })).toEqual({ width: 3840, height: 2160 });
    expect(exportSize({ width: 1080, height: 1350 }, { resolution: '1080', customWidth: 0 })).toEqual({ width: 1080, height: 1350 });
  });

  it('takes a custom width and keeps sizes even', () => {
    expect(exportSize({ width: 1080, height: 1920 }, { resolution: 'custom', customWidth: 601 })).toEqual({ width: 602, height: 1068 });
  });

  it('matches the frame rate or uses the chosen one', () => {
    expect(exportFps({ num: 30000, den: 1001 }, 'match')).toEqual({ num: 30000, den: 1001 });
    expect(exportFps({ num: 30, den: 1 }, '60')).toEqual({ num: 60, den: 1 });
  });
});

describe('bitrates', () => {
  it('grows with quality and shrinks for efficient codecs', () => {
    const size = { width: 1080, height: 1920 };
    const fps = { num: 30, den: 1 };
    expect(videoBitrate(size, fps, 4)).toBeGreaterThan(videoBitrate(size, fps, 0));
    expect(videoBitrate(size, fps, 2, 0.5)).toBe(Math.round(videoBitrate(size, fps, 2) / 2));
  });

  it('picks audio bitrates per format', () => {
    expect(audioBitrate('mp4-h264', 0)).toBe(192_000);
    expect(audioBitrate('mp3', 4)).toBe(320_000);
    expect(audioBitrate('webm-vp9', 2)).toBe(160_000);
    expect(audioBitrate('gif', 2)).toBe(0);
  });

  it('fits a target size, or says why it cannot', () => {
    const r = targetBitrates(10, 60, 'mp4-h264');
    if ('error' in r) throw new Error(r.error);
    expect(((r.video + r.audio) * 60) / 8).toBeLessThan(10 * MB);
    expect(r.audio).toBeLessThanOrEqual(192_000);
    const tooSmall = targetBitrates(1, 600, 'mp4-h264');
    expect('error' in tooSmall && tooSmall.error).toMatch(/at least \d+ MB/);
  });

  it('estimates sizes (none for GIF)', () => {
    const size = { width: 1080, height: 1920 };
    const fps = { num: 30, den: 1 };
    expect(estimateBytes({ format: 'gif', quality: 2, targetSizeMb: null }, size, fps, 10)).toBeNull();
    expect(estimateBytes({ format: 'mp4-h264', quality: 2, targetSizeMb: 20 }, size, fps, 10)).toBeLessThan(20 * MB);
    expect(estimateBytes({ format: 'wav', quality: 2, targetSizeMb: null }, size, fps, 1)).toBe(192_000);
  });
});

describe('presets and options', () => {
  it('checks the frame shape against the preset', () => {
    expect(presetFitsCanvas(platformPreset('tiktok'), { width: 1080, height: 1920 })).toBe(true);
    expect(presetFitsCanvas(platformPreset('square'), { width: 1080, height: 1920 })).toBe(false);
    expect(presetFitsCanvas(platformPreset('x'), { width: 1080, height: 1350 })).toBe(true);
    expect(platformPreset('nope').id).toBe('custom');
  });

  it('keeps GIFs small and slow, and audio free of picture settings', () => {
    const gif = normalizeExportOptions({ ...DEFAULT_EXPORT_OPTIONS, format: 'gif', targetSizeMb: 8 });
    expect(gif.resolution).toBe('480');
    expect(gif.fps).toBe('15');
    expect(gif.targetSizeMb).toBeNull();
    const audio = normalizeExportOptions({ ...DEFAULT_EXPORT_OPTIONS, format: 'mp3', cover: 'start' });
    expect(audio.cover).toBe('none');
    const back = normalizeExportOptions({ ...gif, format: 'mp4-h264' });
    expect(back.resolution).toBe('720');
    expect(back.fps).toBe('match');
  });
});

describe('file names', () => {
  const values = {
    project: 'My Pod',
    short: 'Hot take',
    preset: 'TikTok',
    width: 1080,
    height: 1920,
    index: 3,
    date: new Date(2026, 11, 6, 9, 5),
  };

  it('expands the pattern', () => {
    expect(expandPattern('{project} - {short}', values)).toBe('My Pod - Hot take');
    expect(expandPattern('{project}_{date}_{time}_{index}', values)).toBe('My Pod_2026-12-06_09-05_03');
    expect(expandPattern('{short} {width}x{height} {unknown}', values)).toBe('Hot take 1080x1920 {unknown}');
  });

  it('makes names Windows accepts', () => {
    expect(safeFileName('a/b\\c:d*e?"f"<g>|h')).toBe('a_b_c_d_e__f__g__h');
    expect(safeFileName('  name...  ')).toBe('name');
    expect(safeFileName('CON')).toBe('_CON');
    expect(safeFileName('')).toBe('export');
    expect(safeFileName('x'.repeat(300))).toHaveLength(150);
  });
});

describe('clock text', () => {
  it('parses and formats', () => {
    expect(parseClock('1:02:00')).toBe(3720);
    expect(parseClock('62:00')).toBe(3720);
    expect(parseClock('90')).toBe(90);
    expect(parseClock('1h2m')).toBe(3720);
    expect(parseClock('1:x')).toBeNull();
    expect(formatClock(3720)).toBe('1:02:00');
    expect(formatClock(65)).toBe('1:05');
  });
});
