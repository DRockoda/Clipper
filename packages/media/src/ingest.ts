import { mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { classifyMedia, type IngestPlan } from './classify';
import {
  audioPcmArgs,
  filmstripArgs,
  filmstripLayout,
  optimizeArgs,
  packetTimingArgs,
  probeArgs,
  remuxArgs,
  type FilmstripLayout,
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

/** What share of the whole import each stage takes (the three before the plan is known, then the rest of what is left). */
const STAGE_WEIGHTS: Record<IngestStage, { copy: number; plain: number }> = {
  fingerprint: { copy: 0.02, plain: 0.02 },
  probe: { copy: 0.05, plain: 0.05 },
  timing: { copy: 0.1, plain: 0.1 },
  process: { copy: 0.55, plain: 0 },
  peaks: { copy: 0.15, plain: 0.45 },
  thumbnails: { copy: 0.13, plain: 0.38 },
  done: { copy: 0, plain: 0 },
};
const STAGE_ORDER: IngestStage[] = ['fingerprint', 'probe', 'timing', 'process', 'peaks', 'thumbnails'];

/**
 * How far an import has got, 0..1: the stages are weighted by how long they usually take. `converts` is whether the
 * file is being remuxed or re-encoded (a long stage that reports its own progress); until that is known it is false.
 */
export function ingestOverall(stage: IngestStage, fraction: number, converts: boolean): number {
  if (stage === 'done') return 1;
  const key = converts ? 'copy' : 'plain';
  let done = 0;
  for (const s of STAGE_ORDER) {
    if (s === stage) break;
    done += STAGE_WEIGHTS[s][key];
  }
  const within = stage === 'process' ? Math.min(1, Math.max(0, fraction)) : 0;
  return Math.min(1, done + STAGE_WEIGHTS[stage][key] * within);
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
  const report = (stage: IngestStage, fraction = 0): void =>
    options.onProgress?.({ stage, fraction, overall: ingestOverall(stage, fraction, converts) });
  const timed = async <T>(stage: IngestStage, fn: () => Promise<T>): Promise<T> => {
    if (options.signal?.aborted) throw new IngestCancelledError();
    report(stage);
    const t0 = performance.now();
    try {
      return await fn();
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
  if (plan.action !== 'use-original') {
    const ext = plan.kind === 'audio' ? '.flac' : '.mp4';
    const output = join(dir, `${plan.action}${ext}`);
    const args = plan.action === 'remux' ? remuxArgs(source, output, plan, probe) : optimizeArgs(source, output, plan, probe);
    await timed('process', () =>
      runProcess(tools.ffmpeg, args, {
        durationSec: probe.durationSec,
        signal: options.signal,
        onProgress: (fraction) => report('process', fraction),
      }),
    );
    playablePath = output;
  }

  let peaksPath: string | null = null;
  if (probe.audio) {
    peaksPath = await timed('peaks', async () => {
      const { stdout } = await runProcess(tools.ffmpeg, audioPcmArgs(source, PEAKS_SAMPLE_RATE), {
        captureStdout: true,
        signal: options.signal,
      });
      const peaks = computePeaks(bytesToFloat32(stdout), PEAKS_SAMPLE_RATE / PEAKS_PER_SECOND);
      const out = join(dir, 'peaks.f32');
      await writeFile(out, Buffer.from(peaks.buffer));
      return out;
    });
  }

  let filmstrip: FilmstripInfo | null = null;
  if (plan.kind === 'video' && probe.durationSec) {
    const durationSec = probe.durationSec;
    filmstrip = await timed('thumbnails', async () => {
      const layout = filmstripLayout(durationSec);
      const out = join(dir, 'filmstrip.jpg');
      try {
        await runProcess(tools.ffmpeg, filmstripArgs(playablePath, out, layout, durationSec), { signal: options.signal });
        await stat(out);
        return { ...layout, path: out };
      } catch {
        return null; // thumbnails are nice to have; never fail an import over them
      }
    });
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
