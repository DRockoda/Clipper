/** Seconds between labelled ticks, picked so labels stay at least `minPx` apart. */
const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

export interface RulerTicks {
  major: number;
  minor: number;
}

export function rulerTicks(pxPerSec: number, minPx = 80): RulerTicks {
  const major = STEPS.find((s) => s * pxPerSec >= minPx) ?? STEPS[STEPS.length - 1]!;
  const minorDiv = major >= 60 ? 6 : major === 15 || major === 30 ? 3 : major === 0.2 ? 4 : 5;
  return { major, minor: major / minorDiv };
}

export function rulerLabel(seconds: number, major: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  if (major < 1) return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
  return `${m}:${String(Math.round(sec)).padStart(2, '0')}`;
}
