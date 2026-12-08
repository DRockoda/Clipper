/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ContentPackSchema } from './content';
import { postGeometry } from './post-cards';
import { createShort } from './project';
import { ShortSchema, type Short, type VideoItem } from './schema/project';
import { slotDefaults, type MediaInfo } from './template';
import { canFrame, extraMediaSlots, frameWithTemplate, isFramed, needsFraming, unframeTemplate } from './template-frame';
import { shortDuration, splitAt } from './timeline';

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

  it.each([
    ['landscape', 1920, 1080],
    ['square', 1080, 1080],
    ['portrait', 1080, 1920],
  ])('keeps the %s frame and fits the card inside it with a margin', (_name, width, height) => {
    for (const id of ['post-x-light', 'post-linkedin-light', 'post-threads-dark', 'post-instagram-dark']) {
      const t = tpl(id);
      const start = withClip();
      const before = { ...start, canvas: { ...start.canvas, width, height } };
      const short = frameWithTemplate(before, t, slotDefaults(t), { media });
      expect(short.canvas.width).toBe(width);
      expect(short.canvas.height).toBe(height);
      const clip = short.tracks.flatMap((x) => x.items).find((it) => it.type === 'video' && it.layout && it.id === 'v');
      const win = clip?.type === 'video' ? clip.layout!.regions[0]!.dst : undefined;
      expect(win).toBeDefined();
      // The video window is inside the frame, and so is the whole card.
      expect(win!.x).toBeGreaterThanOrEqual(0);
      expect(win!.y).toBeGreaterThanOrEqual(0);
      expect(win!.x + win!.width).toBeLessThanOrEqual(1);
      expect(win!.y + win!.height).toBeLessThanOrEqual(1);
      const card = short.tracks.flatMap((x) => x.items).find((it) => it.type === 'text' && it.card);
      if (card?.type !== 'text' || !card.card) throw new Error('no card');
      const geo = postGeometry(card.card.kind as 'post-x', Number(card.card.data.textLines), card.card.data.flat === true);
      const u = width / 1080;
      const h = (geo.height * card.transform.scale * u) / height;
      expect(card.transform.y - h / 2).toBeGreaterThanOrEqual(-0.0001);
      expect(card.transform.y + h / 2).toBeLessThanOrEqual(1.0001);
      // Back to portrait-sized text: the card is never made larger than on a portrait frame.
      expect(card.transform.scale).toBeLessThanOrEqual(1000 / 940 + 1e-9);
      // Taking it off restores the frame.
      expect(unframeTemplate(short).canvas).toEqual(before.canvas);
    }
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

  it('takes the frame off the parts of a clip that was cut after the template went on', () => {
    const t = tpl('post-x-light');
    const before = withClip();
    const framed = frameWithTemplate(before, t, slotDefaults(t), { media });
    // Cut twice, the way the app does it: each part is a copy of the framed clip, and the short is framed again for the new parts.
    const cutOnce = splitAt(framed, 5_000_000).short;
    const cutTwice = splitAt(frameWithTemplate(cutOnce, t, slotDefaults(t), { media }), 8_000_000).short;
    const again = frameWithTemplate(cutTwice, t, slotDefaults(t), { media });
    const plain = (short: Short) => short.tracks.flatMap((x) => x.items).filter((i): i is VideoItem => i.type === 'video');
    expect(plain(again)).toHaveLength(3);
    for (const shorts of [cutTwice, again]) {
      const back = unframeTemplate(shorts);
      expect(isFramed(back)).toBe(false);
      const clips = plain(back);
      expect(clips).toHaveLength(3);
      for (const clip of clips) {
        // No window, fill, size or effect of the frame is left on any part.
        expect(clip.layout).toBeNull();
        expect(clip.fit).toBe(plain(before)[0]!.fit);
        expect(clip.transform).toEqual(plain(before)[0]!.transform);
        expect(clip.effects).toEqual(plain(before)[0]!.effects);
      }
    }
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

  it('adds the other clip a template needs, and a short without video gets the template with blank space', () => {
    const t = tpl('gameplay-split');
    const framed = frameWithTemplate(withClip(), t, { ...slotDefaults(t), gameplay: { mediaId: 'other', sourceIn: 0 } }, { media });
    const items = framed.tracks.flatMap((x) => x.items);
    expect(items.some((i) => i.type === 'video' && i.mediaId === 'other' && i.duration === 12_000_000)).toBe(true);
    const empty = createShort('E');
    const blank = frameWithTemplate(empty, t, slotDefaults(t), { media });
    expect(isFramed(blank)).toBe(true);
    expect(blank.tracks.flatMap((x) => x.items).some((i) => i.type === 'video')).toBe(false);
  });
});

describe('a template on a short with no video yet', () => {
  it('puts the card and background on and leaves the video space blank', () => {
    const t = tpl('post-x-light');
    const empty = createShort('S');
    const short = frameWithTemplate(empty, t, slotDefaults(t), { media });
    expect(isFramed(short)).toBe(true);
    expect(short.canvas.background).toBe('#ffffff');
    const items = short.tracks.flatMap((x) => x.items);
    expect(items.some((i) => i.slotId === 'post')).toBe(true);
    expect(items.some((i) => i.type === 'video')).toBe(false);
    expect(shortDuration(short)).toBeGreaterThan(0);
    expect(needsFraming(short)).toBe(false);
  });

  it('frames a video added later in the window, with the length of the video', () => {
    const t = tpl('post-x-light');
    const blank = frameWithTemplate(createShort('S'), t, slotDefaults(t), { media });
    const clip = withClip();
    const v = clip.tracks.flatMap((x) => x.items).find((i) => i.id === 'v')!;
    // The video lands on the first video track of the short, as it would when added.
    const first = blank.tracks.findIndex((x) => x.kind === 'video' && !x.items.some((i) => i.slotId));
    const added = { ...blank, tracks: blank.tracks.map((x, i) => (i === first ? { ...x, items: [v] } : x)) };
    expect(needsFraming(added)).toBe(true);
    const framed = frameWithTemplate(added, t, slotDefaults(t), { media });
    expect(needsFraming(framed)).toBe(false);
    const clipAfter = framed.tracks.flatMap((x) => x.items).find((i) => i.id === 'v');
    expect(clipAfter?.type === 'video' && !!clipAfter.layout).toBe(true);
    expect(shortDuration(framed)).toBe(12_000_000);
    // And taking the template off leaves the video and nothing of the card.
    const off = unframeTemplate(framed);
    expect(off.tracks.flatMap((x) => x.items).map((i) => i.id)).toContain('v');
    expect(off.tracks.flatMap((x) => x.items).some((i) => i.slotId === 'post')).toBe(false);
  });

  it('takes the template off an empty short', () => {
    const t = tpl('post-x-light');
    const off = unframeTemplate(frameWithTemplate(createShort('S'), t, slotDefaults(t), { media }));
    expect(off.tracks.flatMap((x) => x.items)).toHaveLength(0);
    expect(isFramed(off)).toBe(false);
  });
});
