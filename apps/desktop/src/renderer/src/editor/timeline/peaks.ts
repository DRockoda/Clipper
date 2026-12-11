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

/** Width of a bar of the waveform and of the gap after it, in pixels. */
const BAR = 2;
const GAP = 1;

/**
 * Draws the part of a waveform between `fromSec` and `toSec` of the source into a canvas,
 * as thin bars with a gap between them (the max of |min|,|max| across the samples each covers), mirrored around the middle.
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
  for (let x = 0; x < width; x += BAR + GAP) {
    const a = Math.floor(fromSec * peaksPerSecond + x * perPx);
    const b = Math.max(a + 1, Math.floor(fromSec * peaksPerSecond + (x + BAR + GAP) * perPx));
    let peak = 0;
    for (let i = Math.max(0, a); i < Math.min(pairs, b); i++) {
      const lo = Math.abs(peaks[i * 2]!);
      const hi = Math.abs(peaks[i * 2 + 1]!);
      if (lo > peak) peak = lo;
      if (hi > peak) peak = hi;
    }
    // Quiet sound is drawn taller than it measures, so speech reads clearly; silence still shows as a row of dots.
    const h = Math.max(1, Math.pow(Math.min(1, peak * gain), 0.6) * (mid - 2));
    ctx.beginPath();
    ctx.roundRect(x, mid - h, BAR, h * 2, BAR / 2);
    ctx.fill();
  }
}
