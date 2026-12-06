import { rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { IngestResult, IngestTools } from './ingest';
import { runProcess } from './run';

const PROGRESS = ['-progress', 'pipe:1', '-nostats'];

// ------------------------------------------------------------------ noise reduction

export type DenoiseLevel = 'light' | 'strong';

/**
 * FFT noise reduction with an adaptive noise floor (`tn=1` follows noise that changes over time,
 * like a fan speeding up). A gentle high-pass removes rumble first. "Strong" cuts deeper and runs
 * a second, milder pass to clean up what the first leaves behind.
 */
export function denoiseFilter(level: DenoiseLevel): string {
  return level === 'light' ? 'highpass=f=70,afftdn=nr=12:nf=-50:tn=1' : 'highpass=f=90,afftdn=nr=24:nf=-42:tn=1,afftdn=nr=8:nf=-50:tn=1';
}

/** Cleaned copy of a file's first audio stream: lossless FLAC at 48 kHz, starting at time 0 like the source. */
export function denoiseArgs(input: string, output: string, level: DenoiseLevel): string[] {
  return [
    '-hide_banner',
    '-y',
    '-i',
    input,
    '-map',
    '0:a:0',
    '-vn',
    '-af',
    denoiseFilter(level),
    '-ar',
    '48000',
    '-c:a',
    'flac',
    ...PROGRESS,
    output,
  ];
}

export function denoisedPath(cacheRoot: string, fingerprint: string, level: DenoiseLevel): string {
  return join(cacheRoot, fingerprint, `denoise-${level}.flac`);
}

/**
 * Makes (or finds) the noise-reduced copy of a file's sound in its cache folder. Preview and
 * export both play this copy, so they sound the same (SPEC §6.8).
 */
export async function makeDenoisedCopy(
  result: Pick<IngestResult, 'fingerprint' | 'playablePath' | 'probe'>,
  tools: IngestTools,
  cacheRoot: string,
  level: DenoiseLevel,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const output = denoisedPath(cacheRoot, result.fingerprint, level);
  if (await exists(output)) return output;
  // Written under a temporary name and renamed when complete, so a cancelled job never leaves a
  // half file that looks finished.
  const partial = output.replace(/\.flac$/, '.part.flac');
  try {
    await runProcess(tools.ffmpeg, denoiseArgs(result.playablePath, partial, level), {
      durationSec: result.probe.durationSec,
      signal: options.signal,
      onProgress: options.onProgress,
      lowPriority: true,
    });
    await rename(partial, output);
  } catch (err) {
    await rm(partial, { force: true }).catch(() => undefined);
    throw err;
  }
  return output;
}

// ------------------------------------------------------------------ loudness normalization

export interface LoudnessTarget {
  /** Integrated loudness, LUFS. */
  integrated: number;
  /** Maximum true peak, dBTP. */
  truePeak: number;
  /** Loudness range, LU (only used when FFmpeg has to fall back to dynamic mode). */
  range: number;
}

/** What shorts platforms normalize to (SPEC §6.8). */
export const SHORTS_LOUDNESS: LoudnessTarget = { integrated: -14, truePeak: -1, range: 11 };

/** First-pass measurement from FFmpeg's loudnorm filter. */
export interface LoudnessStats {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
}

function loudnormBase(target: LoudnessTarget): string {
  return `loudnorm=I=${target.integrated}:TP=${target.truePeak}:LRA=${target.range}`;
}

/** First pass: measure only; the stats are printed as JSON on stderr. */
export function loudnessMeasureArgs(input: string, target: LoudnessTarget = SHORTS_LOUDNESS): string[] {
  return ['-hide_banner', '-nostats', '-i', input, '-map', '0:a:0', '-af', `${loudnormBase(target)}:print_format=json`, '-f', 'null', '-'];
}

/** Reads the JSON block loudnorm prints at the end of the first pass. Null when absent or unusable. */
export function parseLoudnessStats(stderr: string): LoudnessStats | null {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(stderr.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const num = (key: string): number => Number.parseFloat(String(json[key]));
  const stats = {
    inputI: num('input_i'),
    inputTp: num('input_tp'),
    inputLra: num('input_lra'),
    inputThresh: num('input_thresh'),
    targetOffset: num('target_offset'),
  };
  return Object.values(stats).every(Number.isFinite) ? stats : null;
}

/** Below this the mix is silence (or nearly): normalizing it would only raise the noise floor. */
export const MIN_NORMALIZE_LUFS = -60;

/**
 * Second pass. Linear mode applies one gain to the whole mix (no pumping); FFmpeg falls back to
 * its dynamic limiter only when one gain can't reach the loudness without passing the true-peak
 * ceiling. loudnorm works at 192 kHz internally, so the result is resampled back to 48 kHz.
 */
export function loudnessFilter(stats: LoudnessStats, target: LoudnessTarget = SHORTS_LOUDNESS): string {
  const f = (n: number): string => n.toFixed(2);
  return (
    `${loudnormBase(target)}:measured_I=${f(stats.inputI)}:measured_TP=${f(stats.inputTp)}:measured_LRA=${f(stats.inputLra)}` +
    `:measured_thresh=${f(stats.inputThresh)}:offset=${f(stats.targetOffset)}:linear=true,aresample=48000`
  );
}

/** Runs the first pass on a file. Null when the sound is too quiet to normalize or can't be measured. */
export async function measureLoudness(
  ffmpeg: string,
  input: string,
  target: LoudnessTarget = SHORTS_LOUDNESS,
): Promise<LoudnessStats | null> {
  const { stderr } = await runProcess(ffmpeg, loudnessMeasureArgs(input, target), { captureStdout: true });
  const stats = parseLoudnessStats(stderr);
  return stats && stats.inputI > MIN_NORMALIZE_LUFS ? stats : null;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
