/**
 * Playback clock. Stage 0 uses the high-resolution timer; Stage 1 switches the source to the
 * audio output clock (Web Audio) so picture follows sound.
 */
export class PlaybackClock {
  private startedAt = 0;
  private offset = 0;
  private running = false;

  constructor(private readonly now: () => number = () => performance.now() / 1000) {}

  get playing(): boolean {
    return this.running;
  }

  /** Current position in seconds. */
  get time(): number {
    return this.running ? this.offset + (this.now() - this.startedAt) : this.offset;
  }

  play(): void {
    if (this.running) return;
    this.startedAt = this.now();
    this.running = true;
  }

  pause(): void {
    if (!this.running) return;
    this.offset = this.time;
    this.running = false;
  }

  seek(timeSec: number): void {
    this.offset = Math.max(0, timeSec);
    this.startedAt = this.now();
  }
}
