import { describe, expect, it } from 'vitest';
import { parseBenchArgs } from './bench';

describe('parseBenchArgs', () => {
  it('returns null without --bench', () => {
    expect(parseBenchArgs(['electron', '.'])).toBeNull();
  });

  it('parses all options and drops unknown tests', () => {
    const args = parseBenchArgs([
      'electron',
      '.',
      '--bench=playback,export,bogus',
      '--bench-media=a.mp4,b.mp4',
      '--bench-seek-media=long.mp4',
      '--bench-out=out',
      '--bench-label=igpu',
      '--bench-gpu=low',
      '--bench-export-seconds=30',
    ]);
    expect(args).toEqual({
      tests: ['playback', 'export'],
      media: ['a.mp4', 'b.mp4'],
      seekMedia: 'long.mp4',
      outDir: 'out',
      label: 'igpu',
      gpu: 'low',
      playbackSeconds: 15,
      exportSeconds: 30,
    });
  });
});
