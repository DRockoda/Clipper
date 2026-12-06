/** Waveform peaks (Float32 min/max pairs), loaded once per file. */
const cache = new Map<string, Promise<Float32Array>>();

export function loadPeaks(url: string): Promise<Float32Array> {
  let entry = cache.get(url);
  if (!entry) {
    entry = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`peaks ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => new Float32Array(buf));
    entry.catch(() => cache.delete(url));
    cache.set(url, entry);
  }
  return entry;
}

/**
 * Draws the part of a waveform between `fromSec` and `toSec` of the source into a canvas,
 * one column per pixel (max of |min|,|max| across the samples it covers), mirrored around the middle.
 */
export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  peaks: Float32Array,
  peaksPerSecond: number,
  fromSec: number,
  toSec: number,
  width: number,
  height: number,
  color: string,
  gain = 1,
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = color;
  const pairs = peaks.length / 2;
  const mid = height / 2;
  const perPx = ((toSec - fromSec) * peaksPerSecond) / Math.max(1, width);
  for (let x = 0; x < width; x++) {
    const a = Math.floor(fromSec * peaksPerSecond + x * perPx);
    const b = Math.max(a + 1, Math.floor(fromSec * peaksPerSecond + (x + 1) * perPx));
    let peak = 0;
    for (let i = Math.max(0, a); i < Math.min(pairs, b); i++) {
      const lo = Math.abs(peaks[i * 2]!);
      const hi = Math.abs(peaks[i * 2 + 1]!);
      if (lo > peak) peak = lo;
      if (hi > peak) peak = hi;
    }
    const h = Math.max(0.5, Math.min(1, peak * gain) * (mid - 1));
    ctx.fillRect(x, mid - h, 1, h * 2);
  }
}
