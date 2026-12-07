import { z } from 'zod';
import { createTrack, newAudioItem } from './project';
import type { MediaAsset, MusicCredit, Short, Track } from './schema/project';
import { itemEnd, sortItems, tracksOfKind, withTracks } from './timeline';
import type { Micros } from './time';

/**
 * Music and sound effects (SPEC §6.13): what the browser needs that doesn't depend on the network:
 * licences and which ones are safe, the credit line for a track, the credits of a short, search
 * collections (moods and sound-effect sets), and placing a track on the timeline.
 */

export type MusicKind = 'music' | 'sfx';

/** Which licences the browser shows. `safe` is the default: commercial use and changes allowed. */
export type LicenceFilter = 'safe' | 'commercial' | 'any';

export interface LicenceInfo {
  code: string;
  /** "CC BY 4.0". */
  label: string;
  /** A video that earns money may use it. */
  commercial: boolean;
  /** The track may be cut, faded and mixed (changed). */
  modifiable: boolean;
  /** The credit must be shown. */
  attribution: boolean;
  /** The artist has granted some reuse (a Creative Commons licence or the public domain). False for "all rights reserved" and no licence at all: listen only. */
  reusable: boolean;
}

const LICENCES: Record<
  string,
  { name: string; commercial: boolean; modifiable: boolean; attribution: boolean; versioned: boolean; reusable?: false }
> = {
  cc0: { name: 'CC0', commercial: true, modifiable: true, attribution: false, versioned: true },
  pdm: { name: 'Public Domain', commercial: true, modifiable: true, attribution: false, versioned: false },
  by: { name: 'CC BY', commercial: true, modifiable: true, attribution: true, versioned: true },
  'by-sa': { name: 'CC BY-SA', commercial: true, modifiable: true, attribution: true, versioned: true },
  'by-nd': { name: 'CC BY-ND', commercial: true, modifiable: false, attribution: true, versioned: true },
  'by-nc': { name: 'CC BY-NC', commercial: false, modifiable: true, attribution: true, versioned: true },
  'by-nc-sa': { name: 'CC BY-NC-SA', commercial: false, modifiable: true, attribution: true, versioned: true },
  'by-nc-nd': { name: 'CC BY-NC-ND', commercial: false, modifiable: false, attribution: true, versioned: true },
  // Not licences that let anyone reuse a track: a streaming service shows these tracks for listening.
  arr: { name: 'All rights reserved', commercial: false, modifiable: false, attribution: true, versioned: false, reusable: false },
  unknown: { name: 'No licence stated', commercial: false, modifiable: false, attribution: true, versioned: false, reusable: false },
};

/** Facts about a licence code. Unknown codes are treated as the most restrictive, so they never look safe. */
export function licenceInfo(code: string, version?: string): LicenceInfo {
  const key = code.toLowerCase();
  const l = LICENCES[key];
  if (!l) return { code: key, label: code.toUpperCase(), commercial: false, modifiable: false, attribution: true, reusable: false };
  return {
    code: key,
    label: l.versioned && version ? `${l.name} ${version}` : l.name,
    commercial: l.commercial,
    modifiable: l.modifiable,
    attribution: l.attribution,
    reusable: l.reusable ?? true,
  };
}

/** Whether a licence passes the filter. */
export function licenceAllowed(code: string, filter: LicenceFilter): boolean {
  const l = licenceInfo(code);
  if (filter === 'any') return true;
  if (filter === 'commercial') return l.commercial;
  return l.commercial && l.modifiable;
}

export const LICENCE_FILTERS: ReadonlyArray<{ id: LicenceFilter; label: string; hint: string }> = [
  { id: 'safe', label: 'Safe to monetize', hint: 'Commercial use and changes allowed (CC0, public domain, CC BY, CC BY-SA)' },
  { id: 'commercial', label: 'Commercial use', hint: 'Also allows CC BY-ND, which forbids cutting or mixing the track' },
  { id: 'any', label: 'Any licence', hint: 'Includes non-commercial licences: not for videos that earn money' },
];

// ---------------------------------------------------------------------------------------------
// Credits
// ---------------------------------------------------------------------------------------------

/** "Music: "Title" by Artist (CC BY 4.0) https://…", the line for a video description. */
export function creditLine(credit: MusicCredit): string {
  const l = licenceInfo(credit.licence, credit.licenceVersion);
  const what = credit.kind === 'sfx' ? 'Sound effect' : 'Music';
  const by = credit.creator ? ` by ${credit.creator}` : '';
  // Licences that need attribution also want a link to the work.
  const link = l.attribution && credit.landingUrl ? ` ${credit.landingUrl}` : '';
  return `${what}: "${credit.title}"${by} (${l.label})${link}`;
}

/** The credits of several tracks, one per line, each track once, in the order given. */
export function creditsText(credits: readonly MusicCredit[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const c of credits) {
    if (seen.has(c.trackId)) continue;
    seen.add(c.trackId);
    lines.push(creditLine(c));
  }
  return lines.join('\n');
}

/** The credits for what a short uses: the browser tracks on its audio tracks, by their start on the timeline. */
export function shortCredits(short: Short, media: readonly MediaAsset[]): MusicCredit[] {
  const byId = new Map(media.map((m) => [m.id, m]));
  const used: Array<{ start: Micros; credit: MusicCredit }> = [];
  for (const track of short.tracks)
    for (const item of track.items) {
      if (item.type !== 'audio') continue;
      const credit = byId.get(item.mediaId)?.credit;
      if (credit) used.push({ start: item.start, credit });
    }
  return used.sort((a, b) => a.start - b.start).map((u) => u.credit);
}

/** A credit that can't be used in a monetized video as it stands (non-commercial, or a no-changes licence on a track that was cut). */
export function creditProblem(credit: MusicCredit): string | null {
  const l = licenceInfo(credit.licence, credit.licenceVersion);
  if (!l.commercial) return `${credit.title}: ${l.label} doesn't allow commercial use.`;
  if (!l.modifiable) return `${credit.title}: ${l.label} doesn't allow changes, so don't cut, fade or mix it.`;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Duration filter (the source's own filter is unreliable, so the app applies it)
// ---------------------------------------------------------------------------------------------

export type DurationFilter = 'any' | 'short' | 'medium' | 'long';

export const DURATION_FILTERS: ReadonlyArray<{ id: DurationFilter; label: string; min: number; max: number }> = [
  { id: 'any', label: 'Any length', min: 0, max: Infinity },
  { id: 'short', label: 'Under 30 s', min: 0, max: 30_000 },
  { id: 'medium', label: '30 s to 2 min', min: 30_000, max: 120_000 },
  { id: 'long', label: 'Over 2 min', min: 120_000, max: Infinity },
];

export function durationMatches(durationMs: number, filter: DurationFilter): boolean {
  const f = DURATION_FILTERS.find((d) => d.id === filter) ?? DURATION_FILTERS[0]!;
  return durationMs >= f.min && durationMs < f.max;
}

// ---------------------------------------------------------------------------------------------
// Collections: saved searches (moods and sound-effect sets). Content packs add to these.
// ---------------------------------------------------------------------------------------------

export const MusicCollectionSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(40),
  kind: z.enum(['music', 'sfx']),
  /** What is searched for. */
  query: z.string().min(1).max(80),
});
export type MusicCollection = z.infer<typeof MusicCollectionSchema>;

export const BUILTIN_MUSIC_COLLECTIONS: readonly MusicCollection[] = [
  { id: 'upbeat', name: 'Upbeat', kind: 'music', query: 'upbeat' },
  { id: 'chill', name: 'Chill', kind: 'music', query: 'chill' },
  { id: 'lofi', name: 'Lo-fi', kind: 'music', query: 'lofi' },
  { id: 'cinematic', name: 'Cinematic', kind: 'music', query: 'cinematic' },
  { id: 'dramatic', name: 'Dramatic', kind: 'music', query: 'dramatic' },
  { id: 'funny', name: 'Funny', kind: 'music', query: 'funny' },
  { id: 'energetic', name: 'Energetic', kind: 'music', query: 'energetic' },
  { id: 'sad', name: 'Sad', kind: 'music', query: 'sad piano' },
  { id: 'sfx-whoosh', name: 'Whoosh', kind: 'sfx', query: 'whoosh' },
  { id: 'sfx-pop', name: 'Pop', kind: 'sfx', query: 'pop' },
  { id: 'sfx-ding', name: 'Ding', kind: 'sfx', query: 'ding' },
  { id: 'sfx-riser', name: 'Riser', kind: 'sfx', query: 'riser' },
  { id: 'sfx-boom', name: 'Boom', kind: 'sfx', query: 'boom impact' },
  { id: 'sfx-click', name: 'Click', kind: 'sfx', query: 'click' },
  { id: 'sfx-laugh', name: 'Laugh track', kind: 'sfx', query: 'laugh' },
  { id: 'sfx-camera', name: 'Camera shutter', kind: 'sfx', query: 'camera shutter' },
];

// ---------------------------------------------------------------------------------------------
// Placing a track on the timeline
// ---------------------------------------------------------------------------------------------

/** The first audio lane (from the last) with nothing in [start, end) that isn't locked, or null. */
function freeAudioLane(short: Short, start: Micros, end: Micros): number | null {
  const lanes = tracksOfKind(short, 'audio');
  for (let i = lanes.length - 1; i >= 0; i--) {
    const { track, index } = lanes[i]!;
    if (!track.locked && track.items.every((it) => itemEnd(it) <= start || it.start >= end)) return index;
  }
  return null;
}

export interface PlaceTrackOptions {
  media: MediaAsset;
  at: Micros;
  kind: MusicKind;
  /** A track that would run past the end of the short is cut there (with a fade), so it never makes the short longer. */
  shortEnd: Micros;
}

/** Defaults for a track dropped on the timeline: music sits under the voice, effects at full level. */
export const MUSIC_DEFAULT_VOLUME_DB = -14;
export const MUSIC_FADE_OUT = 1_000_000;

/**
 * Puts a music or sound-effect track on the timeline at `at`, on an audio lane that is free there (a new
 * lane when none is). Music is quieter than speech by default; an effect plays whole at full level. Either is cut where the short ends.
 */
export function placeAudioTrack(short: Short, opts: PlaceTrackOptions): { short: Short; id: string | null } {
  const total = opts.media.durationMicros;
  if (total <= 0) return { short, id: null };
  const room = opts.shortEnd > opts.at ? opts.shortEnd - opts.at : total;
  const duration = Math.max(1, Math.min(total, room));
  const end = opts.at + duration;

  let next = short;
  let lane = freeAudioLane(next, opts.at, end);
  if (lane === null) {
    const audio = tracksOfKind(next, 'audio');
    const tracks: Track[] = [...next.tracks, createTrack('audio', `A${audio.length + 1}`)];
    next = withTracks(next, tracks);
    lane = tracks.length - 1;
  }
  const item = newAudioItem({
    start: opts.at,
    duration,
    mediaId: opts.media.id,
    sourceIn: 0,
    speed: 1,
    ...(opts.kind === 'music' ? { volumeDb: MUSIC_DEFAULT_VOLUME_DB } : {}),
    ...(opts.kind === 'music' || duration < total ? { fadeOut: Math.min(MUSIC_FADE_OUT, Math.floor(duration / 2)) } : {}),
  });
  const tracks = next.tracks.map((t, i) => (i === lane ? { ...t, items: sortItems([...t.items, item]) } : t));
  return { short: withTracks(next, tracks), id: item.id };
}

// ---------------------------------------------------------------------------------------------
// Trending songs (Audius): what the chart can be narrowed to
// ---------------------------------------------------------------------------------------------

/** The chart for the last week or month, or the newest releases. */
export const TRENDING_SORTS: ReadonlyArray<{ id: 'week' | 'month' | 'newest'; label: string }> = [
  { id: 'week', label: 'Trending this week' },
  { id: 'month', label: 'Trending this month' },
  { id: 'newest', label: 'Newest' },
];

/** Genres the source accepts, as it spells them. */
export const TRENDING_GENRES: readonly string[] = [
  'Electronic',
  'Hip-Hop/Rap',
  'Pop',
  'Lo-Fi',
  'Ambient',
  'House',
  'Rock',
  'Jazz',
  'R&B/Soul',
  'Funk',
  'Folk',
  'Hyperpop',
  'Metal',
  'Soundtrack',
  'Classical',
];
