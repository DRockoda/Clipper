import { formatClock, licenceInfo, shortCredits } from '@clipper/core';
import { Button, cn, EmptyState } from '@clipper/ui';
import { AlertTriangle, Copy, ListPlus, Loader2, Music2, Pause, Play, Plus, Search, Volume2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { MusicTrack } from '../../../shared/ipc';
import { useEditor } from '../state/editor';
import {
  addTrack,
  copyCredits,
  loadMoreMusic,
  searchMusic,
  seekPreview,
  setKind,
  setQuery,
  stopPreview,
  togglePreview,
  useMusic,
} from '../state/music';
import { Segmented } from './common';

/**
 * Music and sound effects to search. Only tracks that can be used in a video, including one that earns money, are listed,
 * and the credit is added for you.
 */
export function MusicPanel() {
  const kind = useMusic((s) => s.kind);
  const query = useMusic((s) => s.query);
  const status = useMusic((s) => s.status);
  const error = useMusic((s) => s.error);
  const results = useMusic((s) => s.results);
  const page = useMusic((s) => s.page);
  const pageCount = useMusic((s) => s.pageCount);
  const more = useMusic((s) => s.more);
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border p-2">
        <Segmented<'music' | 'sfx'>
          label="What to search for"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'music', label: 'Music' },
            { value: 'sfx', label: 'Sound effects' },
          ]}
        />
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
              placeholder={kind === 'music' ? 'Search music, e.g. upbeat piano' : 'Search sound effects, e.g. whoosh'}
              className="min-w-0 flex-1 bg-transparent outline-none"
              value={query}
              onChange={(e) => onType(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
        </form>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2" data-testid="music-results">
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
            Type what you are after. Everything listed can be used in your videos; the credit is added for you.
          </EmptyState>
        ) : results.length === 0 ? (
          <EmptyState icon={<Music2 size={20} />} title="Nothing found">
            Try another word.
          </EmptyState>
        ) : (
          <>
            <ul className={cn('space-y-1.5', status === 'loading' && 'opacity-60')} aria-label="Results">
              {results.map((t) => (
                <TrackRow key={t.id} track={t} />
              ))}
            </ul>
            {page < pageCount && (
              <div className="mt-2 flex justify-end">
                <Button variant="secondary" size="sm" disabled={more} onClick={() => void loadMoreMusic()}>
                  {more && <Loader2 size={12} className="animate-spin" />}
                  Show more
                </Button>
              </div>
            )}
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
          className={cn('mt-0.5 shrink-0 rounded px-1 py-0.5 text-[10px] font-semibold', 'bg-success/15 text-success')}
          title="Free to use in videos that earn money. The credit is added for you."
        >
          {l.label}
        </span>
      </div>
      {(wave || state !== 'idle') && <Waveform bars={wave} progress={progress} active={state === 'playing'} />}
      <div className="mt-1 flex gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          className="flex-1"
          disabled={!hasProject || !hasShort || adding}
          title={hasShort ? 'Adds it to the short at the playhead' : 'Make a short first'}
          onClick={() => void addTrack(track, 'timeline')}
        >
          {adding ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
          {resultsKind === 'sfx' ? 'Add effect' : 'Add to timeline'}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!hasProject || adding}
          aria-label={`Add ${track.title} to My library only`}
          title="Add to My library only"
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
          {count === 0 ? 'Nothing to credit in this short' : `${count} credited track${count === 1 ? '' : 's'} in this short`}
        </span>
      </div>
      <Button variant="secondary" className="w-full" disabled={count === 0} onClick={() => void copyCredits()}>
        <Copy size={13} />
        Copy credits
      </Button>
    </div>
  );
}
