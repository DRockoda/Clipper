import { describe, expect, it } from 'vitest';
import { buildLibrary, ContentPackSchema } from './content';
import {
  BUILTIN_MUSIC_COLLECTIONS,
  creditLine,
  creditProblem,
  creditsText,
  durationMatches,
  licenceAllowed,
  licenceInfo,
  MUSIC_DEFAULT_VOLUME_DB,
  placeAudioTrack,
  shortCredits,
} from './music';
import { createShort } from './project';
import { MediaAssetSchema, type MediaAsset, type MusicCredit } from './schema/project';
import { insertClip, itemEnd, shortDuration, tracksOfKind } from './timeline';

const S = 1_000_000;

const credit = (over: Partial<MusicCredit> = {}): MusicCredit => ({
  trackId: 't1',
  kind: 'music',
  title: 'Upbeat Corporate',
  creator: 'Soundrider',
  licence: 'by',
  licenceVersion: '3.0',
  landingUrl: 'https://www.jamendo.com/track/1670486',
  ...over,
});

const audio = (id: string, seconds: number, c?: MusicCredit): MediaAsset => ({
  id,
  kind: 'audio',
  name: `${id}.mp3`,
  origin: { type: 'file', path: `C:/${id}.mp3` },
  fingerprint: id,
  durationMicros: seconds * S,
  width: 0,
  height: 0,
  hasVideo: false,
  hasAudio: true,
  ...(c ? { credit: c } : {}),
});

const video = (id: string, seconds: number): MediaAsset => ({
  ...audio(id, seconds),
  kind: 'video',
  hasVideo: true,
  width: 1920,
  height: 1080,
});

describe('licences', () => {
  it('labels with the version where there is one', () => {
    expect(licenceInfo('by', '4.0').label).toBe('CC BY 4.0');
    expect(licenceInfo('by-sa', '3.0').label).toBe('CC BY-SA 3.0');
    expect(licenceInfo('cc0', '1.0').label).toBe('CC0 1.0');
    expect(licenceInfo('pdm', '1.0').label).toBe('Public Domain');
  });

  it('knows what each allows', () => {
    expect(licenceInfo('cc0')).toMatchObject({ commercial: true, modifiable: true, attribution: false });
    expect(licenceInfo('by')).toMatchObject({ commercial: true, modifiable: true, attribution: true });
    expect(licenceInfo('by-nd')).toMatchObject({ commercial: true, modifiable: false });
    expect(licenceInfo('by-nc')).toMatchObject({ commercial: false, modifiable: true });
    expect(licenceInfo('by-nc-nd')).toMatchObject({ commercial: false, modifiable: false });
  });

  it('treats an unknown licence as the most restrictive', () => {
    expect(licenceInfo('something-new')).toMatchObject({ commercial: false, modifiable: false, attribution: true });
    expect(licenceAllowed('something-new', 'safe')).toBe(false);
    expect(licenceAllowed('something-new', 'commercial')).toBe(false);
  });

  it('keeps "all rights reserved" and "no licence stated" for listening only', () => {
    for (const code of ['arr', 'unknown', 'something-new']) {
      expect(licenceInfo(code)).toMatchObject({ reusable: false, commercial: false, modifiable: false });
      expect(licenceAllowed(code, 'commercial')).toBe(false);
      expect(licenceAllowed(code, 'any')).toBe(true);
    }
    expect(licenceInfo('arr').label).toBe('All rights reserved');
    expect(licenceInfo('unknown').label).toBe('No licence stated');
    for (const code of ['cc0', 'pdm', 'by', 'by-nc-nd']) expect(licenceInfo(code).reusable).toBe(true);
  });

  it('filters: safe needs commercial and changes, commercial allows no-derivatives, any allows all', () => {
    for (const code of ['cc0', 'pdm', 'by', 'by-sa']) expect(licenceAllowed(code, 'safe')).toBe(true);
    for (const code of ['by-nd', 'by-nc', 'by-nc-sa', 'by-nc-nd']) expect(licenceAllowed(code, 'safe')).toBe(false);
    expect(licenceAllowed('by-nd', 'commercial')).toBe(true);
    expect(licenceAllowed('by-nc', 'commercial')).toBe(false);
    expect(licenceAllowed('by-nc-nd', 'any')).toBe(true);
  });
});

describe('credits', () => {
  it('writes the line the way a video description wants it', () => {
    expect(creditLine(credit())).toBe('Music: "Upbeat Corporate" by Soundrider (CC BY 3.0) https://www.jamendo.com/track/1670486');
  });

  it('says sound effect, and leaves out a missing creator', () => {
    expect(creditLine(credit({ kind: 'sfx', creator: undefined, licence: 'by', licenceVersion: '4.0', landingUrl: undefined }))).toBe(
      'Sound effect: "Upbeat Corporate" (CC BY 4.0)',
    );
  });

  it('adds no link for a licence that needs no credit', () => {
    expect(creditLine(credit({ licence: 'cc0', licenceVersion: '1.0' }))).toBe('Music: "Upbeat Corporate" by Soundrider (CC0 1.0)');
  });

  it('lists each track once, in order', () => {
    const a = credit({ trackId: 'a', title: 'A' });
    const b = credit({ trackId: 'b', title: 'B' });
    expect(creditsText([a, b, a])).toBe([creditLine(a), creditLine(b)].join('\n'));
    expect(creditsText([])).toBe('');
  });

  it('collects the credits of what a short uses, by position on the timeline', () => {
    const ca = credit({ trackId: 'a', title: 'First' });
    const cb = credit({ trackId: 'b', title: 'Second', kind: 'sfx' });
    const m = [audio('m1', 30, ca), audio('m2', 2, cb), audio('plain', 10)];
    let short = createShort();
    short = placeAudioTrack(short, { media: m[1]!, at: 5 * S, kind: 'sfx', shortEnd: 20 * S }).short;
    short = placeAudioTrack(short, { media: m[0]!, at: 0, kind: 'music', shortEnd: 20 * S }).short;
    short = placeAudioTrack(short, { media: m[2]!, at: 8 * S, kind: 'sfx', shortEnd: 20 * S }).short;
    expect(shortCredits(short, m).map((c) => c.title)).toEqual(['First', 'Second']);
  });

  it('flags tracks a monetized video must not use as they are', () => {
    expect(creditProblem(credit({ licence: 'by-nc' }))).toMatch(/commercial/);
    expect(creditProblem(credit({ licence: 'by-nd' }))).toMatch(/changes/);
    expect(creditProblem(credit())).toBeNull();
  });
});

describe('duration filter', () => {
  it('buckets by length in milliseconds', () => {
    expect(durationMatches(12_000, 'short')).toBe(true);
    expect(durationMatches(30_000, 'short')).toBe(false);
    expect(durationMatches(30_000, 'medium')).toBe(true);
    expect(durationMatches(120_000, 'medium')).toBe(false);
    expect(durationMatches(120_000, 'long')).toBe(true);
    expect(durationMatches(999_999_999, 'any')).toBe(true);
  });
});

describe('collections', () => {
  it('has the moods and sound-effect sets of the spec', () => {
    const names = (kind: string) => BUILTIN_MUSIC_COLLECTIONS.filter((c) => c.kind === kind).map((c) => c.name);
    for (const mood of ['Upbeat', 'Chill', 'Lo-fi', 'Cinematic', 'Dramatic', 'Funny']) expect(names('music')).toContain(mood);
    for (const sfx of ['Whoosh', 'Pop', 'Ding', 'Riser', 'Boom']) expect(names('sfx')).toContain(sfx);
    expect(new Set(BUILTIN_MUSIC_COLLECTIONS.map((c) => c.id)).size).toBe(BUILTIN_MUSIC_COLLECTIONS.length);
  });

  it('a content pack adds to them and can replace one by id', () => {
    const pack = ContentPackSchema.parse({
      format: 1,
      id: 'moods',
      name: 'Moods',
      version: 1,
      musicCollections: [
        { id: 'chill', name: 'Chill vibes', kind: 'music', query: 'chill vibes' },
        { id: 'sports', name: 'Sports', kind: 'music', query: 'sports' },
      ],
    });
    const lib = buildLibrary([pack], { hasEffect: () => true });
    expect(lib.musicCollections.find((c) => c.id === 'chill')?.query).toBe('chill vibes');
    expect(lib.musicCollections.some((c) => c.id === 'sports')).toBe(true);
    expect(lib.musicCollections.length).toBe(BUILTIN_MUSIC_COLLECTIONS.length + 1);
  });

  it('a pack without collections leaves the built-in ones', () => {
    const pack = ContentPackSchema.parse({ format: 1, id: 'x', name: 'X', version: 1 });
    expect(buildLibrary([pack], { hasEffect: () => true }).musicCollections).toHaveLength(BUILTIN_MUSIC_COLLECTIONS.length);
  });
});

describe('placing a track on the timeline', () => {
  const base = (): ReturnType<typeof createShort> =>
    insertClip(createShort(), { media: video('v', 20), sourceIn: 0, sourceOut: 20 * S, at: 0 }).short;

  it('puts music on the free lane under the clip, quieter than speech and ending with the short', () => {
    const r = placeAudioTrack(base(), { media: audio('song', 180), at: 0, kind: 'music', shortEnd: 20 * S });
    expect(r.id).not.toBeNull();
    const lanes = tracksOfKind(r.short, 'audio');
    // A1 holds the clip's own sound; the music goes to A2.
    expect(lanes[0]!.track.items).toHaveLength(1);
    const item = lanes[1]!.track.items[0]!;
    expect(item).toMatchObject({ type: 'audio', mediaId: 'song', start: 0, duration: 20 * S, volumeDb: MUSIC_DEFAULT_VOLUME_DB });
    expect(item.type === 'audio' && item.fadeOut).toBe(1 * S);
    expect(shortDuration(r.short)).toBe(20 * S);
  });

  it('plays a short music file whole, and a sound effect whole at full level', () => {
    const music = placeAudioTrack(base(), { media: audio('jingle', 8), at: 2 * S, kind: 'music', shortEnd: 20 * S });
    const jingle = tracksOfKind(music.short, 'audio')[1]!.track.items[0]!;
    expect(jingle).toMatchObject({ start: 2 * S, duration: 8 * S });
    const fx = placeAudioTrack(base(), { media: audio('whoosh', 3), at: 4 * S, kind: 'sfx', shortEnd: 20 * S });
    const whoosh = tracksOfKind(fx.short, 'audio')[1]!.track.items[0]!;
    expect(whoosh).toMatchObject({ start: 4 * S, duration: 3 * S, volumeDb: 0, fadeOut: 0 });
  });

  it('cuts a sound effect that would run past the end of the short, so the short never gets longer', () => {
    const fx = placeAudioTrack(base(), { media: audio('long-fx', 6), at: 18 * S, kind: 'sfx', shortEnd: 20 * S });
    const item = tracksOfKind(fx.short, 'audio')[1]!.track.items[0]!;
    expect(itemEnd(item)).toBe(20 * S);
    expect(item).toMatchObject({ volumeDb: 0, fadeOut: 1 * S });
    expect(shortDuration(fx.short)).toBe(20 * S);
  });

  it('uses a free lane, and adds a new one rather than overwrite', () => {
    let short = base();
    short = placeAudioTrack(short, { media: audio('song', 180), at: 0, kind: 'music', shortEnd: 20 * S }).short;
    const r = placeAudioTrack(short, { media: audio('whoosh', 2), at: 5 * S, kind: 'sfx', shortEnd: 20 * S });
    const lanes = tracksOfKind(r.short, 'audio');
    expect(lanes).toHaveLength(3);
    expect(lanes[2]!.track.name).toBe('A3');
    expect(lanes[2]!.track.items[0]).toMatchObject({ mediaId: 'whoosh', start: 5 * S });
    // The music and the clip's sound are untouched.
    expect(lanes[1]!.track.items).toHaveLength(1);
    expect(lanes[0]!.track.items).toHaveLength(1);
  });

  it('reuses a lane once the earlier effect is over', () => {
    let short = base();
    short = placeAudioTrack(short, { media: audio('a', 2), at: 0, kind: 'sfx', shortEnd: 20 * S }).short;
    short = placeAudioTrack(short, { media: audio('b', 2), at: 5 * S, kind: 'sfx', shortEnd: 20 * S }).short;
    const lanes = tracksOfKind(short, 'audio');
    expect(lanes).toHaveLength(2);
    expect(lanes[1]!.track.items.map((i) => i.start)).toEqual([0, 5 * S]);
  });

  it('refuses an empty file', () => {
    const short = base();
    expect(placeAudioTrack(short, { media: audio('empty', 0), at: 0, kind: 'music', shortEnd: 20 * S })).toEqual({ short, id: null });
  });
});

describe('media with a credit', () => {
  it('reads and keeps the credit, and old media without one is fine', () => {
    const withCredit = MediaAssetSchema.parse(audio('x', 10, credit()));
    expect(withCredit.credit?.title).toBe('Upbeat Corporate');
    const { credit: _omit, ...plain } = audio('y', 10, credit());
    expect(MediaAssetSchema.parse(plain).credit).toBeUndefined();
  });
});
