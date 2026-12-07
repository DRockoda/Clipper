import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IngestCancelledError, ingestFile, ingestOverall, isIngestCancelled, type IngestStage } from './ingest';

const STAGES: IngestStage[] = ['fingerprint', 'probe', 'timing', 'process', 'peaks', 'thumbnails', 'done'];

describe('how far an import has got', () => {
  it('only goes forward and ends at 1, with or without a conversion', () => {
    for (const converts of [true, false]) {
      let last = -1;
      for (const stage of STAGES) {
        const v = ingestOverall(stage, 0, converts);
        expect(v).toBeGreaterThanOrEqual(last);
        last = v;
      }
      expect(ingestOverall('done', 1, converts)).toBe(1);
    }
  });

  it('follows the conversion while it runs', () => {
    const a = ingestOverall('process', 0, true);
    const b = ingestOverall('process', 0.5, true);
    const c = ingestOverall('process', 1, true);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    // The next stage starts where the conversion finished.
    expect(ingestOverall('peaks', 0, true)).toBeCloseTo(c);
  });

  it('never goes backwards when the plan turns out to need no conversion', () => {
    // The stages before the plan is known take the same share either way.
    for (const stage of ['fingerprint', 'probe', 'timing'] as const) {
      expect(ingestOverall(stage, 0, false)).toBe(ingestOverall(stage, 0, true));
    }
    expect(ingestOverall('peaks', 0, false)).toBeCloseTo(ingestOverall('process', 0, true));
  });

  it('keeps out-of-range fractions inside 0..1', () => {
    expect(ingestOverall('process', 5, true)).toBeLessThanOrEqual(1);
    expect(ingestOverall('process', -3, true)).toBe(ingestOverall('process', 0, true));
  });
});

describe('cancelling an import', () => {
  it('stops before doing anything when the signal is already aborted', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clipper-ingest-'));
    try {
      const file = join(dir, 'x.mp4');
      await writeFile(file, 'not a video');
      const controller = new AbortController();
      controller.abort();
      const seen: string[] = [];
      const err = await ingestFile(file, { ffmpeg: 'nope', ffprobe: 'nope' }, join(dir, 'cache'), {
        signal: controller.signal,
        onProgress: (p) => seen.push(p.stage),
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(IngestCancelledError);
      expect(isIngestCancelled(err)).toBe(true);
      expect(seen).toEqual([]);
      // Nothing was left in the cache.
      expect(await readdir(dir)).toEqual(['x.mp4']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports a cancel as a cancel, not as the failure of the program it stopped', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'clipper-ingest-'));
    try {
      const file = join(dir, 'y.mp4');
      await writeFile(file, 'not a video');
      const controller = new AbortController();
      // The probe program does not exist, so it fails; aborting while that happens still reads as a cancel.
      const run = ingestFile(file, { ffmpeg: 'nope', ffprobe: 'nope' }, join(dir, 'cache'), {
        signal: controller.signal,
        onProgress: (p) => {
          if (p.stage === 'probe') controller.abort();
        },
      });
      await expect(run).rejects.toBeInstanceOf(IngestCancelledError);
      // The half-made cache folder is gone.
      expect(await readdir(join(dir, 'cache')).catch(() => [])).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
