import { z } from 'zod';
import { PackTextPresetSchema } from './content';
import { addDefaultTransitions, newEffect } from './edits';
import { createId } from './ids';
import { fitSize } from './layout';
import { CANVAS_PRESETS, createTrack, newAudioItem, newVideoItem } from './project';
import {
  EffectSchema,
  SlotValueSchema,
  TextStyleSchema,
  type Canvas,
  type Item,
  type MediaAsset,
  type Short,
  type Track,
} from './schema/project';
import { rippleInsertSpace, shortDuration, tracksOfKind, withTracks } from './timeline';
import { transitionDef } from './registry';

/**
 * Profiles (SPEC §6.11): the choices that make a channel look like itself — template, slot
 * defaults, brand colours and fonts, logo, intro and outro, music, transition, safe zone, export
 * preset — set once and applied to every new short. A profile is a JSON file plus the files it
 * uses (logo, intro, outro, music, fonts), kept in a folder of its own and shared as a `.clipprofile`
 * zip. File names inside the profile are relative to that folder ("assets/logo.png").
 */

export const CURRENT_PROFILE_SCHEMA_VERSION = 1;

const Fraction = z.number().min(0).max(1);
/** A file in the profile's folder. */
const AssetPath = z
  .string()
  .min(1)
  .max(200)
  .regex(/^assets\/[^\\/:*?"<>|]+$/, "a file in the profile's assets folder");

export const ProfileCornerSchema = z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

export const ProfileLogoSchema = z.object({
  file: AssetPath,
  position: ProfileCornerSchema.default('top-right'),
  /** Width as a fraction of the canvas width. */
  size: z.number().min(0.04).max(0.6).default(0.18),
  opacity: Fraction.default(0.9),
  /** Distance from the edge, pixels on a 1080-wide canvas. */
  margin: z.number().min(0).max(300).default(48),
});

export const ProfileMusicSchema = z.object({
  file: AssetPath,
  volumeDb: z.number().min(-60).max(12).default(-18),
  /** Dips under speech. */
  duck: z.boolean().default(true),
});

export const ProfileSchema = z.object({
  schemaVersion: z.literal(CURRENT_PROFILE_SCHEMA_VERSION),
  id: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().trim().min(1).max(60),
  /** Shown beside the name in the switcher. */
  color: z.string().default('#6e4fff'),
  /** Frame shape of new shorts. */
  aspect: z.enum(['9:16', '1:1', '4:5', '16:9']).default('9:16'),
  /** Template that "New short from profile" fills; null = an empty short. */
  templateId: z.string().nullable().default(null),
  /** Slot values used for every template that has a slot of that id ("name", "handle", "accent"). */
  slotDefaults: z.record(z.string(), SlotValueSchema).default({}),
  /** Slot values for one template: templateId → slot id → value. */
  templateDefaults: z.record(z.string(), z.record(z.string(), SlotValueSchema)).default({}),
  /** Brand colours: the first colour is the primary one. */
  brandColors: z.array(z.string()).max(8).default([]),
  /** Font files that travel with the profile; `family` is the name text styles use. */
  fonts: z
    .array(z.object({ family: z.string().min(1).max(60), file: AssetPath }))
    .max(8)
    .default([]),
  logo: ProfileLogoSchema.nullable().default(null),
  intro: z.object({ file: AssetPath }).nullable().default(null),
  outro: z.object({ file: AssetPath }).nullable().default(null),
  music: ProfileMusicSchema.nullable().default(null),
  defaultTransition: z.object({ type: z.string(), duration: z.number().int().positive() }).nullable().default(null),
  /** Effects added to every video clip of a new short. */
  defaultEffects: z.array(EffectSchema).max(8).default([]),
  /** The profile's own text presets (listed first in the Text tab). */
  textPresets: z.array(PackTextPresetSchema).max(30).default([]),
  /** Caption look; applied once captions arrive. */
  captionStyle: z.object({ style: TextStyleSchema.nullable().default(null) }).prefault({}),
  /** Voice for voiceovers; applied once AI voices arrive. */
  voice: z.string().nullable().default(null),
  safeZoneId: z.string().nullable().default(null),
  exportPresetId: z.string().nullable().default(null),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type ProfileLogo = z.infer<typeof ProfileLogoSchema>;

export function newProfile(name: string, id: string): Profile {
  return ProfileSchema.parse({ schemaVersion: CURRENT_PROFILE_SCHEMA_VERSION, id, name });
}

// ---------------------------------------------------------------------------------------------
// Files: versions and migrations
// ---------------------------------------------------------------------------------------------

type RawProfile = Record<string, unknown>;
type ProfileMigration = (input: RawProfile) => RawProfile;

/** Key = version the migration upgrades FROM (none yet: version 1 is the first). */
const PROFILE_MIGRATIONS: Record<number, ProfileMigration> = {};

export class ProfileVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProfileVersionError';
  }
}

/** Reads a profile file of any known version. */
export function migrateProfile(raw: unknown, migrations: Record<number, ProfileMigration> = PROFILE_MIGRATIONS): Profile {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ProfileVersionError('Profile file is not a JSON object.');
  let current = raw as RawProfile;
  const found = current.schemaVersion;
  if (typeof found !== 'number' || !Number.isInteger(found) || found < 1)
    throw new ProfileVersionError('Profile file has no valid schemaVersion.');
  if (found > CURRENT_PROFILE_SCHEMA_VERSION) {
    throw new ProfileVersionError(`This profile was made by a newer version of the app (schema ${found}). Update the app to use it.`);
  }
  let version: number = found;
  while (version < CURRENT_PROFILE_SCHEMA_VERSION) {
    const step = migrations[version];
    if (!step) throw new ProfileVersionError(`No migration from profile schema ${version}.`);
    current = step(current);
    if (current.schemaVersion !== version + 1)
      throw new ProfileVersionError(`Migration from ${version} produced schema ${String(current.schemaVersion)}.`);
    version++;
  }
  return ProfileSchema.parse(current);
}

/** Files a profile uses (relative paths), for packing and for checking they exist. */
export function profileFiles(profile: Profile): string[] {
  const files = [profile.logo?.file, profile.intro?.file, profile.outro?.file, profile.music?.file, ...profile.fonts.map((f) => f.file)];
  return [...new Set(files.filter((f): f is string => !!f))];
}

export function canvasForProfile(profile: Profile, base?: Canvas): Canvas {
  const preset = CANVAS_PRESETS.find((p) => p.id === profile.aspect) ?? CANVAS_PRESETS[0]!;
  return { width: preset.width, height: preset.height, fps: base?.fps ?? { num: 30, den: 1 }, background: base?.background ?? '#000000' };
}

// ---------------------------------------------------------------------------------------------
// Applying a profile to a short
// ---------------------------------------------------------------------------------------------

/** The profile's files as assets of the project (logo, intro, outro, music); missing ones are skipped. */
export interface ProfileMedia {
  logo?: MediaAsset;
  intro?: MediaAsset;
  outro?: MediaAsset;
  music?: MediaAsset;
}

export const PROFILE_TAGS = { logo: 'profile-logo', intro: 'profile-intro', outro: 'profile-outro', music: 'profile-music' } as const;
const isProfileItem = (it: Item): boolean => !!it.slotId && it.slotId.startsWith('profile-');

/** Takes off what an earlier apply added (logo, music, intro, outro), closing the gap the intro left. */
export function removeProfileItems(short: Short): Short {
  let introLength = 0;
  for (const t of short.tracks)
    for (const it of t.items) if (it.slotId === PROFILE_TAGS.intro) introLength = Math.max(introLength, it.start + it.duration);
  const doomed = new Set<string>();
  for (const t of short.tracks) for (const it of t.items) if (isProfileItem(it)) doomed.add(it.id);
  if (!doomed.size) return short;
  const groups = new Set<string>();
  for (const t of short.tracks) for (const it of t.items) if (doomed.has(it.id) && it.linkGroupId) groups.add(it.linkGroupId);
  const tracks = short.tracks.map((t) => ({
    ...t,
    items: t.items
      .filter((it) => !doomed.has(it.id) && !(it.linkGroupId && groups.has(it.linkGroupId) && isProfileItem(it)))
      .map((it) => (introLength > 0 && it.start >= introLength ? { ...it, start: it.start - introLength } : it)),
    transitions: t.transitions.filter((tr) => !doomed.has(tr.fromId) && !doomed.has(tr.toId)),
  }));
  // Tracks the profile created and nothing else uses go too.
  return withTracks(
    short,
    tracks.filter((t) => !(t.name.startsWith('Profile ') && t.items.length === 0)),
  );
}

function trackIndexNamed(short: Short, name: string): number {
  return short.tracks.findIndex((t) => t.name === name);
}

/** Index of a track the profile owns, adding it (video ones above the rest, audio ones last) when it isn't there. */
function ensureTrack(short: Short, kind: Track['kind'], name: string): { short: Short; index: number } {
  const found = trackIndexNamed(short, name);
  if (found >= 0) return { short, index: found };
  const track = createTrack(kind, name);
  if (kind === 'video') {
    const last = short.tracks.reduce((acc, t, i) => (t.kind === 'video' ? i : acc), -1);
    const tracks = [...short.tracks];
    tracks.splice(last + 1, 0, track);
    return { short: withTracks(short, tracks), index: last + 1 };
  }
  return { short: withTracks(short, [...short.tracks, track]), index: short.tracks.length };
}

function put(short: Short, index: number, item: Item): Short {
  const tracks = [...short.tracks];
  const t = tracks[index]!;
  tracks[index] = { ...t, items: [...t.items, item].sort((a, b) => a.start - b.start) };
  return withTracks(short, tracks);
}

/**
 * Applies a profile to a short: the intro and outro around the content, the logo over it, the music
 * under it, the default transition between clips and the default effects on clips. Safe to run
 * again — earlier additions are taken off first. Settings that aren't about a short's content
 * (colours, fonts, text presets, safe zone, export preset) are used by the app, not stored in it.
 */
export function applyProfileToShort(short: Short, profile: Profile, media: ProfileMedia): Short {
  let out = removeProfileItems(short);

  // Default effects on the clips that are there now.
  if (profile.defaultEffects.length) {
    out = {
      ...out,
      tracks: out.tracks.map((t) => ({
        ...t,
        items: t.items.map((it) =>
          it.type === 'video' && !it.effects.length
            ? { ...it, effects: profile.defaultEffects.map((e) => newEffect(e.type, e.params)) }
            : it,
        ),
      })),
    };
  }

  // Intro: everything moves right, the intro takes the start of V1.
  const videoTracks = tracksOfKind(out, 'video');
  const audioTracks = tracksOfKind(out, 'audio');
  const v1 = videoTracks[0]?.index ?? -1;
  const a1 = audioTracks[0]?.index ?? -1;
  const place = (asset: MediaAsset, start: number, tag: string): void => {
    if (v1 < 0 || asset.durationMicros <= 0) return;
    const link = asset.hasAudio && a1 >= 0 ? createId('link') : undefined;
    const base = { start, duration: asset.durationMicros, mediaId: asset.id, sourceIn: 0, linkGroupId: link, slotId: tag, speed: 1 };
    out = put(out, v1, newVideoItem({ ...base, fit: 'fill' }));
    if (link) out = put(out, a1, newAudioItem(base));
  };
  if (media.intro && profile.intro) {
    out = rippleInsertSpace(out, 0, media.intro.durationMicros);
    place(media.intro, 0, PROFILE_TAGS.intro);
  }
  if (media.outro && profile.outro) place(media.outro, shortDuration(out), PROFILE_TAGS.outro);
  const total = shortDuration(out);

  // Default transition between the clips on V1.
  if (profile.defaultTransition && v1 >= 0 && transitionDef(profile.defaultTransition.type)) {
    const cuts: number[] = [];
    const items = out.tracks[v1]!.items.filter((it) => it.type === 'video');
    for (let i = 1; i < items.length; i++) if (items[i - 1]!.start + items[i - 1]!.duration === items[i]!.start) cuts.push(items[i]!.start);
    for (const cut of cuts) {
      out = addDefaultTransitions(out, cut, [v1], 1000, profile.defaultTransition.duration).short;
    }
  }

  // Logo on a track of its own, over everything.
  if (media.logo && profile.logo && total > 0) {
    const r = ensureTrack(out, 'video', 'Profile logo');
    out = r.short;
    const { width: cw, height: ch } = out.canvas;
    const k = cw / 1080;
    const base = fitSize({ width: cw, height: ch }, { width: media.logo.width || 1, height: media.logo.height || 1 }, 'fit');
    const scale = (profile.logo.size * cw) / base.width;
    const w = base.width * scale;
    const h = base.height * scale;
    const m = profile.logo.margin * k;
    const x = profile.logo.position.endsWith('left') ? m + w / 2 : cw - m - w / 2;
    const y = profile.logo.position.startsWith('top') ? m + h / 2 : ch - m - h / 2;
    out = put(
      out,
      r.index,
      newVideoItem({
        start: 0,
        duration: total,
        mediaId: media.logo.id,
        sourceIn: 0,
        fit: 'fit',
        slotId: PROFILE_TAGS.logo,
        transform: { x: x / cw, y: y / ch, scale, rotation: 0, opacity: profile.logo.opacity, flipH: false, flipV: false },
      }),
    );
  }

  // Music on a track of its own, as long as the short (repeating when the file is shorter).
  if (media.music && profile.music && total > 0 && media.music.durationMicros > 0) {
    const r = ensureTrack(out, 'audio', 'Profile music');
    out = r.short;
    for (let at = 0; at < total; at += media.music.durationMicros) {
      const length = Math.min(media.music.durationMicros, total - at);
      out = put(
        out,
        r.index,
        newAudioItem({
          start: at,
          duration: length,
          mediaId: media.music.id,
          sourceIn: 0,
          slotId: PROFILE_TAGS.music,
          volumeDb: profile.music.volumeDb,
          fadeIn: at === 0 ? Math.min(500_000, length) : 0,
          fadeOut: at + length >= total ? Math.min(1_500_000, length) : 0,
          duck: { enabled: profile.music.duck, amountDb: -12, thresholdDb: -30, attack: 150_000, release: 500_000 },
        }),
      );
    }
  }
  return { ...out, profileRef: profile.id };
}
