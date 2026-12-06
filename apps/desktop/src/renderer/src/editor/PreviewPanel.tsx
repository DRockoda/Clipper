import { formatTimecode, SAFE_AREA_VERTICAL, shortDuration, type Rational, type Short } from '@clipper/core';
import { Button, IconButton, Panel, Tooltip } from '@clipper/ui';
import { ChevronFirst, ChevronLast, Clapperboard, Grid2x2, Pause, Play, Plus, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { sourceShort, stableResolver } from '../engine/source-short';
import { TimelinePlayer } from '../engine/timeline-player';
import { loadBundledFonts } from '../fonts';
import {
  activeShort,
  addSourceToShort,
  createShortFromSource,
  mediaAsset,
  notify,
  setMode,
  setSourceRange,
  useEditor,
  type EditorMode,
} from '../state/editor';
import {
  attachPlayer,
  reportTime,
  seek,
  setQuality,
  setSafeZones,
  shortTime,
  stepFrames,
  switchContext,
  togglePlay,
  usePlayback,
  type PlaybackQuality,
} from '../state/playback';
import { Segmented, useElementSize } from './common';
import { TransformOverlay } from './TransformOverlay';

const DEFAULT_FPS: Rational = { num: 30, den: 1 };

/** The short (or source clip) the preview shows, and the key its playhead is remembered under. */
export function usePreviewTarget(): { short: Short | null; key: string | null; mode: EditorMode } {
  const mode = useEditor((s) => s.mode);
  const short = useEditor((s) => activeShort(s));
  const media = useEditor((s) => mediaAsset(s.selectedMediaId, s));
  if (mode === 'source') return { short: media ? sourceShort(media) : null, key: media ? `source:${media.id}` : null, mode };
  return { short, key: short ? `short:${short.id}` : null, mode };
}

export function PreviewPanel() {
  const { short, key, mode } = usePreviewTarget();
  const runtime = useEditor((s) => s.media);
  const resolver = stableResolver(runtime);
  const quality = usePlayback((s) => s.quality);
  const safeZones = usePlayback((s) => s.safeZones);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<TimelinePlayer | null>(null);
  const lastKey = useRef<string | null>(null);
  const stage = useElementSize(stageRef);

  useEffect(() => {
    const player = new TimelinePlayer(canvasRef.current!);
    player.onTime = reportTime;
    player.onError = (m) => notify(m, 'error');
    playerRef.current = player;
    attachPlayer(player);
    // Text drawn before the bundled fonts arrive used a fallback face: redraw it once they have.
    void loadBundledFonts().then(() => {
      if (playerRef.current === player) player.invalidate();
    });
    return () => {
      attachPlayer(null);
      player.dispose();
      playerRef.current = null;
      lastKey.current = null;
    };
  }, []);

  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    player.setShort(short, resolver);
    if (key && key !== lastKey.current) {
      lastKey.current = key;
      player.pause();
      player.seek(switchContext(key));
    }
  }, [short, resolver, key]);

  // Fit the frame into the stage; render at screen resolution × playback quality.
  const display = useMemo(() => {
    if (!short) return { width: 0, height: 0 };
    const aspect = short.canvas.width / short.canvas.height;
    const height = Math.max(0, Math.min(stage.height, stage.width / aspect));
    return { width: Math.round(height * aspect), height: Math.round(height) };
  }, [short, stage.width, stage.height]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player || !short || display.width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.min(short.canvas.width, display.width * dpr * quality);
    player.setOutputSize(w, (w * short.canvas.height) / short.canvas.width);
  }, [display.width, display.height, quality, short]);

  const vertical = short ? short.canvas.width / short.canvas.height < 0.7 : false;

  return (
    <Panel
      title={
        <Segmented<EditorMode>
          className="w-44 normal-case"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'source', label: 'Source', title: 'Watch a clip and mark In/Out (Shift+1)' },
            { value: 'timeline', label: 'Timeline', title: 'The short you are editing (Shift+2)' },
          ]}
        />
      }
      actions={
        <div className="flex items-center gap-1">
          {short && <span className="tabular mr-1 text-[11px] text-subtle">{`${short.canvas.width}×${short.canvas.height}`}</span>}
          <Tooltip content="Playback resolution (lower is smoother on slow PCs; export is always full quality)">
            <select
              className="h-7 rounded-md border border-border bg-surface-2 px-1.5 text-[11px] text-muted outline-none"
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value) as PlaybackQuality)}
              aria-label="Playback resolution"
            >
              <option value={1}>Full</option>
              <option value={0.5}>1/2</option>
              <option value={0.25}>1/4</option>
            </select>
          </Tooltip>
          <IconButton label="Safe zones (app buttons and captions)" size="sm" active={safeZones} onClick={() => setSafeZones(!safeZones)}>
            <Grid2x2 size={15} />
          </IconButton>
        </div>
      }
    >
      <div ref={stageRef} className="relative m-3 flex min-h-0 flex-1 items-center justify-center">
        <div className="relative bg-canvas shadow-panel" style={{ width: display.width, height: display.height }}>
          <canvas ref={canvasRef} data-preview className="block size-full" />
          {!short && (
            <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-white/60">
              {mode === 'source' ? 'Select a clip in Media to watch it here.' : 'No short yet.'}
            </div>
          )}
          {short && mode === 'timeline' && shortDuration(short) === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-white/60">
              Empty short. Open a clip in Source, mark In and Out, then add it here.
            </div>
          )}
          {short && mode === 'timeline' && safeZones && vertical && <SafeZones />}
          {short && mode === 'timeline' && <TransformOverlay short={short} width={display.width} height={display.height} />}
        </div>
      </div>
      {mode === 'source' && short && <SourceScrubber short={short} />}
      <Transport short={short} mode={mode} />
    </Panel>
  );
}

function Transport({ short, mode }: { short: Short | null; mode: EditorMode }) {
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);
  const mediaId = useEditor((s) => s.selectedMediaId);
  const range = useEditor((s) => (s.selectedMediaId ? s.sourceRanges[s.selectedMediaId] : undefined));
  const targetShort = useEditor((s) => activeShort(s));
  const fps = short?.canvas.fps ?? DEFAULT_FPS;
  const duration = short ? shortDuration(short) : 0;
  const disabled = !short || duration === 0;

  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-t border-border px-2">
      <IconButton label="Go to start (Home)" size="sm" disabled={disabled} onClick={() => seek(0)}>
        <SkipBack size={15} />
      </IconButton>
      <IconButton label="Previous frame (←)" size="sm" disabled={disabled} onClick={() => stepFrames(-1, fps)}>
        <ChevronFirst size={16} />
      </IconButton>
      <IconButton label={playing ? 'Pause (Space)' : 'Play (Space)'} disabled={disabled} onClick={togglePlay}>
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </IconButton>
      <IconButton label="Next frame (→)" size="sm" disabled={disabled} onClick={() => stepFrames(1, fps)}>
        <ChevronLast size={16} />
      </IconButton>
      <IconButton label="Go to end (End)" size="sm" disabled={disabled} onClick={() => seek(Math.max(0, duration - 1))}>
        <SkipForward size={15} />
      </IconButton>
      <span className="tabular ml-1 shrink-0 font-mono text-xs whitespace-nowrap text-muted">
        <span className="text-text">{formatTimecode(time, fps)}</span> / {formatTimecode(duration, fps)}
      </span>
      <div className="flex-1" />
      {mode === 'source' && mediaId && (
        <>
          <Tooltip content="Mark In at the playhead (I)">
            <Button size="sm" variant={range?.in != null ? 'secondary' : 'ghost'} onClick={() => setSourceRange(mediaId, { in: time })}>
              In
            </Button>
          </Tooltip>
          <Tooltip content="Mark Out at the playhead (O)">
            <Button size="sm" variant={range?.out != null ? 'secondary' : 'ghost'} onClick={() => setSourceRange(mediaId, { out: time })}>
              Out
            </Button>
          </Tooltip>
          <Tooltip content="New short from the marked range (Ctrl+Shift+N)">
            <Button size="sm" icon={<Clapperboard size={13} />} onClick={() => createShortFromSource(mediaId)}>
              Create short
            </Button>
          </Tooltip>
          <Tooltip content={`Add the marked range to ${targetShort?.name ?? 'the current short'} at its playhead (,)`}>
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={13} />}
              onClick={() => addSourceToShort(mediaId, targetShort ? shortTime(targetShort.id) : 0)}
            >
              Add to short
            </Button>
          </Tooltip>
        </>
      )}
    </div>
  );
}

/** Scrub bar for Source mode, showing the In/Out range. */
function SourceScrubber({ short }: { short: Short }) {
  const time = usePlayback((s) => s.time);
  const mediaId = useEditor((s) => s.selectedMediaId);
  const range = useEditor((s) => (s.selectedMediaId ? s.sourceRanges[s.selectedMediaId] : undefined));
  const barRef = useRef<HTMLDivElement>(null);
  const duration = Math.max(1, shortDuration(short));
  const pct = (t: number): string => `${(Math.min(duration, Math.max(0, t)) / duration) * 100}%`;

  const seekFromPointer = (clientX: number): void => {
    const rect = barRef.current!.getBoundingClientRect();
    seek(((clientX - rect.left) / rect.width) * duration);
  };

  return (
    <div className="shrink-0 px-3 pb-1">
      <div
        ref={barRef}
        className="relative h-6 cursor-pointer rounded bg-surface-2"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          seekFromPointer(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) seekFromPointer(e.clientX);
        }}
      >
        {mediaId && (range?.in != null || range?.out != null) && (
          <div
            className="absolute inset-y-0 rounded bg-accent-soft ring-1 ring-accent/60 ring-inset"
            style={{ left: pct(range?.in ?? 0), right: `calc(100% - ${pct(range?.out ?? duration)})` }}
          />
        )}
        <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent" style={{ left: pct(time) }} />
      </div>
    </div>
  );
}

/** Approximate areas covered by app buttons and captions on TikTok/Reels/Shorts (the same ones text placements avoid). */
function SafeZones() {
  const { top, bottom, left, right } = SAFE_AREA_VERTICAL;
  const pc = (v: number): string => `${v * 100}%`;
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute inset-x-0 top-0 bg-black/40" style={{ height: pc(top) }} />
      <div className="absolute inset-x-0 bottom-0 bg-black/40" style={{ height: pc(bottom) }} />
      <div className="absolute right-0 bg-black/40" style={{ top: pc(top), bottom: pc(bottom), width: pc(right) }} />
      <div
        className="absolute rounded border border-dashed border-white/40"
        style={{ top: pc(top), bottom: pc(bottom), left: pc(left), right: pc(right) }}
      />
    </div>
  );
}
