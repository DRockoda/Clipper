/**
 * Time math. All timeline times are stored as integer microseconds (`Micros`) and snapped to the
 * frame grid of the short they belong to, so there is no floating-point drift over long edits.
 */

export type Micros = number;

/** A frame rate as a rational number, e.g. 30000/1001 for 29.97 fps. */
export interface Rational {
  num: number;
  den: number;
}

export const MICROS_PER_SECOND = 1_000_000;

export function secondsToMicros(seconds: number): Micros {
  return Math.round(seconds * MICROS_PER_SECOND);
}

export function microsToSeconds(micros: Micros): number {
  return micros / MICROS_PER_SECOND;
}

export function rationalToNumber(r: Rational): number {
  if (r.den === 0) return 0;
  return r.num / r.den;
}

/** Parses ffprobe-style rates like "30000/1001", "30/1" or "25". Returns null for "0/0" or junk. */
export function parseRational(value: string | undefined | null): Rational | null {
  if (!value) return null;
  const parts = value.split('/');
  const num = Number(parts[0]);
  const den = parts.length > 1 ? Number(parts[1]) : 1;
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return null;
  return { num, den };
}

/** Exact duration of one frame in microseconds (may be fractional, e.g. 33366.67 at 29.97 fps). */
export function frameDurationMicros(fps: Rational): number {
  return (MICROS_PER_SECOND * fps.den) / fps.num;
}

/** Index of the frame that contains `time` (frame n covers [n*d, (n+1)*d)). */
export function frameIndexAt(time: Micros, fps: Rational): number {
  // Frame starts are rounded to whole microseconds, so a boundary can sit up to 0.5µs early.
  // Adding half a microsecond makes those rounded boundaries land on the right frame.
  return Math.floor(((time + 0.5) * fps.num) / (MICROS_PER_SECOND * fps.den));
}

/** Start time of frame `index`, rounded to whole microseconds. */
export function frameStartMicros(index: number, fps: Rational): Micros {
  return Math.round((index * MICROS_PER_SECOND * fps.den) / fps.num);
}

/** Snaps a time to the nearest frame boundary. */
export function snapToFrame(time: Micros, fps: Rational): Micros {
  const exact = (time * fps.num) / (MICROS_PER_SECOND * fps.den);
  return frameStartMicros(Math.round(exact), fps);
}

/**
 * Formats a time as a timecode. `HH:MM:SS:FF` when fps is given (non-drop-frame), otherwise
 * `M:SS.cc` (hours shown only when needed).
 */
export function formatTimecode(time: Micros, fps?: Rational): string {
  const negative = time < 0;
  const abs = Math.abs(time);
  const sign = negative ? '-' : '';
  if (fps) {
    const nominal = Math.round(rationalToNumber(fps));
    const frame = frameIndexAt(abs, fps);
    const ff = frame % nominal;
    const totalSeconds = Math.floor(frame / nominal);
    const ss = totalSeconds % 60;
    const mm = Math.floor(totalSeconds / 60) % 60;
    const hh = Math.floor(totalSeconds / 3600);
    return `${sign}${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
  }
  const totalCentis = Math.floor(abs / 10_000);
  const cc = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  const head = hh > 0 ? `${hh}:${pad(mm)}` : `${mm}`;
  return `${sign}${head}:${pad(ss)}.${pad(cc)}`;
}

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}
