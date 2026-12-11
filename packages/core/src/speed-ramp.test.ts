import { describe, expect, it } from 'vitest';
import { createShort } from './project';
import type { MediaAsset } from './schema/project';
import { applySpeedRamp, SPEED_RAMPS } from './speed-ramp';
import { insertClip, itemEnd, shortDuration } from './timeline';

const S = 1_000_000;
const FRAME = 33_333;
const media: MediaAsset = {
  id: 'm',
  kind: 'video',
  name: 'm',
  origin: { type: 'file', path: 'C:/m.mp4' },
  fingerprint: 'm',
  durationMicros: 60 * S,
  width: 1920,
  height: 1080,
  hasVideo: true,
  hasAudio: true,
};

const withClip = () => insertClip(createShort('s'), { media, sourceIn: 0, sourceOut: 6 * S, at: 0 }).short;

describe('speed ramps', () => {
  it('cuts the clip into pieces that use the same footage at the curve’s speeds, sound with it', () => {
    const short = withClip();
    const video = short.tracks.flatMap((t) => t.items).find((i) => i.type === 'video')!;
    const ramp = SPEED_RAMPS.find((r) => r.id === 'bullet')!;
    const out = applySpeedRamp(short, video.id, ramp.id, FRAME);
    for (const kind of ['video', 'audio'] as const) {
      const pieces = out.short.tracks.flatMap((t) => t.items).filter((i) => i.type === kind);
      pieces.sort((a, b) => a.start - b.start);
      expect(
        pieces.map((p) => (p.type === 'text' ? 1 : p.speed)),
        kind,
      ).toEqual(ramp.curve);
      // One after another with no gaps, and the footage carries straight on from piece to piece.
      for (let i = 1; i < pieces.length; i++) {
        expect(pieces[i]!.start).toBe(itemEnd(pieces[i - 1]!));
        const a = pieces[i - 1]!;
        const b = pieces[i]!;
        if (a.type !== 'text' && b.type !== 'text')
          expect(Math.abs(b.sourceIn - (a.sourceIn + a.duration * a.speed))).toBeLessThan(4 * FRAME);
      }
    }
    expect(out.ids).toHaveLength(ramp.curve.length);
  });

  it('keeps every time a whole microsecond when a frame is not one (30 fps)', () => {
    const short = withClip();
    const video = short.tracks.flatMap((t) => t.items).find((i) => i.type === 'video')!;
    const out = applySpeedRamp(short, video.id, 'hero', 1_000_000 / 30);
    for (const item of out.short.tracks.flatMap((t) => t.items))
      expect([item.start, item.duration].every(Number.isInteger), `${item.start} ${item.duration}`).toBe(true);
  });

  it('leaves a clip that is too short alone', () => {
    const short = insertClip(createShort('s'), { media, sourceIn: 0, sourceOut: S / 2, at: 0 }).short;
    const video = short.tracks.flatMap((t) => t.items).find((i) => i.type === 'video')!;
    expect(applySpeedRamp(short, video.id, 'hero', FRAME).short).toBe(short);
  });

  it('every ramp has a name and a curve inside the speed limits', () => {
    expect(new Set(SPEED_RAMPS.map((r) => r.name)).size).toBe(SPEED_RAMPS.length);
    for (const r of SPEED_RAMPS) for (const v of r.curve) expect(v, r.id).toBeGreaterThanOrEqual(0.1);
    expect(shortDuration(withClip())).toBe(6 * S);
  });
});
