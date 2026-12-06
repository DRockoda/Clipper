import { VideoSampleSink, type InputVideoTrack, type VideoSample } from 'mediabunny';

/**
 * Decodes a video track ahead of the playhead into a small queue, so the render loop can grab the
 * right frame for any time without waiting. Frames are closed as soon as they're passed.
 *
 * - `frameAt(t)` is non-blocking (preview): returns the newest decoded frame at or before `t`.
 * - `frameAtAsync(t)` waits for decoding to reach `t` (export: every frame must be exact).
 */
export class FrameStream {
  private readonly sink: VideoSampleSink;
  private iterator: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private readonly queue: VideoSample[] = [];
  private current: VideoSample | null = null;
  private generation = 0;
  private pumping = false;
  private ended = false;
  private waiters: Array<() => void> = [];
  /** Frames dropped because decoding fell behind the playhead (preview only). */
  droppedFrames = 0;
  /** Distinct frames handed out. */
  presentedFrames = 0;
  private lastPresented: VideoSample | null = null;

  constructor(
    track: InputVideoTrack,
    private readonly maxQueue = 8,
  ) {
    this.sink = new VideoSampleSink(track);
  }

  /** Restarts decoding from `timeSec`. */
  seek(timeSec: number): void {
    this.generation++;
    void this.iterator?.return();
    this.iterator = this.sink.samples(Math.max(0, timeSec));
    for (const s of this.queue) s.close();
    this.queue.length = 0;
    this.current?.close();
    this.current = null;
    this.lastPresented = null;
    this.ended = false;
    void this.pump();
  }

  /** Newest decoded frame at or before `timeSec`; null until the first frame is ready. */
  frameAt(timeSec: number): VideoSample | null {
    if (!this.iterator) this.seek(timeSec);
    let advanced = 0;
    while (this.queue.length > 0 && this.queue[0]!.timestamp <= timeSec + 1e-6) {
      this.current?.close();
      this.current = this.queue.shift()!;
      advanced++;
    }
    if (advanced > 1) this.droppedFrames += advanced - 1;
    if (this.current && this.current !== this.lastPresented) {
      this.presentedFrames++;
      this.lastPresented = this.current;
    }
    void this.pump();
    return this.current;
  }

  /** Waits until decoding has reached `timeSec`, then returns the exact frame for it. */
  async frameAtAsync(timeSec: number): Promise<VideoSample | null> {
    if (!this.iterator) this.seek(timeSec);
    for (;;) {
      const next = this.queue[0];
      const lastQueued = this.queue[this.queue.length - 1];
      if (this.ended || (next && next.timestamp > timeSec) || (lastQueued && lastQueued.timestamp > timeSec)) {
        // Avoid counting frames skipped on purpose (export at a lower fps than the source) as drops.
        const before = this.droppedFrames;
        const frame = this.frameAt(timeSec);
        this.droppedFrames = before;
        return frame;
      }
      if (this.queue.length >= this.maxQueue) {
        // Queue full of frames before timeSec: consume them so decoding can continue.
        this.frameAt(timeSec);
        continue;
      }
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        void this.pump();
      });
    }
  }

  get bufferedFrames(): number {
    return this.queue.length;
  }

  dispose(): void {
    this.generation++;
    void this.iterator?.return();
    this.iterator = null;
    for (const s of this.queue) s.close();
    this.queue.length = 0;
    this.current?.close();
    this.current = null;
    this.wake();
  }

  private async pump(): Promise<void> {
    if (this.pumping || !this.iterator) return;
    this.pumping = true;
    const gen = this.generation;
    const iterator = this.iterator;
    try {
      while (gen === this.generation && !this.ended && this.queue.length < this.maxQueue) {
        const result = await iterator.next();
        if (gen !== this.generation) {
          result.value?.close();
          break;
        }
        if (result.done) {
          this.ended = true;
          break;
        }
        this.queue.push(result.value);
        this.wake();
      }
    } finally {
      this.pumping = false;
      this.wake();
      if (gen !== this.generation && this.iterator) void this.pump();
    }
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }
}
