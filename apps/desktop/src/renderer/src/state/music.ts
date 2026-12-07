import {
  creditProblem,
  creditsText,
  placeAudioTrack,
  shortCredits,
  shortDuration,
  type DurationFilter,
  type LicenceFilter,
  type MediaAsset,
  type MusicCredit,
  type MusicKind,
} from '@clipper/core';
import { create } from 'zustand';
import type { MusicSearchRequest, MusicService, MusicTrack, TrendingSort } from '../../../shared/ipc';
import { activeShort, commitProject, errorText, importPaths, notify, replaceShort, useEditor } from './editor';
import { pause, shortTime, usePlayback } from './playback';

/**
 * The music and sound-effect browser (SPEC §6.13): what is searched, what was found, the track being
 * previewed, and adding a track to the project with its credit. The source is reached through main.
 */

type Status = 'idle' | 'loading' | 'ready' | 'error';

interface MusicState {
  /** "free": the licensed library; "trending": what is new and popular, mostly for listening. */
  service: MusicService;
  /** Trending only. */
  sort: TrendingSort;
  genre: string | null;
  kind: MusicKind;
  /** What is typed in the search box. */
  query: string;
  collectionId: string | null;
  licence: LicenceFilter;
  duration: DurationFilter;
  results: MusicTrack[];
  /** The kind the results were found for (the box may have changed since). */
  resultsKind: MusicKind;
  /** The request that produced the results, as text. */
  resultsKey: string | null;
  total: number;
  page: number;
  pageCount: number;
  status: Status;
  error: string | null;
  /** Loading the next page of the same search. */
  more: boolean;
  previewId: string | null;
  previewState: 'idle' | 'loading' | 'playing';
  /** Where the preview is, 0 to 1. */
  progress: number;
  waves: Record<string, number[]>;
  /** Tracks being added to the project. */
  adding: string[];
}

const initial: MusicState = {
  service: 'free',
  sort: 'week',
  genre: null,
  kind: 'music',
  query: '',
  collectionId: null,
  licence: 'safe',
  duration: 'any',
  results: [],
  resultsKind: 'music',
  resultsKey: null,
  total: 0,
  page: 1,
  pageCount: 0,
  status: 'idle',
  error: null,
  more: false,
  previewId: null,
  previewState: 'idle',
  progress: 0,
  waves: {},
  adding: [],
};

export const useMusic = create<MusicState>(() => initial);
const set = useMusic.setState;
const get = useMusic.getState;

let searchSeq = 0;

const requestOf = (page: number): MusicSearchRequest => {
  const s = get();
  return {
    service: s.service,
    query: s.query.trim(),
    ...(s.service === 'trending' ? { sort: s.sort, ...(s.genre ? { genre: s.genre } : {}) } : {}),
    kind: s.service === 'trending' ? 'music' : s.kind,
    licence: s.licence,
    duration: s.duration,
    page,
  };
};

/** The free library needs a word; the chart can be shown without one. */
const canSearch = (): boolean => get().service === 'trending' || get().query.trim().length > 0;

const keyOf = (r: MusicSearchRequest): string => JSON.stringify(r);

/** Switches between the licensed library and the trending chart. Each starts with the licence filter that suits it. */
export function setService(service: MusicService): void {
  if (get().service === service) return;
  stopPreview();
  searchSeq++;
  set({
    service,
    kind: 'music',
    query: '',
    collectionId: null,
    licence: service === 'trending' ? 'any' : 'safe',
    results: [],
    resultsKey: null,
    total: 0,
    page: 1,
    pageCount: 0,
    status: 'idle',
    error: null,
    more: false,
  });
  if (service === 'trending') void searchMusic();
}

export function setSort(sort: TrendingSort): void {
  set({ sort });
  void searchMusic();
}

export function setGenre(genre: string | null): void {
  set({ genre: get().genre === genre ? null : genre });
  void searchMusic();
}

export function setKind(kind: MusicKind): void {
  if (get().kind === kind) return;
  set({ kind, collectionId: null });
  if (canSearch()) void searchMusic();
}

export function setQuery(query: string): void {
  set({ query, collectionId: null });
}

export function setLicence(licence: LicenceFilter): void {
  set({ licence });
  if (canSearch()) void searchMusic();
}

export function setDuration(duration: DurationFilter): void {
  set({ duration });
  if (canSearch()) void searchMusic();
}

/** A mood or sound-effect set: its saved search. */
export function pickCollection(collection: { id: string; kind: MusicKind; query: string }): void {
  set({ kind: collection.kind, query: collection.query, collectionId: collection.id });
  void searchMusic();
}

/** Runs the search in the box. The same search already shown or under way is not run twice. */
export async function searchMusic(options: { force?: boolean } = {}): Promise<void> {
  if (!canSearch()) return;
  const request = requestOf(1);
  const key = keyOf(request);
  const s = get();
  if (!options.force && s.resultsKey === key && (s.status === 'ready' || s.status === 'loading')) return;
  const mine = ++searchSeq;
  set({ status: 'loading', error: null, resultsKey: key, more: false });
  try {
    const r = await window.clipper.music.search(request);
    if (mine !== searchSeq) return;
    set({
      results: r.tracks,
      resultsKind: request.kind,
      total: r.total,
      page: r.page,
      pageCount: r.pageCount,
      status: 'ready',
    });
  } catch (err) {
    if (mine !== searchSeq) return;
    set({ status: 'error', error: errorText(err), results: [], total: 0, pageCount: 0, resultsKey: null });
  }
}

/** The next page of what is shown. */
export async function loadMoreMusic(): Promise<void> {
  const s = get();
  if (s.more || s.status !== 'ready' || s.page >= s.pageCount) return;
  const request = requestOf(s.page + 1);
  const mine = searchSeq;
  set({ more: true });
  try {
    const r = await window.clipper.music.search(request);
    if (mine !== searchSeq) return;
    const have = new Set(get().results.map((t) => t.id));
    set((cur) => ({
      results: [...cur.results, ...r.tracks.filter((t) => !have.has(t.id))],
      page: r.page,
      pageCount: r.pageCount,
      more: false,
    }));
  } catch (err) {
    if (mine !== searchSeq) return;
    set({ more: false });
    notify(errorText(err), 'error');
  }
}

// ---------------------------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------------------------

let player: HTMLAudioElement | null = null;

function audio(): HTMLAudioElement {
  if (player) return player;
  const a = new Audio();
  a.preload = 'auto';
  a.volume = 0.85;
  a.addEventListener('timeupdate', () => {
    if (a.duration > 0) set({ progress: Math.min(1, a.currentTime / a.duration) });
  });
  a.addEventListener('ended', () => set({ previewId: null, previewState: 'idle', progress: 0 }));
  a.addEventListener('error', () => {
    if (get().previewState !== 'idle') {
      set({ previewId: null, previewState: 'idle', progress: 0 });
      notify("The track couldn't be played.", 'error');
    }
  });
  player = a;
  return a;
}

export function stopPreview(): void {
  if (player) player.pause();
  if (get().previewState !== 'idle') set({ previewId: null, previewState: 'idle', progress: 0 });
}

/** Plays a track (downloading it the first time); a second click pauses. */
export async function togglePreview(track: MusicTrack): Promise<void> {
  const s = get();
  if (s.previewId === track.id) return stopPreview();
  stopPreview();
  set({ previewId: track.id, previewState: 'loading', progress: 0 });
  // The outline comes from the source while the file downloads.
  if (track.source !== 'audius' && !s.waves[track.id]) {
    void window.clipper.music
      .waveform(track.id)
      .then((bars) => set((cur) => ({ waves: { ...cur.waves, [track.id]: bars } })))
      .catch(() => undefined);
  }
  try {
    const file = await window.clipper.music.fetch(track.id);
    if (get().previewId !== track.id) return;
    pause();
    const a = audio();
    a.src = file.url;
    await a.play();
    if (get().previewId === track.id) set({ previewState: 'playing' });
  } catch (err) {
    if (get().previewId === track.id) set({ previewId: null, previewState: 'idle' });
    notify(errorText(err), 'error');
  }
}

/** Seeks the track being previewed (a click on its outline). */
export function seekPreview(fraction: number): void {
  if (!player || get().previewState !== 'playing' || !(player.duration > 0)) return;
  player.currentTime = Math.max(0, Math.min(1, fraction)) * player.duration;
}

// The timeline and the preview don't play at once.
usePlayback.subscribe((s, prev) => {
  if (s.playing && !prev.playing) stopPreview();
});

// ---------------------------------------------------------------------------------------------
// Adding to the project
// ---------------------------------------------------------------------------------------------

export function creditOf(track: MusicTrack, kind: MusicKind): MusicCredit {
  return {
    trackId: track.id,
    kind,
    title: track.title,
    creator: track.creator,
    creatorUrl: track.creatorUrl,
    licence: track.licence,
    licenceVersion: track.licenceVersion,
    licenceUrl: track.licenceUrl,
    landingUrl: track.landingUrl,
    source: track.source,
  };
}

/**
 * Adds a track to the project: downloaded, imported with its credit, and (with `to: 'timeline'`) placed on the
 * active short at the playhead. Music goes under the voice and ends with the short; an effect plays whole.
 */
export async function addTrack(track: MusicTrack, to: 'timeline' | 'media'): Promise<void> {
  if (!useEditor.getState().doc) return notify('Open or create a project first.', 'error');
  if (get().adding.includes(track.id)) return;
  if (!track.canUse)
    return notify(
      "The artist hasn't released this song under a licence that allows reuse, so it can be played here but not added to a short.",
      'error',
    );
  const kind = get().resultsKind;
  const credit = creditOf(track, kind);
  const wantTimeline = to === 'timeline';
  const short = activeShort();
  if (wantTimeline && !short) return notify('Make a short first, then add the track to it.', 'error');
  set((s) => ({ adding: [...s.adding, track.id] }));
  try {
    const file = await window.clipper.music.fetch(track.id);
    if (!file.usable) throw new Error('This song is for listening only.');
    const [asset] = await importPaths([file.path]);
    if (!asset) throw new Error("The track couldn't be added to the project.");
    // The title, not the file's id, is what the media list and the timeline clip show.
    const withCredit: MediaAsset = { ...asset, name: track.title, credit };
    const placed: { id: string | null } = { id: null };
    commitProject(wantTimeline ? 'Add music' : 'Add to media', (p) => {
      const media = p.media.map((m) => (m.id === asset.id ? withCredit : m));
      const target = wantTimeline ? p.shorts.find((s) => s.id === short?.id) : undefined;
      if (!target) return { ...p, media };
      const at = shortTime(target.id);
      const r = placeAudioTrack(target, { media: withCredit, at, kind, shortEnd: shortDuration(target) });
      placed.id = r.id;
      return replaceShort({ ...p, media }, r.short);
    });
    // The timeline scrolls to the new clip (its lane can be below the visible part); the side panel stays on Music.
    if (placed.id) useEditor.setState({ revealItemId: placed.id });
    const problem = creditProblem(credit);
    if (wantTimeline && placed.id)
      notify(problem ?? `Added "${track.title}" to the timeline. The credit is in the Music tab.`, problem ? 'error' : 'info');
    else if (wantTimeline) notify(`"${track.title}" has no sound to add.`, 'error');
    else notify(`Added "${track.title}" to Media.`);
  } catch (err) {
    notify(errorText(err), 'error');
  } finally {
    set((s) => ({ adding: s.adding.filter((id) => id !== track.id) }));
  }
}

// ---------------------------------------------------------------------------------------------
// Credits
// ---------------------------------------------------------------------------------------------

/** The credits of the active short as text for a video description (empty when it uses none). */
export function currentCreditsText(): string {
  const doc = useEditor.getState().doc;
  const short = activeShort();
  if (!doc || !short) return '';
  return creditsText(shortCredits(short, doc.project.media));
}

export async function copyCredits(): Promise<void> {
  const text = currentCreditsText();
  if (!text) return notify('This short uses no tracks from the music library.');
  try {
    await navigator.clipboard.writeText(text);
    notify('Credits copied. Paste them into your video description.');
  } catch {
    notify("Couldn't copy to the clipboard.", 'error');
  }
}
