/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cardData, cardDef, CARD_DEFS, cardSummary, parseChatLine, parseTierLine } from './cards';
import { ContentPackSchema } from './content';
import { isPostKind, postGeometry } from './post-cards';
import { createShort } from './project';
import { replaceMedia } from './replace-media';
import { ShortSchema, type MediaAsset, type Short } from './schema/project';
import {
  applySlotValues,
  getPath,
  hasOverlay,
  instantiateTemplate,
  isMediaSlot,
  liveSlots,
  missingMedia,
  setPath,
  shortToTemplate,
  slotDefaults,
  slotTargets,
  templateDuration,
  templateOverlay,
  TemplateSchema,
  type MediaInfo,
  type SlotValues,
  type Template,
} from './template';

const here = dirname(fileURLToPath(import.meta.url));
const pack = ContentPackSchema.parse(JSON.parse(readFileSync(join(here, '../../../content/packs/templates.json'), 'utf8')));

const MEDIA: Record<string, MediaInfo> = {
  video: { id: 'video', kind: 'video', durationMicros: 30_000_000, width: 1920, height: 1080 },
  short: { id: 'short', kind: 'video', durationMicros: 8_000_000, width: 1080, height: 1920 },
  song: { id: 'song', kind: 'audio', durationMicros: 40_000_000, width: 0, height: 0 },
  still: { id: 'still', kind: 'image', durationMicros: 0, width: 1000, height: 1000 },
};
const lookup = (id: string): MediaInfo | undefined => MEDIA[id];

/** A value for every media slot of a template. */
function mediaValues(t: Template, only?: string[]): SlotValues {
  const out: SlotValues = {};
  for (const slot of t.slots.filter(isMediaSlot)) {
    if (only && !only.includes(slot.id)) continue;
    const id = slot.accept === 'audio' ? 'song' : slot.accept === 'image' ? 'still' : 'video';
    out[slot.id] = { mediaId: id, sourceIn: 0 };
  }
  return out;
}

function items(short: Short) {
  return short.tracks.flatMap((t) => t.items);
}

describe('the template pack', () => {
  it('has every v1 template, with unique ids', () => {
    const ids = pack.templates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const wanted of [
      'tweet-over-video',
      'tweet-above-video',
      'reddit-story',
      'comment-reply',
      'chat-story',
      'gameplay-split',
      'streamer-facecam',
      'reaction-split',
      'before-after',
      'green-screen-reaction',
      'podcast-stack',
      'talking-head',
      'blur-fill',
      'hook-bar',
      'audiogram',
      'two-character-dialogue',
      'text-story',
      'rapid-facts',
      'quote-card',
      'top-n-countdown',
      'tier-list',
      'would-you-rather',
      'quiz-timer',
      'pov-hook',
      'meme-caption',
      'lyrics-karaoke',
    ]) {
      expect(ids, wanted).toContain(wanted);
    }
  });

  for (const t of pack.templates) {
    describe(t.id, () => {
      it('has slots whose targets exist', () => {
        const handles = new Set(items(t.short).flatMap((i) => (i.slotId ? [i.slotId] : [])));
        const slotIds = t.slots.map((s) => s.id);
        expect(new Set(slotIds).size).toBe(slotIds.length);
        for (const slot of t.slots) {
          const targets = slotTargets(slot);
          expect(targets.length, `${slot.id} has no targets`).toBeGreaterThan(0);
          for (const target of targets) {
            if (target.item === '@short') {
              expect(getPath(t.short, target.path), `${slot.id} → ${target.path}`).not.toBeUndefined();
              continue;
            }
            expect(handles.has(target.item), `${slot.id} → handle ${target.item}`).toBe(true);
            const item = items(t.short).find((i) => i.slotId === target.item)!;
            if (target.path === 'media') {
              expect(item.type === 'video' || item.type === 'audio').toBe(true);
            } else {
              // The property, or the object that holds it (card fields and effect values start out unset).
              const parent = target.path.includes('.') ? target.path.slice(0, target.path.lastIndexOf('.')) : null;
              const found = parent ? getPath(item, parent) : item;
              expect(found, `${slot.id} → ${target.path}`).not.toBeUndefined();
            }
            if (target.path.startsWith('card.data.') && item.type === 'text' && item.card) {
              const key = target.path.slice('card.data.'.length);
              expect(
                cardDef(item.card.kind)?.fields.some((f) => f.key === key),
                `${slot.id}: ${key} is a field`,
              ).toBe(true);
            }
          }
        }
        for (const s of t.slots.filter(isMediaSlot)) expect(handles.has(s.id) || s.targets.length > 0).toBe(true);
        if (t.timing.mode === 'media')
          expect(t.slots.some((s) => s.id === (t.timing as { slot: string }).slot && s.type === 'media')).toBe(true);
        for (const h of t.timing.stretch) expect(handles.has(h), `stretch ${h}`).toBe(true);
        for (const h of t.timing.tail) expect(handles.has(h), `tail ${h}`).toBe(true);
      });

      it('fills into a valid short', () => {
        const values = { ...slotDefaults(t), ...mediaValues(t) };
        expect(missingMedia(t, values)).toEqual([]);
        const short = instantiateTemplate(t, values, { media: lookup });
        expect(() => ShortSchema.parse(short)).not.toThrow();
        const all = items(short);
        expect(all.length).toBeGreaterThan(0);
        const total = templateDuration(t, values, lookup);
        for (const it of all) {
          expect(it.start + it.duration, it.id).toBeLessThanOrEqual(total);
          if (it.type !== 'text') expect(MEDIA[it.mediaId], `${it.id} media`).toBeDefined();
        }
        expect(short.templateRef?.id).toBe(t.id);
        // One item at a time per track: overlapping items on a track would hide each other.
        for (const track of short.tracks) {
          const sorted = [...track.items].sort((a, b) => a.start - b.start);
          for (let i = 1; i < sorted.length; i++) {
            expect(sorted[i]!.start, `${track.name}: ${sorted[i]!.slotId} overlaps ${sorted[i - 1]!.slotId}`).toBeGreaterThanOrEqual(
              sorted[i - 1]!.start + sorted[i - 1]!.duration,
            );
          }
        }
      });

      it('leaves out optional media that is not given', () => {
        const required = t.slots
          .filter(isMediaSlot)
          .filter((s) => !s.optional)
          .map((s) => s.id);
        const values = { ...slotDefaults(t), ...mediaValues(t, required) };
        const short = instantiateTemplate(t, values, { media: lookup });
        for (const it of items(short)) if (it.type !== 'text') expect(it.mediaId.startsWith('slot:'), `${it.id} left unfilled`).toBe(false);
      });
    });
  }
});

describe('filling', () => {
  const t = (id: string): Template => pack.templates.find((x) => x.id === id)!;

  it('sets the length from the main media, within limits', () => {
    const tpl = t('gameplay-split');
    const values = { ...slotDefaults(tpl), ...mediaValues(tpl) };
    expect(templateDuration(tpl, values, lookup)).toBe(30_000_000);
    const shortVals = { ...values, content: { mediaId: 'short', sourceIn: 0 } };
    expect(templateDuration(tpl, shortVals, lookup)).toBe(8_000_000);
    const clipped = { ...values, content: { mediaId: 'video', sourceIn: 28_000_000 } };
    expect(templateDuration(tpl, clipped, lookup)).toBe(5_000_000); // the minimum
  });

  it('moves the split of a stacked template and refits the pictures', () => {
    const tpl = t('gameplay-split');
    const values = { ...slotDefaults(tpl), ...mediaValues(tpl), split: 0.4 };
    const short = instantiateTemplate(tpl, values, { media: lookup });
    const top = items(short).find((i) => i.slotId === 'content' && i.type === 'video')!;
    const bottom = items(short).find((i) => i.slotId === 'gameplay')!;
    if (top.type !== 'video' || bottom.type !== 'video') throw new Error('video');
    expect(top.layout!.regions[0]!.dst.height).toBeCloseTo(0.4);
    expect(bottom.layout!.regions[0]!.dst.y).toBeCloseTo(0.4);
    expect(bottom.layout!.regions[0]!.dst.height).toBeCloseTo(0.6);
    // A 16:9 picture shown in a window 1080 × 768 keeps its height and loses width.
    const src = top.layout!.regions[0]!.src;
    expect(src.height).toBeCloseTo(1);
    expect(src.width).toBeLessThan(1);
  });

  it('writes text into a card and keeps the timeline label in step', () => {
    const tpl = t('tweet-over-video');
    const values = { ...slotDefaults(tpl), ...mediaValues(tpl), name: 'Pat Doe', text: 'Hello there' };
    const short = instantiateTemplate(tpl, values, { media: lookup });
    const card = items(short).find((i) => i.slotId === 'tweet')!;
    if (card.type !== 'text' || !card.card) throw new Error('card');
    expect(card.card.data['name']).toBe('Pat Doe');
    expect(card.card.data['text']).toBe('Hello there');
    expect(card.content).toBe('Pat Doe');
  });

  it('lays the video window of a post template exactly over the media area of its card', () => {
    const postKindOf = (tpl: (typeof pack.templates)[number]) => {
      const card = items(instantiateTemplate(tpl, { ...slotDefaults(tpl), ...mediaValues(tpl, ['main']) }, { media: lookup })).find(
        (i) => i.slotId === 'post',
      );
      return card?.type === 'text' ? card.card?.kind : undefined;
    };
    const posts = pack.templates.filter((tpl) => {
      const kind = postKindOf(tpl);
      return kind !== undefined && isPostKind(kind);
    });
    const ids = posts.map((tpl) => tpl.id);
    for (const app of ['instagram', 'linkedin', 'threads', 'x'])
      for (const theme of ['dark', 'light']) expect(ids, 'post-' + app + '-' + theme).toContain('post-' + app + '-' + theme);
    // The nine frame looks (hook, podcast, news, quote, phone, glow, terminal, YouTube, comment) are a template each in dark and in light.
    expect(posts.length).toBe(26);
    for (const tpl of posts) {
      for (const lines of [1, 3, 8]) {
        const short = instantiateTemplate(tpl, { ...slotDefaults(tpl), ...mediaValues(tpl, ['main']), lines }, { media: lookup });
        const card = items(short).find((i) => i.slotId === 'post');
        const video = items(short).find((i) => i.slotId === 'main' && i.type === 'video');
        if (card?.type !== 'text' || !card.card || video?.type !== 'video' || !video.layout) throw new Error('post template parts');
        expect(isPostKind(card.card.kind), card.card.kind).toBe(true);
        if (!isPostKind(card.card.kind)) continue;
        expect(card.card.data['textLines']).toBe(lines);
        const geo = postGeometry(card.card.kind, lines, card.card.data['flat'] === true);
        const { width: W, height: H } = short.canvas;
        const sc = card.transform.scale;
        const left = card.transform.x * W - 470 * sc;
        const top = card.transform.y * H - (geo.height * sc) / 2;
        const dst = video.layout.regions[0]!.dst;
        const label = `${tpl.id}, ${lines} lines`;
        expect(dst.x * W, label).toBeCloseTo(left + geo.media.x * sc, 3);
        expect(dst.y * H, label).toBeCloseTo(top + geo.media.y * sc, 3);
        expect(dst.width * W, label).toBeCloseTo(geo.media.width * sc, 3);
        expect(dst.height * H, label).toBeCloseTo(geo.media.height * sc, 3);
        // The whole card is on the frame.
        expect(top).toBeGreaterThanOrEqual(0);
        expect(top + geo.height * sc).toBeLessThanOrEqual(H);
      }
    }
  });

  it('gives each look of the gallery a font, a text size, a video corner radius and, with an avatar, a profile picture', () => {
    const looks = pack.templates.filter((tpl) => tpl.category !== 'text');
    expect(looks.length).toBe(24);
    const withAvatar = [
      'post-x-light',
      'post-x-dark',
      'post-linkedin-light',
      'post-linkedin-dark',
      'post-threads-light',
      'post-threads-dark',
      'youtube-shorts-banner',
      'youtube-shorts-banner-light',
      'comment-spotlight',
      'comment-spotlight-light',
    ];
    for (const tpl of looks) {
      const ids = tpl.slots.map((sl) => sl.id);
      expect(ids, tpl.id).toEqual(expect.arrayContaining(['font', 'text-size', 'video-radius']));
      expect(ids.includes('avatar'), tpl.id).toBe(withAvatar.includes(tpl.id));
      // The radius slot moves the clip's window; the font and size are fields of the card.
      const base = { ...slotDefaults(tpl), ...mediaValues(tpl, ['main']) };
      const short = instantiateTemplate(tpl, { ...base, 'video-radius': 40, font: 'Oswald', 'text-size': 120 }, { media: lookup });
      const all = items(short);
      const video = all.find((it) => it.slotId === 'main' && it.type === 'video');
      const card = all.find((it) => it.slotId === 'post');
      if (video?.type !== 'video' || !video.layout || card?.type !== 'text' || !card.card) throw new Error('parts of ' + tpl.id);
      expect(video.layout.regions[0]!.radius, tpl.id).toBeCloseTo(40 * card.transform.scale, 3);
      expect(card.card.data['font'], tpl.id).toBe('Oswald');
      expect(card.card.data['textSize'], tpl.id).toBe(120);
    }
  });

  it('lays a profile picture over the avatar of a card, in a circle, and moves it with the lines', () => {
    const tpl = t('post-x-light');
    const base = { ...slotDefaults(tpl), ...mediaValues(tpl, ['main']), avatar: { mediaId: 'm-img', sourceIn: 0 } };
    const at = (lines: number) => {
      const all = items(instantiateTemplate(tpl, { ...base, lines }, { media: lookup }));
      const pic = all.find((it) => it.slotId === 'avatar');
      const card = all.find((it) => it.slotId === 'post');
      if (pic?.type !== 'video' || !pic.layout || card?.type !== 'text') throw new Error('avatar parts');
      return { dst: pic.layout.regions[0]!.dst, radius: pic.layout.regions[0]!.radius, card };
    };
    const one = at(1);
    const six = at(6);
    // The same left edge and size; lower with more lines, because the card grows around the middle of the frame.
    expect(six.dst.x).toBeCloseTo(one.dst.x, 6);
    expect(six.dst.y).toBeLessThan(one.dst.y);
    expect(one.radius).toBeCloseTo((one.dst.width * 1080) / 2, 3);
    const geo = postGeometry('post-x', 3, true);
    const mid = at(3);
    const sc = mid.card.transform.scale;
    expect(mid.dst.y * 1920).toBeCloseTo(960 - (geo.height * sc) / 2 + 20 * sc, 3);
  });

  it('edits slots again on a short that has been changed since', () => {
    const tpl = t('hook-bar');
    const values = { ...slotDefaults(tpl), ...mediaValues(tpl) };
    let short = instantiateTemplate(tpl, values, { media: lookup });
    short = {
      ...short,
      tracks: short.tracks.map((tr) => ({
        ...tr,
        items: tr.items.map((it) => (it.slotId === 'hook' && it.type === 'text' ? { ...it, start: 1_000_000 } : it)),
      })),
    };
    const next = applySlotValues(short, tpl, { ...values, hook: 'New headline' }, { media: lookup });
    const hook = items(next).find((i) => i.slotId === 'hook')!;
    if (hook.type !== 'text') throw new Error('text');
    expect(hook.content).toBe('New headline');
    expect(hook.start).toBe(1_000_000);
    expect(liveSlots(next, tpl).map((s) => s.id)).toContain('hook');
  });

  it('swaps the clip of a media slot and keeps the rest', () => {
    const tpl = t('talking-head');
    const values = { ...slotDefaults(tpl), ...mediaValues(tpl, ['main']) };
    const short = instantiateTemplate(tpl, values, { media: lookup });
    const swapped = applySlotValues(short, tpl, { ...values, main: { mediaId: 'short', sourceIn: 0 } }, { media: lookup });
    const main = items(swapped).find((i) => i.slotId === 'main' && i.type === 'video')!;
    if (main.type !== 'video') throw new Error('video');
    expect(main.mediaId).toBe('short');
    expect(main.duration).toBe(8_000_000);
    expect(Object.keys(main.keyframes)).toContain('transform.scale');
  });

  it('cleans values to the slot type', () => {
    const tpl = t('quiz-timer');
    const short = instantiateTemplate(
      tpl,
      { ...slotDefaults(tpl), correct: 9, options: ['a', 'b', 'c', 'd', 'e', 'f'] },
      { media: lookup },
    );
    const card = items(short).find((i) => i.slotId === 'card')!;
    if (card.type !== 'text' || !card.card) throw new Error('card');
    expect(card.card.data['correct']).toBe(4);
    expect((card.card.data['options'] as string[]).length).toBe(4);
  });
});

describe('text without video', () => {
  const t = (id: string): Template => pack.templates.find((x) => x.id === id)!;

  it('gives the text and cards of any template, without asking for media', () => {
    for (const tpl of pack.templates) {
      const out = templateOverlay(tpl, slotDefaults(tpl), { media: lookup });
      expect(hasOverlay(tpl)).toBe(out.length > 0);
      for (const it of out) {
        expect(it.type).toBe('text');
        expect(it.slotId).toBeUndefined();
        expect(it.duration).toBeGreaterThan(0);
      }
      // Starts at 0 and every id is new.
      if (out.length) expect(Math.min(...out.map((i) => i.start))).toBe(0);
      expect(new Set(out.map((i) => i.id)).size).toBe(out.length);
    }
    // The gameplay template is only pictures and sound.
    expect(hasOverlay(t('gameplay-split'))).toBe(false);
  });

  it('keeps a card a card, and a text template needs no video', () => {
    const quote = templateOverlay(t('quote-card'), slotDefaults(t('quote-card')), { media: lookup });
    expect(quote).toHaveLength(1);
    expect(quote[0]!.card?.kind).toBe('quote');
    const meme = templateOverlay(t('meme-caption'), slotDefaults(t('meme-caption')), { media: lookup });
    expect(meme.length).toBeGreaterThanOrEqual(2);
  });

  it('is new each time, so two copies do not share ids', () => {
    const a = templateOverlay(t('quote-card'), slotDefaults(t('quote-card')), { media: lookup });
    const b = templateOverlay(t('quote-card'), slotDefaults(t('quote-card')), { media: lookup });
    expect(a[0]!.id).not.toBe(b[0]!.id);
  });
});

describe('save a short as a template', () => {
  const asset = (id: string, kind: MediaAsset['kind'] = 'video'): MediaAsset => ({
    id,
    kind,
    name: id,
    origin: { type: 'file', path: `C:/${id}.mp4` },
    fingerprint: id,
    durationMicros: kind === 'image' ? 0 : 20_000_000,
    width: 1920,
    height: 1080,
    hasVideo: kind !== 'audio',
    hasAudio: kind !== 'image',
  });

  it('turns media, text and card fields into slots', () => {
    const tpl = pack.templates.find((x) => x.id === 'tweet-over-video')!;
    const short = instantiateTemplate(tpl, { ...slotDefaults(tpl), ...mediaValues(tpl) }, { media: lookup });
    const saved = shortToTemplate({ ...short, templateRef: undefined }, { id: 'my-tweet', name: 'My tweet', media: lookup });
    expect(() => TemplateSchema.parse(saved)).not.toThrow();
    expect(saved.category).toBe('custom');
    expect(saved.slots.filter(isMediaSlot).length).toBe(1);
    expect(saved.slots.some((s) => s.id.endsWith('-text'))).toBe(true);
    expect(JSON.stringify(saved.short)).not.toContain('"mediaId":"video"');
    // And it fills again.
    const again = instantiateTemplate(saved, { ...slotDefaults(saved), ...mediaValues(saved) }, { media: lookup });
    expect(items(again).length).toBe(items(short).length);
    expect(again.templateRef?.id).toBe('my-tweet');
    void asset;
  });
});

describe('replace media', () => {
  const asset = (id: string, over: Partial<MediaAsset> = {}): MediaAsset => ({
    id,
    kind: 'video',
    name: id,
    origin: { type: 'file', path: `C:/${id}.mp4` },
    fingerprint: id,
    durationMicros: 20_000_000,
    width: 1920,
    height: 1080,
    hasVideo: true,
    hasAudio: true,
    ...over,
  });

  function withClip(): Short {
    const short = createShort('S');
    const v = { id: 'v', type: 'video' as const, start: 0, duration: 10_000_000, mediaId: 'old', sourceIn: 2_000_000, linkGroupId: 'g' };
    const a = { id: 'a', type: 'audio' as const, start: 0, duration: 10_000_000, mediaId: 'old', sourceIn: 2_000_000, linkGroupId: 'g' };
    return ShortSchema.parse({
      ...short,
      tracks: short.tracks.map((tr, i) =>
        i === 0
          ? {
              ...tr,
              items: [{ ...v, effects: [{ id: 'fx', type: 'blur', params: {} }], crop: { left: 0.1, top: 0, right: 0, bottom: 0 } }],
            }
          : i === 2
            ? { ...tr, items: [a] }
            : tr,
      ),
    });
  }

  it('keeps crop and effects, starts at the beginning and moves the linked sound too', () => {
    const r = replaceMedia(withClip(), 'v', asset('new'));
    const all = r.short.tracks.flatMap((t) => t.items);
    const v = all.find((i) => i.id === 'v')!;
    if (v.type !== 'video') throw new Error('video');
    expect(v.mediaId).toBe('new');
    expect(v.sourceIn).toBe(0);
    expect(v.crop.left).toBe(0.1);
    expect(v.effects).toHaveLength(1);
    expect(all.find((i) => i.id === 'a')).toMatchObject({ mediaId: 'new', sourceIn: 0 });
    expect(r.changed.sort()).toEqual(['a', 'v']);
  });

  it('shortens the clip when the new file is shorter', () => {
    const r = replaceMedia(withClip(), 'v', asset('new', { durationMicros: 4_000_000 }));
    expect(r.short.tracks.flatMap((t) => t.items).find((i) => i.id === 'v')!.duration).toBe(4_000_000);
  });

  it('drops linked sound a silent file cannot fill', () => {
    const r = replaceMedia(withClip(), 'v', asset('mute', { hasAudio: false }));
    expect(r.removed).toEqual(['a']);
    expect(r.short.tracks.flatMap((t) => t.items).some((i) => i.id === 'a')).toBe(false);
  });

  it('refuses a file the clip cannot show', () => {
    const r = replaceMedia(withClip(), 'v', asset('song', { kind: 'audio', hasVideo: false }));
    expect(r.changed).toEqual([]);
  });
});

describe('paths', () => {
  it('sets values through objects and arrays without touching the original', () => {
    const obj = { a: { list: [{ x: 1 }, { x: 2 }] } };
    const next = setPath(obj, 'a.list.1.x', 9);
    expect(next.a.list[1]!.x).toBe(9);
    expect(obj.a.list[1]!.x).toBe(2);
    expect(getPath(next, 'a.list.0.x')).toBe(1);
    expect(getPath(next, 'a.nope.x')).toBeUndefined();
  });
});

describe('cards', () => {
  it('fills defaults and drops bad values', () => {
    const data = cardData({ kind: 'quiz', data: { correct: 12, question: 5, options: 'a\nb', junk: 'x' } });
    expect(data['correct']).toBe(4);
    expect(data['question']).toBe('5');
    expect(data['options']).toEqual(['a', 'b']);
    expect(data['junk']).toBeUndefined();
    expect(data['accent']).toBe('#ffb020');
  });

  it('has a definition and a summary for every kind', () => {
    for (const def of CARD_DEFS) {
      expect(def.fields.length).toBeGreaterThan(0);
      expect(cardSummary({ kind: def.kind, data: {} }).length).toBeGreaterThan(0);
    }
  });

  it('reads chat and tier lines', () => {
    expect(parseChatLine('> hi')).toEqual({ sent: true, text: 'hi' });
    expect(parseChatLine('hey')).toEqual({ sent: false, text: 'hey' });
    expect(parseTierLine('S: a, b ,c')).toEqual({ tier: 'S', entries: ['a', 'b', 'c'] });
  });
});
