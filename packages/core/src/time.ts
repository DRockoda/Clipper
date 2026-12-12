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

/** Whole seconds as m:ss or h:mm:ss (link sections, durations). */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** "1:02:00", "62:00", "3720", "1h2m" → seconds, or null. */
export function parseClock(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const hms = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/.exec(t);
  if (hms && (hms[1] || hms[2] || hms[3])) return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0);
  const parts = t.split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(?:\.\d+)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

/**
 * A length of time as h:mm:ss, with hundredths only when there are some: 75 → "0:01:15", 0.37 → "0:00:00.37".
 * (`parseClock` reads it back, and plain seconds too.)
 */
export function formatDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec * 100) / 100);
  const whole = Math.floor(total);
  const hundredths = Math.round((total - whole) * 100);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const frac = hundredths > 0 ? `.${String(hundredths).padStart(2, '0')}`.replace(/0$/, '') : '';
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${frac}`;
}
