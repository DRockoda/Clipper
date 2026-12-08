/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ContentPackSchema } from './content';
import { postGeometry } from './post-cards';
import { createShort } from './project';
import { ShortSchema, type Short } from './schema/project';
import { slotDefaults, type MediaInfo } from './template';
import { canFrame, extraMediaSlots, frameWithTemplate, isFramed, unframeTemplate } from './template-frame';
import { shortDuration } from './timeline';

const here = dirname(fileURLToPath(import.meta.url));
const pack = ContentPackSchema.parse(JSON.parse(readFileSync(join(here, '../../../content/packs/templates.json'), 'utf8')));
const tpl = (id: string) => pack.templates.find((t) => t.id === id)!;

const MEDIA: Record<string, MediaInfo> = {
  clip: { id: 'clip', kind: 'video', durationMicros: 60_000_000, width: 1920, height: 1080 },
  other: { id: 'other', kind: 'video', durationMicros: 60_000_000, width: 1080, height: 1920 },
};
const media = (id: string) => MEDIA[id];

/** A short with one clip (and its sound) of 12 seconds. */
function withClip(): Short {
  const short = createShort('S');
  const v = { id: 'v', type: 'video' as const, start: 0, duration: 12_000_000, mediaId: 'clip', sourceIn: 3_000_000, linkGroupId: 'g' };
  const a = { id: 'a', type: 'audio' as const, start: 0, duration: 12_000_000, mediaId: 'clip', sourceIn: 3_000_000, linkGroupId: 'g' };
  return ShortSchema.parse({
    ...short,
    tracks: short.tracks.map((tr) =>
      tr.kind === 'video' && tr.name === 'V1'
        ? { ...tr, items: [v] }
        : tr.kind === 'audio' && tr.name === 'A1'
          ? { ...tr, items: [a] }
          : tr,
    ),
  });
}

describe('templates put on a short', () => {
  it('knows which templates can frame a clip and what else they need', () => {
    expect(canFrame(tpl('post-x-light'))).toBe(true);
    expect(canFrame(tpl('gameplay-split'))).toBe(true);
    expect(canFrame(tpl('audiogram'))).toBe(false);
    expect(extraMediaSlots(tpl('post-x-light'))).toEqual([]);
    expect(extraMediaSlots(tpl('gameplay-split')).map((s) => s.id)).toEqual(['gameplay']);
  });

  it('frames the clip in the post card and fits the card to the short', () => {
    const t = tpl('post-x-light');
    const short = frameWithTemplate(withClip(), t, slotDefaults(t), { media });
    expect(isFramed(short)).toBe(true);
    expect(short.canvas.background).toBe('#ffffff');
    const items = short.tracks.flatMap((x) => x.items);
    const card = items.find((i) => i.slotId === 'post');
    const clip = items.find((i) => i.id === 'v');
    if (card?.type !== 'text' || clip?.type !== 'video' || !clip.layout) throw new Error('parts');
    // The card is under the clip and as long as the short; the clip is untouched except for its window.
    expect(card.start).toBe(0);
    expect(card.duration).toBe(12_000_000);
    expect(clip.sourceIn).toBe(3_000_000);
    expect(clip.duration).toBe(12_000_000);
    const track = (id: string) => short.tracks.findIndex((x) => x.items.some((i) => i.id === id));
    expect(track(card.id)).toBeLessThan(track('v'));
    const geo = postGeometry('post-x', 3, true);
    const dst = clip.layout.regions[0]!.dst;
    expect(dst.width * short.canvas.width).toBeCloseTo(geo.media.width * card.transform.scale, 3);
    expect(dst.height * short.canvas.height).toBeCloseTo(geo.media.height * card.transform.scale, 3);
    // 40 px of margin beside the video on a 1080-wide frame.
    expect(dst.x * short.canvas.width).toBeCloseTo(40, 3);
    expect(shortDuration(short)).toBe(12_000_000);
    expect(short.tracks.map((x) => x.name)).toEqual(['V1', 'V2', 'V3', 'A1', 'A2']); // an empty profile picture slot leaves no track
  });

  it('puts the short back the way it was when taken off', () => {
    const t = tpl('post-instagram-dark');
    const before = withClip();
    const framed = frameWithTemplate(before, t, slotDefaults(t), { media });
    expect(framed.tracks.length).toBeGreaterThan(before.tracks.length);
    const back = unframeTemplate(framed);
    expect(isFramed(back)).toBe(false);
    expect(back.templateRef).toBeUndefined();
    expect(back.canvas).toEqual(before.canvas);
    expect(back.tracks).toEqual(before.tracks);
  });

  it('changing the template or its values replaces the earlier one', () => {
    const a = tpl('post-x-light');
    const b = tpl('post-threads-dark');
    const start = withClip();
    const first = frameWithTemplate(start, a, slotDefaults(a), { media });
    const second = frameWithTemplate(first, b, slotDefaults(b), { media });
    const kinds = second.tracks.flatMap((x) => x.items).flatMap((i) => (i.type === 'text' && i.card ? [i.card.kind] : []));
    expect(kinds).toEqual(['post-threads']);
    expect(second.templateRef?.id).toBe('post-threads-dark');
    // Another number of text lines moves the window with the card.
    const more = frameWithTemplate(second, b, { ...slotDefaults(b), lines: 6 }, { media });
    const clip = more.tracks.flatMap((x) => x.items).find((i) => i.id === 'v');
    const lessClip = second.tracks.flatMap((x) => x.items).find((i) => i.id === 'v');
    if (clip?.type !== 'video' || lessClip?.type !== 'video') throw new Error('clip');
    expect(clip.layout!.regions[0]!.dst.y).toBeGreaterThan(lessClip.layout!.regions[0]!.dst.y);
    expect(unframeTemplate(more).tracks).toEqual(start.tracks);
  });

  it('adds the other clip a template needs and leaves a short without video alone', () => {
    const t = tpl('gameplay-split');
    const framed = frameWithTemplate(withClip(), t, { ...slotDefaults(t), gameplay: { mediaId: 'other', sourceIn: 0 } }, { media });
    const items = framed.tracks.flatMap((x) => x.items);
    expect(items.some((i) => i.type === 'video' && i.mediaId === 'other' && i.duration === 12_000_000)).toBe(true);
    const empty = createShort('E');
    expect(frameWithTemplate(empty, t, slotDefaults(t), { media })).toBe(empty);
  });
});
