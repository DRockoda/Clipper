import {
  DURATION_FILTERS,
  formatClock,
  LICENCE_FILTERS,
  licenceInfo,
  shortCredits,
  TRENDING_GENRES,
  TRENDING_SORTS,
  type DurationFilter,
  type LicenceFilter,
} from '@clipper/core';
import { Button, cn, EmptyState } from '@clipper/ui';
import { AlertTriangle, Copy, Info, ListPlus, Loader2, Music2, Pause, Play, Plus, Search, Volume2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { MusicTrack, TrendingSort } from '../../../shared/ipc';
import { useContent } from '../state/content';
import { useEditor } from '../state/editor';
import {
  addTrack,
  copyCredits,
  loadMoreMusic,
  pickCollection,
  searchMusic,
  seekPreview,
  setDuration,
  setGenre,
  setKind,
  setLicence,
  setQuery,
  setService,
  setSort,
  stopPreview,
  togglePreview,
  useMusic,
} from '../state/music';

const SELECT =
  'h-7 min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-1.5 text-[11px] text-text outline-none focus:border-accent';

/**
 * The music and sound-effect browser. "Free to use" searches Openverse: every track has a licence, and the
 * credit is added for you. "Trending" lists new and popular songs from Audius to listen to; only the ones whose
 * artist chose a Creative Commons licence can be added to a short. Collections are saved searches (moods,
 * effect sets) from the content packs.
 */
export function MusicPanel() {
  const service = useMusic((s) => s.service);
  const sort = useMusic((s) => s.sort);
  const genre = useMusic((s) => s.genre);
  const kind = useMusic((s) => s.kind);
  const query = useMusic((s) => s.query);
  const licence = useMusic((s) => s.licence);
  const duration = useMusic((s) => s.duration);
  const collectionId = useMusic((s) => s.collectionId);
  const status = useMusic((s) => s.status);
  const error = useMusic((s) => s.error);
  const results = useMusic((s) => s.results);
  const total = useMusic((s) => s.total);
  const page = useMusic((s) => s.page);
  const pageCount = useMusic((s) => s.pageCount);
  const more = useMusic((s) => s.more);
  const collections = useContent((s) => s.library.musicCollections);
  const shown = useMemo(() => collections.filter((c) => c.kind === kind), [collections, kind]);
  const typed = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Leaving the tab stops the preview.
  useEffect(
    () => () => {
      stopPreview();
      if (typed.current) clearTimeout(typed.current);
    },
    [],
  );

  const onType = (value: string): void => {
    setQuery(value);
    if (typed.current) clearTimeout(typed.current);
    typed.current = setTimeout(() => void searchMusic(), 500);
  };

  const trending = service === 'trending';
  const nonCommercial = !trending && licence === 'any' && results.some((t) => !licenceInfo(t.licence).commercial);
  const blocked = trending && results.some((t) => !t.canUse);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border p-2">
        <div role="group" aria-label="Where to look" className="flex rounded-md border border-border bg-surface-2 p-0.5">
          {(['free', 'trending'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={service === v}
              onClick={() => setService(v)}
              className={cn(
                'h-6 flex-1 rounded text-[11px] font-semibold',
                service === v ? 'bg-surface-3 text-text' : 'text-subtle hover:text-text',
              )}
            >
              {v === 'free' ? 'Free to use' : 'Trending songs'}
            </button>
          ))}
        </div>
        {!trending && (
          <div role="group" aria-label="What to search for" className="flex rounded-md border border-border bg-surface-2 p-0.5">
            {(['music', 'sfx'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  'h-6 flex-1 rounded text-[11px] font-semibold',
                  kind === k ? 'bg-surface-3 text-text' : 'text-subtle hover:text-text',
                )}
              >
                {k === 'music' ? 'Music' : 'Sound effects'}
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.current) clearTimeout(typed.current);
            void searchMusic();
          }}
        >
          <label className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 text-xs focus-within:border-accent">
            <Search size={12} className="text-subtle" />
            <input
              aria-label={kind === 'music' ? 'Search music' : 'Search sound effects'}
              placeholder={
                trending
                  ? 'Search songs, or leave empty for the chart'
                  : kind === 'music'
                    ? 'Search music, e.g. upbeat piano'
                    : 'Search sound effects, e.g. whoosh'
              }
              className="min-w-0 flex-1 bg-transparent outline-none"
              value={query}
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
        </form>
        {trending && (
          <select
            aria-label="Chart"
            className={cn(SELECT, 'w-full flex-none')}
            value={sort}
            onChange={(e) => setSort(e.target.value as TrendingSort)}
          >
            {TRENDING_SORTS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        <div className="flex gap-1.5">
          <select
            aria-label="Licence"
            title={trending ? 'Most trending songs are for listening only' : LICENCE_FILTERS.find((l) => l.id === licence)?.hint}
            className={SELECT}
            value={licence}
            onChange={(e) => setLicence(e.target.value as LicenceFilter)}
          >
            {trending
              ? [
                  { id: 'any', label: 'All songs' },
                  { id: 'safe', label: 'Safe to monetize only' },
                ].map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))
              : LICENCE_FILTERS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
          </select>
          <select aria-label="Length" className={SELECT} value={duration} onChange={(e) => setDuration(e.target.value as DurationFilter)}>
            {DURATION_FILTERS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        {trending && (
          <div className="flex flex-wrap gap-1" aria-label="Genres">
            {TRENDING_GENRES.map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={genre === g}
                onClick={() => setGenre(g)}
                className={cn(
                  'h-6 rounded-full border px-2 text-[11px]',
                  genre === g ? 'border-accent bg-accent/15 text-text' : 'border-border text-subtle hover:text-text',
                )}
              >
                {g}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-1" aria-label={kind === 'music' ? 'Moods' : 'Sound effect sets'}>
          {(trending ? [] : shown).map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={collectionId === c.id}
              onClick={() => pickCollection(c)}
              className={cn(
                'h-6 rounded-full border px-2 text-[11px]',
                collectionId === c.id ? 'border-accent bg-accent/15 text-text' : 'border-border text-subtle hover:text-text',
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2" data-testid="music-results">
        {nonCommercial && (
          <p className="mb-2 flex gap-1.5 rounded-md border border-warning/40 bg-warning/10 p-1.5 text-[11px] leading-snug text-text">
            <AlertTriangle size={12} className="mt-0.5 shrink-0 text-warning" />
            Tracks marked NC are for non-commercial use only. Don't use them in videos that earn money.
          </p>
        )}
        {blocked && (
          <p className="mb-2 flex gap-1.5 rounded-md border border-border bg-surface-2 p-1.5 text-[11px] leading-snug text-subtle">
            <Info size={12} className="mt-0.5 shrink-0" />
            Most of these are for listening. Songs marked "Preview only" can't be added to a short; the artist hasn't allowed reuse.
          </p>
        )}
        {status === 'loading' && results.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-subtle" role="status">
            <Loader2 size={14} className="animate-spin" />
            Searching…
          </div>
        ) : status === 'error' ? (
          <EmptyState icon={<AlertTriangle size={20} />} title="Couldn't search">
            <span role="alert">{error}</span>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => void searchMusic({ force: true })}>
              Try again
            </Button>
          </EmptyState>
        ) : status === 'idle' ? (
          <EmptyState icon={<Music2 size={20} />} title={kind === 'music' ? 'Find music' : 'Find sound effects'}>
            Search, or pick a {kind === 'music' ? 'mood' : 'set'} above. Everything here is free to use; the credit is added for you.
          </EmptyState>
        ) : results.length === 0 ? (
          <EmptyState icon={<Music2 size={20} />} title="Nothing found">
            Try another word, a longer length, another genre or a wider licence.
          </EmptyState>
        ) : (
          <>
            <ul className={cn('space-y-1.5', status === 'loading' && 'opacity-60')} aria-label="Results">
              {results.map((t) => (
                <TrackRow key={t.id} track={t} />
              ))}
            </ul>
            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-subtle">
              <span>{trending ? '' : `${total.toLocaleString()} found`}</span>
              {page < pageCount && (
                <Button variant="secondary" size="sm" disabled={more} onClick={() => void loadMoreMusic()}>
                  {more && <Loader2 size={12} className="animate-spin" />}
                  Show more
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      <CreditsFooter />
    </div>
  );
}

function TrackRow({ track }: { track: MusicTrack }) {
  const resultsKind = useMusic((s) => s.resultsKind);
  const playing = useMusic((s) => s.previewId === track.id);
  const state = useMusic((s) => (s.previewId === track.id ? s.previewState : 'idle'));
  const progress = useMusic((s) => (s.previewId === track.id ? s.progress : 0));
  const wave = useMusic((s) => s.waves[track.id]);
  const adding = useMusic((s) => s.adding.includes(track.id));
  const hasProject = useEditor((s) => !!s.doc);
  const hasShort = useEditor((s) => !!s.activeShortId);
  const l = licenceInfo(track.licence, track.licenceVersion);
  const seconds = Math.round(track.durationMs / 1000);

  return (
    <li className="rounded-lg border border-border bg-surface-2 p-1.5 hover:border-border-strong" data-track={track.id}>
      <div className="flex items-start gap-1.5">
        <button
          type="button"
          aria-label={playing ? `Stop ${track.title}` : `Play ${track.title}`}
          onClick={() => void togglePreview(track)}
          className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg hover:bg-accent-hover"
        >
          {state === 'loading' ? (
            <Loader2 size={13} className="animate-spin" />
          ) : state === 'playing' ? (
            <Pause size={13} />
          ) : (
            <Play size={13} className="translate-x-px" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-text" title={track.title}>
            {track.title}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-subtle">
            <span className="min-w-0 truncate">{track.creator ?? 'Unknown artist'}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0 tabular-nums">{formatClock(seconds)}</span>
            {track.source === 'audius' && track.genres[0] && (
              <>
                <span aria-hidden>·</span>
                <span className="min-w-0 truncate">{track.genres[0]}</span>
              </>
            )}
          </div>
        </div>
        <span
          className={cn(
            'mt-0.5 shrink-0 rounded px-1 py-0.5 text-[10px] font-semibold',
            !track.canUse
              ? 'bg-surface-3 text-subtle'
              : l.commercial && l.modifiable
                ? 'bg-success/15 text-success'
                : 'bg-warning/15 text-warning',
          )}
          title={
            !track.canUse
              ? `${l.label}: the artist hasn't allowed reuse, so this song is for listening only.`
              : l.commercial
                ? l.modifiable
                  ? 'Free to use in videos that earn money. Credit it.'
                  : "Commercial use, but changes aren't allowed: don't cut, fade or mix it."
                : 'Non-commercial use only.'
          }
        >
          {track.canUse ? l.label : 'Preview only'}
        </span>
      </div>
      {(wave || state !== 'idle') && <Waveform bars={wave} progress={progress} active={state === 'playing'} />}
      <div className="mt-1 flex gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          className="flex-1"
          disabled={!hasProject || !hasShort || adding || !track.canUse}
          title={
            !track.canUse ? 'This song is for listening only' : hasShort ? 'Adds it to the short at the playhead' : 'Make a short first'
          }
          onClick={() => void addTrack(track, 'timeline')}
        >
          {adding ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
          {resultsKind === 'sfx' ? 'Add effect' : 'Add to timeline'}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!hasProject || adding || !track.canUse}
          aria-label={`Add ${track.title} to Media only`}
          title="Add to the Media list only"
          onClick={() => void addTrack(track, 'media')}
        >
          <ListPlus size={13} />
        </Button>
      </div>
    </li>
  );
}

/** The loudness outline of a track; a click seeks while it plays. Before the outline arrives, a flat line. */
function Waveform({ bars, progress, active }: { bars: number[] | undefined; progress: number; active: boolean }) {
  const data = bars && bars.length > 0 ? bars : null;
  return (
    <div
      role={active ? 'slider' : undefined}
      aria-label={active ? 'Position' : undefined}
      aria-valuemin={active ? 0 : undefined}
      aria-valuemax={active ? 100 : undefined}
      aria-valuenow={active ? Math.round(progress * 100) : undefined}
      className={cn('relative mt-1 flex h-7 items-center gap-px overflow-hidden rounded', active && 'cursor-pointer')}
      onClick={(e) => {
        if (!active) return;
        const r = e.currentTarget.getBoundingClientRect();
        seekPreview((e.clientX - r.left) / r.width);
      }}
    >
      {data ? (
        data.map((v, i) => (
          <span
            key={i}
            className={cn('min-w-px flex-1 rounded-sm', i / data.length < progress ? 'bg-accent' : 'bg-surface-3')}
            style={{ height: `${Math.max(8, Math.round(v * 100))}%` }}
          />
        ))
      ) : active ? (
        // No outline (a trending song has none): a plain progress bar.
        <span className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
          <span className="block h-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      ) : (
        <span className="h-px w-full bg-surface-3" />
      )}
    </div>
  );
}

function CreditsFooter() {
  const doc = useEditor((s) => s.doc);
  const activeShortId = useEditor((s) => s.activeShortId);
  const lines = useMemo(() => {
    const short = doc?.project.shorts.find((s) => s.id === activeShortId);
    if (!doc || !short) return [];
    return shortCredits(short, doc.project.media);
  }, [doc, activeShortId]);
  const count = new Set(lines.map((c) => c.trackId)).size;

  return (
    <div className="space-y-1.5 border-t border-border p-2">
      <div className="flex items-center gap-1.5 text-[11px] text-subtle">
        <Volume2 size={12} />
        <span data-testid="music-credit-count">
          {count === 0 ? 'No library tracks in this short' : `${count} credited track${count === 1 ? '' : 's'} in this short`}
        </span>
      </div>
      <Button variant="secondary" className="w-full" disabled={count === 0} onClick={() => void copyCredits()}>
        <Copy size={13} />
        Copy credits
      </Button>
    </div>
  );
}
