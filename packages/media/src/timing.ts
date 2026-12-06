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

/** Parses the CSV output of `ffprobe -select_streams v:0 -show_entries packet=pts_time -of csv=p=0`. */
export function parsePacketTimes(csv: string): number[] {
  return csv
    .split(/\r?\n/)
    .map((line) => (line.split(',')[0] ?? '').trim())
    .filter((field) => field !== '' && field !== 'N/A')
    .map(Number)
    .filter((n) => Number.isFinite(n));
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
