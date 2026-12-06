/**
 * A/V sync analysis for the development capture run: finds the white flash frames and the beep
 * onsets in an exported clip of the podcast_1h_sync fixture (a flash and a beep every 5 s) and
 * measures how far apart they are.
 */

/** Times (s) of frames whose mean luma jumps above `threshold` (0..255), one per flash. */
export function flashTimes(lumas: ArrayLike<number>, fps: number, threshold = 180): number[] {
  const times: number[] = [];
  let inFlash = false;
  for (let i = 0; i < lumas.length; i++) {
    const bright = lumas[i]! >= threshold;
    if (bright && !inFlash) times.push(i / fps);
    inFlash = bright;
  }
  return times;
}

/** Mean of each frame in raw 8-bit grey video (`frameBytes` per frame). */
export function frameMeans(raw: Uint8Array, frameBytes: number): number[] {
  const out: number[] = [];
  for (let start = 0; start + frameBytes <= raw.length; start += frameBytes) {
    let sum = 0;
    for (let i = start; i < start + frameBytes; i++) sum += raw[i]!;
    out.push(sum / frameBytes);
  }
  return out;
}

/**
 * Times (s) where a beep starts: the first sample above `level` (0..1 of full scale) with no
 * other sample that loud in the `quietSec` before it. Fades and ringing inside a beep don't count
 * as new beeps.
 */
export function beepOnsets(samples: Int16Array, sampleRate: number, level = 0.25, quietSec = 0.5): number[] {
  const loud = level * 32767;
  const quietNeeded = Math.round(quietSec * sampleRate);
  const onsets: number[] = [];
  let lastLoud = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]!) < loud) continue;
    if (i - lastLoud >= quietNeeded) onsets.push(i / sampleRate);
    lastLoud = i;
  }
  return onsets;
}

export interface SyncReport {
  flashes: number;
  beeps: number;
  pairs: number;
  /** Beep minus flash, per pair (ms). Positive = sound late. */
  offsetsMs: number[];
  meanOffsetMs: number;
  maxAbsOffsetMs: number;
}

/** Pairs each flash with the nearest beep (within `windowSec`) and reports the offsets. */
export function pairSync(flashes: number[], beeps: number[], windowSec = 1): SyncReport {
  const offsetsMs: number[] = [];
  for (const f of flashes) {
    let best: number | null = null;
    for (const b of beeps) if (Math.abs(b - f) <= windowSec && (best === null || Math.abs(b - f) < Math.abs(best - f))) best = b;
    if (best !== null) offsetsMs.push(Math.round((best - f) * 1e5) / 100);
  }
  const mean = offsetsMs.length ? offsetsMs.reduce((a, b) => a + b, 0) / offsetsMs.length : 0;
  return {
    flashes: flashes.length,
    beeps: beeps.length,
    pairs: offsetsMs.length,
    offsetsMs,
    meanOffsetMs: Math.round(mean * 100) / 100,
    maxAbsOffsetMs: offsetsMs.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
  };
}

/** Mean absolute difference (0..255) between two same-size BGRA/RGBA bitmaps, colour channels only. */
export function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length % 4 !== 0) throw new Error('Bitmaps differ in size');
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    n += 3;
  }
  return n ? sum / n : 0;
}
