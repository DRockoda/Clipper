import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { classifyMedia, type IngestPlan } from './classify';
import { audioPcmArgs, optimizeArgs, packetTimingArgs, probeArgs, remuxArgs } from './ffmpeg-args';
import { fingerprintFile } from './fingerprint';
import { bytesToFloat32, computePeaks } from './peaks';
import { parseFfprobeJson, type MediaProbe } from './probe';
import { runProcess } from './run';
import { analyzeFrameTiming, parsePacketTimes, type FrameTimingStats } from './timing';

/** Bump when the ingest output format changes, so stale cache entries are rebuilt. */
export const INGEST_CACHE_VERSION = 1;

export interface IngestTools {
  ffmpeg: string;
  ffprobe: string;
}

export type IngestStage = 'fingerprint' | 'probe' | 'timing' | 'process' | 'peaks' | 'done';

export interface IngestProgress {
  stage: IngestStage;
  /** 0..1 within the current stage (only meaningful for "process"). */
  fraction: number;
}

export interface IngestResult {
  cacheVersion: number;
  source: string;
  fingerprint: string;
  probe: MediaProbe;
  timing: FrameTimingStats | null;
  plan: IngestPlan;
  /** The file the editor should decode: the original, or the remuxed/optimized copy. */
  playablePath: string;
  /** Waveform peaks file (Float32 min/max pairs at PEAKS_PER_SECOND), if the file has audio. */
  peaksPath: string | null;
  peaksPerSecond: number;
  /** Milliseconds spent in each stage (for the Stage 0 measurements). */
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

export async function ingestFile(
  source: string,
  tools: IngestTools,
  cacheRoot: string,
  options: IngestOptions = {},
): Promise<IngestResult> {
  const timingsMs: IngestResult['timingsMs'] = {};
  const report = (stage: IngestStage, fraction = 0): void => options.onProgress?.({ stage, fraction });
  const timed = async <T>(stage: IngestStage, fn: () => Promise<T>): Promise<T> => {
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
      report('done', 1);
      return { ...cached, fromCache: true };
    }
  }
  await mkdir(dir, { recursive: true });

  const probe = await timed('probe', async () => {
    const { stdout } = await runProcess(tools.ffprobe, probeArgs(source), { captureStdout: true, signal: options.signal });
    return parseFfprobeJson(JSON.parse(stdout.toString('utf8')));
  });

  const timing =
    probe.video && !probe.isStillImage
      ? await timed('timing', async () => {
          const { stdout } = await runProcess(tools.ffprobe, packetTimingArgs(source), {
            captureStdout: true,
            signal: options.signal,
          });
          return analyzeFrameTiming(parsePacketTimes(stdout.toString('utf8')));
        })
      : null;

  const plan = classifyMedia(probe, timing, extname(source));

  let playablePath = source;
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

  const result: IngestResult = {
    cacheVersion: INGEST_CACHE_VERSION,
    source,
    fingerprint,
    probe,
    timing,
    plan,
    playablePath,
    peaksPath,
    peaksPerSecond: PEAKS_PER_SECOND,
    timingsMs,
    fromCache: false,
  };
  await writeFile(manifestPath, JSON.stringify(result, null, 2));
  report('done', 1);
  return result;
}

async function readCachedResult(manifestPath: string, source: string): Promise<IngestResult | null> {
  try {
    const parsed = JSON.parse(await readFile(manifestPath, 'utf8')) as IngestResult;
    if (parsed.cacheVersion !== INGEST_CACHE_VERSION) return null;
    await stat(parsed.playablePath); // derived file still exists
    return { ...parsed, source };
  } catch {
    return null;
  }
}

/** Deletes the cache entry for a fingerprint (used by "Clear cache" and tests). */
export async function removeCacheEntry(cacheRoot: string, fingerprint: string): Promise<void> {
  await rm(join(cacheRoot, fingerprint), { recursive: true, force: true });
}
