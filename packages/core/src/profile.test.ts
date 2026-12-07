import { describe, expect, it } from 'vitest';
import {
  applyProfileToShort,
  canvasForProfile,
  migrateProfile,
  newProfile,
  profileFiles,
  ProfileSchema,
  ProfileVersionError,
  removeProfileItems,
  type ProfileMedia,
} from './profile';
import { createShort } from './project';
import { insertClip, shortDuration } from './timeline';
import { ShortSchema, type MediaAsset, type Short } from './schema/project';

const asset = (id: string, over: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  kind: 'video',
  name: id,
  origin: { type: 'file', path: `C:/${id}.mp4` },
  fingerprint: id,
  durationMicros: 10_000_000,
  width: 1920,
  height: 1080,
  hasVideo: true,
  hasAudio: true,
  ...over,
});

function twoClips(): Short {
  let short = createShort('S');
  short = insertClip(short, { media: asset('a'), sourceIn: 0, sourceOut: 10_000_000, at: 0 }).short;
  short = insertClip(short, { media: asset('b'), sourceIn: 0, sourceOut: 5_000_000, at: 10_000_000 }).short;
  return short;
}

const media: ProfileMedia = {
  logo: asset('logo', { kind: 'image', durationMicros: 0, width: 400, height: 200, hasAudio: false }),
  intro: asset('intro', { durationMicros: 2_000_000 }),
  outro: asset('outro', { durationMicros: 3_000_000 }),
  music: asset('music', { kind: 'audio', durationMicros: 6_000_000, hasVideo: false, width: 0, height: 0 }),
};

function profile() {
  return ProfileSchema.parse({
    ...newProfile('Channel', 'channel'),
    logo: { file: 'assets/logo.png', position: 'top-right', size: 0.2, opacity: 0.8, margin: 40 },
    intro: { file: 'assets/intro.mp4' },
    outro: { file: 'assets/outro.mp4' },
    music: { file: 'assets/music.mp3', volumeDb: -20, duck: true },
    defaultTransition: { type: 'cross-dissolve', duration: 400_000 },
  });
}

describe('profile files', () => {
  it('fills defaults', () => {
    const p = newProfile('My channel', 'my-channel');
    expect(p).toMatchObject({ schemaVersion: 1, aspect: '9:16', templateId: null, logo: null, brandColors: [], slotDefaults: {} });
  });

  it('reads the current version and rejects newer or broken ones', () => {
    const p = newProfile('X', 'x');
    expect(migrateProfile(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(() => migrateProfile({ ...p, schemaVersion: 9 })).toThrow(/newer version/);
    expect(() => migrateProfile({ name: 'x' })).toThrow(ProfileVersionError);
    expect(() => migrateProfile([])).toThrow(ProfileVersionError);
  });

  it('walks old versions forward with the migrations it is given', () => {
    const old = { ...newProfile('Old', 'old'), schemaVersion: 0 };
    expect(() => migrateProfile({ ...old, schemaVersion: 0 })).toThrow(/schemaVersion/);
  });

  it('keeps asset paths inside the profile folder', () => {
    const p = newProfile('X', 'x');
    expect(() => ProfileSchema.parse({ ...p, logo: { file: '../secret.png' } })).toThrow();
    expect(() => ProfileSchema.parse({ ...p, logo: { file: 'C:/x.png' } })).toThrow();
    expect(() => ProfileSchema.parse({ ...p, logo: { file: 'assets/ok.png' } })).not.toThrow();
  });

  it('lists the files it uses once each', () => {
    const p = { ...profile(), fonts: [{ family: 'Brand', file: 'assets/brand.ttf' }] };
    expect(profileFiles(p).sort()).toEqual([
      'assets/brand.ttf',
      'assets/intro.mp4',
      'assets/logo.png',
      'assets/music.mp3',
      'assets/outro.mp4',
    ]);
  });

  it('gives new shorts the profile frame shape', () => {
    expect(canvasForProfile({ ...newProfile('S', 's'), aspect: '1:1' })).toMatchObject({ width: 1080, height: 1080 });
  });
});

describe('applyProfileToShort', () => {
  it('adds intro, outro, logo, music and transitions', () => {
    const base = twoClips();
    const out = applyProfileToShort(base, profile(), media);
    expect(() => ShortSchema.parse(out)).not.toThrow();
    expect(out.profileRef).toBe('channel');
    const all = out.tracks.flatMap((t) => t.items);
    const tag = (s: string) => all.filter((i) => i.slotId === s);
    // Intro first, the original clips pushed right by its length, the outro last.
    expect(tag('profile-intro')[0]).toMatchObject({ start: 0, duration: 2_000_000 });
    expect(all.find((i) => i.type === 'video' && i.mediaId === 'a')!.start).toBe(2_000_000);
    expect(tag('profile-outro')[0]!.start).toBe(17_000_000);
    expect(shortDuration(out)).toBe(20_000_000);
    // Logo spans everything, in the top right corner.
    const logo = tag('profile-logo')[0]!;
    expect(logo.duration).toBe(20_000_000);
    if (logo.type !== 'video') throw new Error('video');
    expect(logo.transform.x).toBeGreaterThan(0.5);
    expect(logo.transform.y).toBeLessThan(0.2);
    expect(logo.transform.opacity).toBe(0.8);
    // Music repeats to cover the short and fades out at the end.
    const songs = tag('profile-music');
    expect(songs.length).toBe(4);
    expect(songs.reduce((s, i) => s + i.duration, 0)).toBe(20_000_000);
    expect(songs.at(-1)).toMatchObject({ fadeOut: 1_500_000 });
    // A transition on each cut between video clips on V1.
    expect(out.tracks[0]!.transitions.length).toBeGreaterThan(0);
  });

  it('can be applied again without doubling anything', () => {
    const base = twoClips();
    const once = applyProfileToShort(base, profile(), media);
    const twice = applyProfileToShort(once, profile(), media);
    const count = (s: Short, tag: string) => s.tracks.flatMap((t) => t.items).filter((i) => i.slotId === tag).length;
    for (const tag of ['profile-intro', 'profile-outro', 'profile-logo', 'profile-music'])
      expect(count(twice, tag), tag).toBe(count(once, tag));
    expect(shortDuration(twice)).toBe(shortDuration(once));
    expect(twice.tracks.filter((t) => t.name === 'Profile logo').length).toBe(1);
  });

  it('can be taken off, restoring the original timing', () => {
    const base = twoClips();
    const applied = applyProfileToShort(base, profile(), media);
    const removed = removeProfileItems(applied);
    expect(shortDuration(removed)).toBe(shortDuration(base));
    expect(removed.tracks.flatMap((t) => t.items).some((i) => i.slotId?.startsWith('profile-'))).toBe(false);
    expect(removed.tracks.some((t) => t.name.startsWith('Profile '))).toBe(false);
    const a = removed.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.mediaId === 'a');
    expect(a?.start).toBe(0);
  });

  it('skips what the profile does not have', () => {
    const base = twoClips();
    const out = applyProfileToShort(base, { ...newProfile('Bare', 'bare') }, {});
    expect(out.tracks.flatMap((t) => t.items).length).toBe(base.tracks.flatMap((t) => t.items).length);
    expect(out.profileRef).toBe('bare');
  });

  it('adds default effects to clips that have none', () => {
    const p = {
      ...newProfile('Fx', 'fx'),
      defaultEffects: [{ id: 'x', type: 'vignette', enabled: true, scope: 'all' as const, params: {} }],
    };
    const out = applyProfileToShort(twoClips(), p, {});
    const clips = out.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video');
    expect(clips.length).toBeGreaterThan(0);
    for (const c of clips) if (c.type === 'video') expect(c.effects.map((e) => e.type)).toEqual(['vignette']);
  });
});
