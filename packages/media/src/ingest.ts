import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { classifyMedia, type IngestPlan } from './classify';
import {
  audioPcmArgs,
  filmstripLayout,
  INGEST_HARDWARE_ENCODERS,
  optimizeArgs,
  packetTimingArgs,
  probeArgs,
  remuxArgs,
  thumbFramesArgs,
  tileArgs,
  type FilmstripLayout,
  type VideoEncoder,
} from './ffmpeg-args';
import { fingerprintFile } from './fingerprint';
import { bytesToFloat32, computePeaks } from './peaks';
import { parseFfprobeJson, type MediaProbe } from './probe';
import { runProcess } from './run';
import {
  analyzeFrameTiming,
  keyframeStats,
  parseKeyframeTimes,
  parsePacketTimes,
  type FrameTimingStats,
  type KeyframeStats,
} from './timing';

/** Bump when the ingest output format changes, so stale cache entries are rebuilt. */
export const INGEST_CACHE_VERSION = 2;

/** Sources whose keyframes are further apart than this get a seek-friendly copy (docs/adr/0002). */
export const SEEK_COPY_GOP_SEC = 2;

export interface IngestTools {
  ffmpeg: string;
  ffprobe: string;
}

export type IngestStage = 'fingerprint' | 'probe' | 'timing' | 'process' | 'peaks' | 'thumbnails' | 'done';

export interface IngestProgress {
  stage: IngestStage;
  /** 0..1 within the current stage (only meaningful for "process"). */
  fraction: number;
  /** 0..1 over the whole import, never going backwards. */
  overall: number;
}

/**
 * What share of the whole import each stage takes. The first three run one after the other; a conversion, the waveform and the
 * thumbnails then run together, so how far the import has got is the sum of what each of them has done.
 */
const STAGE_WEIGHTS: Record<IngestStage, { copy: number; plain: number }> = {
  fingerprint: { copy: 0.01, plain: 0.01 },
  probe: { copy: 0.02, plain: 0.02 },
  timing: { copy: 0.02, plain: 0.02 },
  process: { copy: 0.6, plain: 0 },
  peaks: { copy: 0.1, plain: 0.3 },
  thumbnails: { copy: 0.25, plain: 0.65 },
  done: { copy: 0, plain: 0 },
};
const STAGE_ORDER: IngestStage[] = ['fingerprint', 'probe', 'timing', 'process', 'peaks', 'thumbnails'];
/** The stages that run at the same time. */
const PARALLEL_STAGES: IngestStage[] = ['process', 'peaks', 'thumbnails'];

/**
 * How far an import has got, 0..1, from how far each stage has got (0..1 each, missing = not started). `converts` is whether
 * the file is being remuxed or re-encoded; until that is known it is false.
 */
export function ingestProgress(fractions: Partial<Record<IngestStage, number>>, converts: boolean): number {
  const key = converts ? 'copy' : 'plain';
  let total = 0;
  for (const s of STAGE_ORDER) total += STAGE_WEIGHTS[s][key] * Math.min(1, Math.max(0, fractions[s] ?? 0));
  return Math.min(1, total);
}

/** The same for an import that is at `stage`, with the stages before it finished (as if they ran one after the other). */
export function ingestOverall(stage: IngestStage, fraction: number, converts: boolean): number {
  if (stage === 'done') return 1;
  const fractions: Partial<Record<IngestStage, number>> = {};
  for (const s of STAGE_ORDER) {
    if (s === stage) {
      fractions[s] = fraction;
      break;
    }
    fractions[s] = 1;
  }
  return ingestProgress(fractions, converts);
}

/** Thrown when an import is stopped by its AbortSignal. */
export class IngestCancelledError extends Error {
  constructor() {
    super('Import cancelled');
    this.name = 'IngestCancelledError';
  }
}

export const isIngestCancelled = (err: unknown): boolean => err instanceof IngestCancelledError;

export interface FilmstripInfo extends FilmstripLayout {
  path: string;
}

export interface IngestResult {
  cacheVersion: number;
  source: string;
  fingerprint: string;
  probe: MediaProbe;
  timing: FrameTimingStats | null;
  keyframes: KeyframeStats | null;
  plan: IngestPlan;
  /** The file the editor should decode: the original, or the remuxed/optimized copy. */
  playablePath: string;
  /** Waveform peaks file (Float32 min/max pairs at `peaksPerSecond`), if the file has audio. */
  peaksPath: string | null;
  peaksPerSecond: number;
  /** Thumbnail sprite for the timeline, if the file has video. */
  filmstrip: FilmstripInfo | null;
  /** True when keyframes are far apart and a seek-friendly copy should be made in the background. */
  seekCopyRecommended: boolean;
  /** The seek-friendly copy (1 s keyframes), once made by makeSeekCopy(). */
  seekPath: string | null;
  /** Milliseconds spent in each stage. */
  timingsMs: Partial<Record<IngestStage, number>>;
  fromCache: boolean;
}

export interface IngestOptions {
  onProgress?: (progress: IngestProgress) => void;
  signal?: AbortSignal;
  /** Re-run even if a cached result exists. */
  force?: boolean;
}

/** Hardware encoders that failed on this machine (no such card, no driver): not tried again. */
const brokenEncoders = new Set<VideoEncoder>();

const PEAKS_SAMPLE_RATE = 8000;
const PEAKS_PER_SECOND = 100;

/**
 * Prepares a file for the editor (see the stages above). Passing a `signal` makes it cancellable: a running ffmpeg or
 * ffprobe is stopped, whatever was half made is deleted from the cache and IngestCancelledError is thrown.
 */
export async function ingestFile(
  source: string,
  tools: IngestTools,
  cacheRoot: string,
  options: IngestOptions = {},
): Promise<IngestResult> {
  let partialDir: string | null = null;
  try {
    return await ingestSteps(source, tools, cacheRoot, options, (dir) => (partialDir = dir));
  } catch (err) {
    if (!options.signal?.aborted) throw err;
    if (partialDir) await rm(partialDir, { recursive: true, force: true }).catch(() => undefined);
    throw new IngestCancelledError();
  }
}

async function ingestSteps(
  source: string,
  tools: IngestTools,
  cacheRoot: string,
  options: IngestOptions,
  startedFresh: (dir: string) => void,
): Promise<IngestResult> {
  const timingsMs: IngestResult['timingsMs'] = {};
  let converts = false;
  const fractions: Partial<Record<IngestStage, number>> = {};
  let overallSoFar = 0;
  const report = (stage: IngestStage, fraction = 0): void => {
    fractions[stage] = fraction;
    if (stage === 'done') {
      options.onProgress?.({ stage, fraction: 1, overall: 1 });
      return;
    }
    // Never backwards, even when the plan turns out to change what the stages weigh.
    overallSoFar = Math.max(overallSoFar, ingestProgress(fractions, converts));
    // The stage named is the one with the most still to do (they run together), so the label does not flicker.
    const key = converts ? 'copy' : 'plain';
    const running = PARALLEL_STAGES.filter((s) => s in fractions && (fractions[s] ?? 0) < 1);
    const shown = running.length ? running.reduce((best, s) => (rest(s, key) > rest(best, key) ? s : best)) : stage;
    options.onProgress?.({ stage: shown, fraction: fractions[shown] ?? fraction, overall: overallSoFar });
  };
  const rest = (s: IngestStage, key: 'copy' | 'plain'): number => STAGE_WEIGHTS[s][key] * (1 - (fractions[s] ?? 0));
  const timed = async <T>(stage: IngestStage, fn: () => Promise<T>): Promise<T> => {
    if (options.signal?.aborted) throw new IngestCancelledError();
    report(stage);
    const t0 = performance.now();
    try {
      const value = await fn();
      report(stage, 1);
      return value;
    } finally {
      timingsMs[stage] = Math.round(performance.now() - t0);
    }
  };

  const fingerprint = await timed('fingerprint', () => fingerprintFile(source));
  const dir = join(cacheRoot, fingerprint);
  const manifestPath = join(dir, 'ingest.json');

  if (!options.force) {
    const cached = await readCachedResult(manifestPath, source);
    if (cached) {
      // Marks the folder as recently used, so cache trimming removes older media first.
      const now = new Date();
      await utimes(manifestPath, now, now).catch(() => undefined);
      report('done', 1);
      return { ...cached, fromCache: true };
    }
  }
  // A folder that held no finished import is deleted again if this one is cancelled.
  if (
    !(await stat(manifestPath).then(
      () => true,
      () => false,
    ))
  )
    startedFresh(dir);
  await mkdir(dir, { recursive: true });

  const probe = await timed('probe', async () => {
    const { stdout } = await runProcess(tools.ffprobe, probeArgs(source), { captureStdout: true, signal: options.signal });
    return parseFfprobeJson(JSON.parse(stdout.toString('utf8')));
  });

  let timing: FrameTimingStats | null = null;
  let keyframes: KeyframeStats | null = null;
  if (probe.video && !probe.isStillImage) {
    await timed('timing', async () => {
      const { stdout } = await runProcess(tools.ffprobe, packetTimingArgs(source), { captureStdout: true, signal: options.signal });
      const csv = stdout.toString('utf8');
      const times = parsePacketTimes(csv);
      timing = analyzeFrameTiming(times);
      keyframes = keyframeStats(parseKeyframeTimes(csv), times);
    });
  }

  const plan = classifyMedia(probe, timing, extname(source));

  let playablePath = source;
  converts = plan.action !== 'use-original';
  if (converts) playablePath = join(dir, `${plan.action}${plan.kind === 'audio' ? '.flac' : '.mp4'}`);

  // The conversion, the waveform and the thumbnails do not depend on each other (the thumbnails are taken from the source), so
  // they run together: the import takes as long as the slowest of them, not all of them added up. If one fails the others stop.
  const stop = new AbortController();
  const onAbort = (): void => stop.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const signal = stop.signal;
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      stop.abort();
      throw err;
    }
  };

  const doProcess = async (): Promise<void> => {
    if (!converts) return;
    const run = (encoder: VideoEncoder): Promise<unknown> =>
      runProcess(
        tools.ffmpeg,
        plan.action === 'remux' ? remuxArgs(source, playablePath, plan, probe) : optimizeArgs(source, playablePath, plan, probe, encoder),
        { durationSec: probe.durationSec, signal, onProgress: (fraction) => report('process', fraction) },
      );
    await timed('process', async () => {
      if (plan.action === 'optimize' && plan.kind === 'video') {
        // A graphics card encodes several times faster than the processor; where there is none, or it cannot, the next one is tried.
        for (const encoder of INGEST_HARDWARE_ENCODERS) {
          if (brokenEncoders.has(encoder)) continue;
          try {
            await run(encoder);
            return;
          } catch (err) {
            if (signal.aborted) throw err;
            brokenEncoders.add(encoder);
          }
        }
      }
      await run('libx264');
    });
  };

  const doPeaks = async (): Promise<string | null> => {
    if (!probe.audio) return null;
    return timed('peaks', async () => {
      const expected = Math.max(1, (probe.durationSec ?? 0) * PEAKS_SAMPLE_RATE * 4);
      let lastShown = 0;
      const { stdout } = await runProcess(tools.ffmpeg, audioPcmArgs(source, PEAKS_SAMPLE_RATE), {
        captureStdout: true,
        signal,
        onBytes: (bytes) => {
          const fraction = Math.min(0.99, bytes / expected);
          if (fraction - lastShown >= 0.01) {
            lastShown = fraction;
            report('peaks', fraction);
          }
        },
      });
      const peaks = computePeaks(bytesToFloat32(stdout), PEAKS_SAMPLE_RATE / PEAKS_PER_SECOND);
      const out = join(dir, 'peaks.f32');
      await writeFile(out, Buffer.from(peaks.buffer));
      return out;
    });
  };

  const doThumbnails = async (): Promise<FilmstripInfo | null> => {
    if (plan.kind !== 'video' || !probe.durationSec) return null;
    const durationSec = probe.durationSec;
    const kf = keyframes as KeyframeStats | null;
    return timed('thumbnails', async () => {
      const layout = filmstripLayout(durationSec);
      const out = join(dir, 'filmstrip.jpg');
      const framesDir = join(dir, 'thumbs');
      // Only keyframes are decoded when there is one at least as often as a thumbnail is wanted (or the file is long).
      const keyframesOnly = durationSec > 120 || (!!kf && !kf.lowerBound && kf.maxSec <= layout.intervalSec);
      const makeFrames = async (hwaccel: boolean): Promise<void> => {
        await rm(framesDir, { recursive: true, force: true });
        await mkdir(framesDir, { recursive: true });
        await runProcess(tools.ffmpeg, thumbFramesArgs(source, join(framesDir, 't_%04d.jpg'), layout, { keyframesOnly, hwaccel }), {
          durationSec,
          signal,
          onProgress: (fraction) => report('thumbnails', Math.min(0.95, fraction * 0.95)),
        });
        if (!(await readdir(framesDir)).length) throw new Error('no thumbnails');
      };
      try {
        // (Letting the graphics card decode was tried: for thumbnails it is several times slower than the processor.)
        await makeFrames(false);
        await runProcess(tools.ffmpeg, tileArgs(join(framesDir, 't_%04d.jpg'), out, layout), { signal });
        await stat(out);
        return { ...layout, path: out };
      } catch {
        return null; // thumbnails are nice to have; never fail an import over them
      } finally {
        await rm(framesDir, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  };

  let peaksPath: string | null = null;
  let filmstrip: FilmstripInfo | null = null;
  try {
    // Wait for all three, also when one fails: the others are stopped by then, and nothing is left running or writing to the cache.
    const done = await Promise.allSettled([guard(doProcess), guard(doPeaks), guard(doThumbnails)]);
    const failed = done.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (done[1]?.status === 'fulfilled') peaksPath = done[1].value;
    if (done[2]?.status === 'fulfilled') filmstrip = done[2].value;
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }

  // Thumbnails never fail an import, so a cancel during them is only noticed here.
  if (options.signal?.aborted) throw new IngestCancelledError();

  const kf = keyframes as KeyframeStats | null;
  const seekCopyRecommended = plan.kind === 'video' && plan.action !== 'optimize' && !!kf && kf.maxSec > SEEK_COPY_GOP_SEC;

  const result: IngestResult = {
    cacheVersion: INGEST_CACHE_VERSION,
    source,
    fingerprint,
    probe,
    timing,
    keyframes,
    plan,
    playablePath,
    peaksPath,
    peaksPerSecond: PEAKS_PER_SECOND,
    filmstrip,
    seekCopyRecommended,
    seekPath: null,
    timingsMs,
    fromCache: false,
  };
  await writeFile(manifestPath, JSON.stringify(result, null, 2));
  report('done', 1);
  return result;
}

/**
 * Makes the seek-friendly copy (same encode as "optimize": 1 s keyframes) for a long-GOP source,
 * records it in the cache manifest and returns the updated result. Meant for a background queue.
 */
export async function makeSeekCopy(
  result: IngestResult,
  tools: IngestTools,
  cacheRoot: string,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<IngestResult> {
  if (result.seekPath || !result.seekCopyRecommended) return result;
  const dir = join(cacheRoot, result.fingerprint);
  const output = join(dir, 'seek.mp4');
  // Video only: audio keeps playing from the playable file, so the copy only needs short GOPs.
  const plan: IngestPlan = { ...result.plan, action: 'optimize', audio: 'none' };
  await runProcess(tools.ffmpeg, optimizeArgs(result.playablePath, output, plan, result.probe), {
    durationSec: result.probe.durationSec,
    signal: options.signal,
    onProgress: options.onProgress,
    lowPriority: true,
  });
  const next = { ...result, seekPath: output };
  await writeFile(join(dir, 'ingest.json'), JSON.stringify({ ...next, fromCache: false }, null, 2));
  return next;
}

async function readCachedResult(manifestPath: string, source: string): Promise<IngestResult | null> {
  try {
    const parsed = JSON.parse(await readFile(manifestPath, 'utf8')) as IngestResult;
    if (parsed.cacheVersion !== INGEST_CACHE_VERSION) return null;
    await stat(parsed.playablePath); // derived file still exists
    if (parsed.seekPath) await stat(parsed.seekPath).catch(() => (parsed.seekPath = null));
    return { ...parsed, source };
  } catch {
    return null;
  }
}

/** Deletes the cache entry for a fingerprint (used by "Clear cache" and tests). */
export async function removeCacheEntry(cacheRoot: string, fingerprint: string): Promise<void> {
  await rm(join(cacheRoot, fingerprint), { recursive: true, force: true });
}
