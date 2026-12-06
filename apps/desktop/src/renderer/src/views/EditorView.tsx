import { formatTimecode, secondsToMicros } from '@clipper/core';
import { Badge, Button, cn, EmptyState, IconButton, Panel, ProgressBar, Slider } from '@clipper/ui';
import {
  AlertTriangle,
  Film,
  FolderOpen,
  Grid2x2,
  ImageIcon,
  Music,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  SkipBack,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { IngestSummary } from '../../../shared/ipc';
import { PreviewPlayer, type PlayerSnapshot, type PlayerStats } from '../engine/preview-player';
import { useApp, type MediaEntry } from '../store';

/** Stage 0 editor shell: real import + playback, placeholders where later stages plug in. */
export function EditorView() {
  return (
    <div className="grid h-full grid-cols-[264px_minmax(0,1fr)_300px] grid-rows-[minmax(0,1fr)_200px] gap-px bg-border">
      <LibraryPanel />
      <PreviewPanel />
      <InspectorPanel />
      <TimelinePlaceholder />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------------------------

const ACTION_LABEL: Record<IngestSummary['action'], { text: string; tone: 'success' | 'accent' | 'warning' }> = {
  'use-original': { text: 'Ready', tone: 'success' },
  remux: { text: 'Rewrapped', tone: 'accent' },
  optimize: { text: 'Optimized', tone: 'warning' },
};

function LibraryPanel() {
  const media = useApp((s) => s.media);
  const importMedia = useApp((s) => s.importMedia);
  const [error, setError] = useState<string | null>(null);

  const onImport = (): void => {
    setError(null);
    importMedia().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  return (
    <Panel
      title="Media"
      actions={
        <IconButton label="Import media" size="sm" onClick={onImport}>
          <Plus size={16} />
        </IconButton>
      }
    >
      {media.length === 0 ? (
        <EmptyState icon={<FolderOpen size={28} />} title="No media yet">
          <p className="mb-3">Import videos, audio or images. Most formats work; odd ones are converted once and cached.</p>
          <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={onImport}>
            Import media
          </Button>
        </EmptyState>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {media.map((m) => (
            <MediaRow key={m.key} entry={m} />
          ))}
        </ul>
      )}
      {error && <p className="border-t border-border px-3 py-2 text-xs text-danger">{error}</p>}
    </Panel>
  );
}

function MediaRow({ entry }: { entry: MediaEntry }) {
  const selected = useApp((s) => s.selectedKey === entry.key);
  const select = useApp((s) => s.select);
  const remove = useApp((s) => s.removeMedia);
  const s = entry.summary;
  const Icon = s?.kind === 'audio' ? Music : s?.kind === 'image' ? ImageIcon : Film;

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={() => select(entry.key)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') select(entry.key);
        }}
        className={cn(
          'group flex w-full cursor-default items-start gap-2.5 rounded-md px-2 py-2 text-left',
          selected ? 'bg-accent-soft' : 'hover:bg-surface-2',
        )}
      >
        <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded bg-surface-3 text-muted">
          {entry.status === 'error' ? <AlertTriangle size={15} className="text-danger" /> : <Icon size={15} />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] text-text" title={entry.name}>
            {entry.name}
          </p>
          {entry.status === 'ingesting' && (
            <div className="mt-1.5 space-y-1">
              <ProgressBar value={entry.fraction} label={`Preparing ${entry.name}`} />
              <p className="text-[11px] text-subtle capitalize">{entry.stage}…</p>
            </div>
          )}
          {entry.status === 'error' && (
            <p className="mt-0.5 line-clamp-2 text-[11px] text-danger" title={entry.error}>
              {entry.error}
            </p>
          )}
          {s && (
            <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-subtle">
              <Badge tone={ACTION_LABEL[s.action].tone}>{ACTION_LABEL[s.action].text}</Badge>
              {s.durationSec != null && <span className="tabular">{formatTimecode(secondsToMicros(s.durationSec))}</span>}
              {s.width != null && (
                <span className="tabular">
                  {s.width}×{s.height}
                </span>
              )}
            </div>
          )}
        </div>
        <IconButton
          label="Remove from list"
          size="sm"
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            remove(entry.key);
          }}
        >
          <Trash2 size={14} />
        </IconButton>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------------------------

const ASPECT = 9 / 16;

function PreviewPanel() {
  const entry = useApp((s) => s.media.find((m) => m.key === s.selectedKey));
  const url = entry?.status === 'ready' && entry.summary?.kind === 'video' ? entry.summary.playable.url : null;

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<PreviewPlayer | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [snap, setSnap] = useState<PlayerSnapshot>({ time: 0, duration: 0, playing: false });
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [showSafe, setShowSafe] = useState(true);
  const [showStats, setShowStats] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // One player per mounted canvas.
  useEffect(() => {
    const player = new PreviewPlayer(canvasRef.current!);
    player.showOverlay = false;
    player.onTime = setSnap;
    player.onStats = setStats;
    playerRef.current = player;
    return () => {
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const player = playerRef.current;
    if (!player || !url) return;
    setLoadError(null);
    let cancelled = false;
    player
      .load([url])
      .then((opened) => {
        const m = opened[0];
        if (!cancelled && m && !m.canDecodeVideo) {
          setLoadError(`This computer can't decode ${m.videoCodec ?? 'this'} video. Re-import to convert it.`);
        }
      })
      .catch((e: unknown) => !cancelled && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      player.pause();
    };
  }, [url]);

  // Fit a 9:16 canvas into the stage and match its pixel size to the screen.
  useEffect(() => {
    const stage = stageRef.current!;
    const observer = new ResizeObserver(([e]) => {
      if (!e) return;
      const { width: w, height: h } = e.contentRect;
      const height = Math.max(0, Math.min(h, w / ASPECT));
      const width = height * ASPECT;
      setBox({ width, height });
      const canvas = canvasRef.current!;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(2, Math.min(1080, Math.round(width * dpr)));
      canvas.height = Math.max(2, Math.min(1920, Math.round(height * dpr)));
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Space = play/pause, Home = start, arrows = ±1 frame / ±1 s with Shift.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const player = playerRef.current;
      const target = e.target as HTMLElement | null;
      if (!player || !url || target?.closest('input, textarea, [contenteditable="true"]')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        player.toggle();
      } else if (e.code === 'Home') player.seek(0);
      else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 1 / 30;
        player.pause();
        player.seek(snap.time + (e.code === 'ArrowLeft' ? -step : step));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [url, snap.time]);

  const player = playerRef.current;
  const hasVideo = Boolean(url) && !loadError;

  return (
    <Panel
      title="Preview"
      actions={
        <div className="flex items-center gap-1">
          <Badge>1080 × 1920</Badge>
          <IconButton label="Safe zones" size="sm" active={showSafe} onClick={() => setShowSafe((v) => !v)}>
            <Grid2x2 size={15} />
          </IconButton>
          <IconButton label="Playback stats" size="sm" active={showStats} onClick={() => setShowStats((v) => !v)}>
            <SlidersHorizontal size={15} />
          </IconButton>
        </div>
      }
    >
      <div ref={stageRef} className="relative m-4 flex min-h-0 flex-1 items-center justify-center">
        <div className="relative overflow-hidden rounded-lg bg-canvas shadow-panel" style={{ width: box.width, height: box.height }}>
          <canvas ref={canvasRef} className="block size-full" />
          {!hasVideo && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-white/60">
              {loadError ?? (entry?.status === 'ingesting' ? 'Preparing media…' : 'Import a video and select it to preview.')}
            </div>
          )}
          {showSafe && hasVideo && <SafeZones />}
          {showStats && stats && hasVideo && (
            <div className="tabular absolute top-2 left-2 rounded bg-black/70 px-2 py-1 font-mono text-[10px] leading-4 text-white">
              <div>render {stats.renderFps.toFixed(0)} fps</div>
              <div>video {stats.videoFps.toFixed(1)} fps</div>
              <div>dropped {stats.dropped}</div>
              <div>buffer {stats.buffered.join(',')}</div>
              <div>p95 {stats.frameTimeP95.toFixed(1)} ms</div>
            </div>
          )}
        </div>
      </div>
      <div className="flex h-12 shrink-0 items-center gap-3 border-t border-border px-3">
        <IconButton label="Go to start (Home)" size="sm" disabled={!hasVideo} onClick={() => player?.seek(0)}>
          <SkipBack size={15} />
        </IconButton>
        <IconButton label={snap.playing ? 'Pause (Space)' : 'Play (Space)'} disabled={!hasVideo} onClick={() => player?.toggle()}>
          {snap.playing ? <Pause size={18} /> : <Play size={18} />}
        </IconButton>
        <span className="tabular shrink-0 font-mono text-xs whitespace-nowrap text-muted">
          {formatTimecode(secondsToMicros(snap.time), { num: 30, den: 1 })} /{' '}
          {formatTimecode(secondsToMicros(snap.duration), { num: 30, den: 1 })}
        </span>
        <Slider
          label="Playhead"
          value={snap.time}
          min={0}
          max={Math.max(0.001, snap.duration)}
          step={1 / 30}
          onChange={(t) => player?.seek(t)}
          className={cn(!hasVideo && 'pointer-events-none opacity-40')}
        />
      </div>
    </Panel>
  );
}

/** Approximate areas covered by app buttons and captions on TikTok/Reels/Shorts. */
function SafeZones() {
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute inset-x-0 top-0 h-[8%] bg-black/40" />
      <div className="absolute inset-x-0 bottom-0 h-[20%] bg-black/40" />
      <div className="absolute top-[8%] right-0 bottom-[20%] w-[14%] bg-black/40" />
      <div className="absolute inset-[8%_14%_20%_6%] rounded border border-dashed border-white/40" />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Inspector
// ---------------------------------------------------------------------------------------------

function InspectorPanel() {
  const entry = useApp((s) => s.media.find((m) => m.key === s.selectedKey));
  const s = entry?.summary;
  return (
    <Panel title="Inspector">
      {!s ? (
        <EmptyState icon={<SlidersHorizontal size={26} />} title="Nothing selected">
          Select a clip to see its options. Layout, masks, text, effects and export settings live here.
        </EmptyState>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
          <section>
            <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-subtle uppercase">Source</h3>
            <dl className="grid grid-cols-[96px_1fr] gap-x-2 gap-y-1.5 text-xs">
              <Row k="File" v={s.source.name} />
              <Row k="Type" v={s.kind} />
              <Row k="Duration" v={s.durationSec != null ? formatTimecode(secondsToMicros(s.durationSec)) : '—'} />
              <Row k="Size" v={s.width != null ? `${s.width} × ${s.height}` : '—'} />
              <Row k="Video" v={s.videoCodec ?? '—'} />
              <Row k="Audio" v={s.audioCodec ?? '—'} />
            </dl>
          </section>
          <section>
            <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-subtle uppercase">Preparation</h3>
            <div className="mb-2 flex flex-wrap gap-1">
              <Badge tone={ACTION_LABEL[s.action].tone}>{ACTION_LABEL[s.action].text}</Badge>
              {s.fromCache && <Badge>From cache</Badge>}
              {s.proxyRecommended && <Badge tone="warning">Proxy recommended</Badge>}
            </div>
            <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
              {s.reasons.length ? s.reasons.map((r) => <li key={r}>{r}</li>) : <li>Plays as-is.</li>}
            </ul>
            <Button size="sm" variant="ghost" className="mt-2 -ml-2" onClick={() => void window.clipper.app.revealPath(s.playable.path)}>
              Show prepared file
            </Button>
          </section>
        </div>
      )}
    </Panel>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="text-subtle">{k}</dt>
      <dd className="truncate text-text" title={v}>
        {v}
      </dd>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Timeline (Stage 1)
// ---------------------------------------------------------------------------------------------

function TimelinePlaceholder() {
  return (
    <Panel title="Timeline" className="col-span-3">
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-6 border-b border-border bg-surface-2" />
        {['V2', 'V1', 'A1', 'A2'].map((t, i) => (
          <div key={t} className="absolute inset-x-0 flex h-8 items-center border-b border-border/60" style={{ top: 24 + i * 32 }}>
            <span className="w-12 shrink-0 pl-3 text-[11px] font-medium text-subtle">{t}</span>
          </div>
        ))}
        <div className="absolute inset-0 flex items-center justify-center">
          <p className="rounded-md bg-surface px-3 py-1.5 text-xs text-muted shadow-panel">
            The magnetic multi-track timeline arrives in Stage 1.
          </p>
        </div>
      </div>
    </Panel>
  );
}
