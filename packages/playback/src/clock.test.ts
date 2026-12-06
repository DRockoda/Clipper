import { describe, expect, it } from 'vitest';
import { PlaybackClock } from './clock';

describe('PlaybackClock', () => {
  it('advances only while playing and keeps position across pause/seek', () => {
    let now = 100;
    const clock = new PlaybackClock(() => now);
    expect(clock.time).toBe(0);
    clock.play();
    now = 102;
    expect(clock.time).toBe(2);
    clock.pause();
    now = 110;
    expect(clock.time).toBe(2);
    clock.seek(5);
    expect(clock.time).toBe(5);
    clock.play();
    now = 111;
    expect(clock.time).toBe(6);
    clock.seek(1);
    now = 112;
    expect(clock.time).toBe(2);
  });
});
