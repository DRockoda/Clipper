/**
 * Waveform peaks: [min0, max0, min1, max1, …] for each window of `samplesPerPeak` samples.
 * Stored next to the media in the cache and drawn on timeline audio clips.
 */
export function computePeaks(samples: Float32Array, samplesPerPeak: number): Float32Array {
  if (samplesPerPeak < 1) throw new RangeError('samplesPerPeak must be >= 1');
  const count = Math.ceil(samples.length / samplesPerPeak);
  const peaks = new Float32Array(count * 2);
  for (let p = 0; p < count; p++) {
    let min = 0;
    let max = 0;
    const end = Math.min(samples.length, (p + 1) * samplesPerPeak);
    for (let i = p * samplesPerPeak; i < end; i++) {
      const s = samples[i]!;
      if (s < min) min = s;
      if (s > max) max = s;
    }
    peaks[p * 2] = min;
    peaks[p * 2 + 1] = max;
  }
  return peaks;
}

/** Reinterprets little-endian f32 PCM bytes (from ffmpeg `-f f32le`) as samples. */
export function bytesToFloat32(bytes: Uint8Array): Float32Array {
  const usable = bytes.byteLength - (bytes.byteLength % 4);
  const copy = new Uint8Array(usable);
  copy.set(bytes.subarray(0, usable));
  return new Float32Array(copy.buffer);
}
