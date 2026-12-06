/**
 * Detects variable frame rate (VFR) from packet timestamps. Phone and screen recordings are often
 * VFR, which drifts out of sync with audio in editors unless it's converted to a constant rate.
 */

export interface FrameTimingStats {
  sampleCount: number;
  medianIntervalSec: number;
  /** Fraction of intervals that differ from the median by more than 10%. */
  irregularFraction: number;
  isVariable: boolean;
  /** Estimated average fps over the sample. */
  estimatedFps: number;
}

/** Threshold for calling a file VFR: more than 2% of frame intervals are irregular. */
const IRREGULAR_THRESHOLD = 0.02;

export function analyzeFrameTiming(ptsSeconds: number[]): FrameTimingStats {
  const pts = ptsSeconds.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const intervals: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const d = pts[i]! - pts[i - 1]!;
    if (d > 0) intervals.push(d);
  }
  if (intervals.length < 10) {
    return { sampleCount: intervals.length, medianIntervalSec: 0, irregularFraction: 0, isVariable: false, estimatedFps: 0 };
  }
  const sorted = [...intervals].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const irregular = intervals.filter((d) => Math.abs(d - median) / median > 0.1).length;
  const irregularFraction = irregular / intervals.length;
  const span = pts[pts.length - 1]! - pts[0]!;
  return {
    sampleCount: intervals.length,
    medianIntervalSec: median,
    irregularFraction,
    isVariable: irregularFraction > IRREGULAR_THRESHOLD,
    estimatedFps: span > 0 ? intervals.length / span : 0,
  };
}

/**
 * Time of one packet line from `ffprobe -show_entries packet=pts_time,dts_time,flags -of csv=p=0`.
 * Uses pts, falling back to dts for containers without presentation times (AVI).
 */
function packetLineTime(fields: string[]): number | null {
  for (const field of fields.slice(0, 2)) {
    const t = field.trim();
    if (t === '' || t === 'N/A') continue;
    const n = Number(t);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** Packet timestamps from the packet timing CSV (see packetTimingArgs). */
export function parsePacketTimes(csv: string): number[] {
  const out: number[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const t = packetLineTime(line.split(','));
    if (t !== null) out.push(t);
  }
  return out;
}

/** Picks a standard constant frame rate to conform a VFR file to. */
export function pickConformFps(estimatedFps: number): { num: number; den: number } {
  const standards = [24, 25, 30, 50, 60];
  let best = 30;
  let bestDiff = Infinity;
  for (const fps of standards) {
    const diff = Math.abs(fps - estimatedFps);
    if (diff < bestDiff) {
      best = fps;
      bestDiff = diff;
    }
  }
  return { num: best, den: 1 };
}

/** Timestamps of keyframe packets (the last CSV field holds the flags; key packets have a K). */
export function parseKeyframeTimes(csv: string): number[] {
  const out: number[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const fields = line.split(',');
    if (fields.length < 2 || !fields[fields.length - 1]!.includes('K')) continue;
    const t = packetLineTime(fields);
    if (t !== null) out.push(t);
  }
  return out.sort((a, b) => a - b);
}

export interface KeyframeStats {
  /** Longest gap between keyframes in the sampled packets, seconds. A lower bound when only one keyframe was seen. */
  maxSec: number;
  medianSec: number;
  /** True when fewer than two keyframes were seen (the GOP is at least maxSec). */
  lowerBound: boolean;
}

/** Keyframe spacing. Seek cost depends on it (docs/adr/0002). */
export function keyframeStats(keyTimes: number[], allTimes: number[]): KeyframeStats | null {
  if (!allTimes.length) return null;
  const sortedAll = [...allTimes].sort((a, b) => a - b);
  const span = sortedAll[sortedAll.length - 1]! - sortedAll[0]!;
  if (keyTimes.length < 2) return { maxSec: span, medianSec: span, lowerBound: true };
  const gaps = keyTimes.slice(1).map((t, i) => t - keyTimes[i]!);
  const sorted = [...gaps].sort((a, b) => a - b);
  return { maxSec: sorted[sorted.length - 1]!, medianSec: sorted[Math.floor(sorted.length / 2)]!, lowerBound: false };
}
