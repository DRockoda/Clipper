import { FrameStream, MediaPool } from '@clipper/playback';
import type { ResolvedMedia } from './timeline-player';

/** A small copy of one source frame (RGBA), for measuring it ("Auto" colour). Null when it can't be read. */
export async function sampleFrame(media: ResolvedMedia, sourceSec: number, size = 96): Promise<Uint8ClampedArray | null> {
  if (!media.videoUrl) return null;
  const pool = new MediaPool();
  try {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    if (media.kind === 'image') ctx.drawImage(await pool.image(media.videoUrl), 0, 0, size, size);
    else {
      const opened = await pool.get(media.videoUrl);
      if (!opened.video || !opened.canDecodeVideo) return null;
      const stream = new FrameStream(opened.video, 4);
      stream.seek(sourceSec);
      const sample = await stream.frameAtAsync(sourceSec);
      if (!sample) return null;
      const frame = sample.toVideoFrame();
      ctx.drawImage(frame, 0, 0, size, size);
      frame.close();
    }
    return ctx.getImageData(0, 0, size, size).data;
  } finally {
    pool.dispose();
  }
}
